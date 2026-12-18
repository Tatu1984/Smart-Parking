'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, Camera, CheckCircle2, Loader2, LogIn, LogOut, ScanLine, Timer, AlertTriangle } from 'lucide-react'
import { HlsPlayer } from '@/components/camera/HlsPlayer'
import { PlateImage } from '@/components/gate-demo/PlateImage'
import { PaymentStep, type GatePaymentMethod } from '@/components/gate-demo/PaymentStep'
import { SAMPLE_PLATES, VEHICLE_TYPES } from '@/lib/gate-demo/samples'
import { prepareImage, captureVideoFrame, type PreparedImage } from '@/lib/gate-demo/image'
import { formatElapsed, formatRupees } from '@/lib/gate-demo/format'
import type { PlateReading } from '@/lib/alpr/client'

type Mode = 'entry' | 'exit'
interface Lot { id: string; name: string; address?: string }
interface Cam { id: string; name: string }
interface Ticket { tokenNumber: string; licensePlate: string; entryTime: string; slotNumber: string; zoneName: string }
interface Bill {
  transactionId: string; licensePlate: string; duration: number; grossAmount: number; tax: number
  netAmount: number; receiptNumber: string; slotNumber?: string; paidBy?: string
}

type Stage =
  | { kind: 'waiting' }
  | { kind: 'reading' }
  | { kind: 'confirm'; reading: PlateReading | null; note?: string }
  | { kind: 'working' }
  | { kind: 'ticket'; ticket: Ticket }
  | { kind: 'bill'; bill: Bill }
  | { kind: 'done'; bill: Bill }

async function postJson(url: string, body: unknown) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`)
  return json.data
}

function useNow() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  return now
}

/** The entrance/exit kiosk: a car arrives, its plate is read, and the journey plays out full screen. */
export function KioskGate({ initialLotId, upiVpa }: { initialLotId?: string; upiVpa: string }) {
  const now = useNow()
  const [mode, setMode] = useState<Mode>('entry')
  const [lots, setLots] = useState<Lot[]>([])
  const [lotId, setLotId] = useState(initialLotId ?? '')
  const [cams, setCams] = useState<Cam[]>([])
  const [camId, setCamId] = useState('')
  const [camUrl, setCamUrl] = useState<{ id: string; url: string } | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)

  const [image, setImage] = useState<PreparedImage | null>(null)
  const [plate, setPlate] = useState('')
  const [vehicleType, setVehicleType] = useState('CAR')
  const [stage, setStage] = useState<Stage>({ kind: 'waiting' })
  const [error, setError] = useState('')

  const lot = lots.find((l) => l.id === lotId)

  useEffect(() => {
    fetch('/api/parking-lots?limit=100').then((r) => r.json()).then((j) => {
      const list: Lot[] = (j.data ?? []).map((l: Lot) => ({ id: l.id, name: l.name, address: l.address }))
      setLots(list)
      setLotId((cur) => cur || list[0]?.id || '')
    }).catch(() => setError('Could not load parking lots'))
    fetch('/api/cameras?limit=100').then((r) => r.json()).then((j) => {
      const list = (j.data ?? []) as { id: string; name: string; status: string }[]
      setCams(list.filter((c) => c.status === 'ONLINE').map((c) => ({ id: c.id, name: c.name })))
    }).catch(() => setCams([]))
  }, [])

  useEffect(() => {
    if (!camId) return
    let cancelled = false
    fetch(`/api/cameras/${camId}/playback`).then((r) => r.json())
      .then((j) => { if (!cancelled) setCamUrl({ id: camId, url: j.data?.hlsUrl ?? '' }) })
      .catch(() => { if (!cancelled) setCamUrl(null) })
    return () => { cancelled = true }
  }, [camId])
  const liveUrl = camUrl && camUrl.id === camId ? camUrl.url : ''

  const reset = useCallback((next: Mode) => {
    setMode(next)
    setImage(null)
    setPlate('')
    setError('')
    setStage({ kind: 'waiting' })
  }, [])

  async function arrive(source: () => Promise<PreparedImage>) {
    setError('')
    setStage({ kind: 'reading' })
    let prepared: PreparedImage
    try {
      prepared = await source()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not use that picture')
      setStage({ kind: 'waiting' })
      return
    }
    setImage(prepared)
    try {
      const form = new FormData()
      form.append('image', prepared.blob, 'car.jpg')
      const res = await fetch('/api/gate-demo/read', { method: 'POST', body: form })
      const json = await res.json()
      if (!res.ok) {
        setPlate('')
        setStage({ kind: 'confirm', reading: null, note: res.status === 503 ? 'Plate reader offline — type the plate' : json.error })
        return
      }
      const best: PlateReading | undefined = json.data.plates[0]
      setPlate(best?.text ?? '')
      setStage({ kind: 'confirm', reading: best ?? null, note: best ? undefined : 'No plate found — type it in' })
    } catch {
      setStage({ kind: 'confirm', reading: null, note: 'Plate reader offline — type the plate' })
    }
  }

  async function confirm() {
    setError('')
    setStage({ kind: 'working' })
    try {
      if (mode === 'entry') {
        const t = await postJson('/api/gate-demo/entry', { parkingLotId: lotId, licensePlate: plate, vehicleType })
        setStage({ kind: 'ticket', ticket: {
          tokenNumber: t.tokenNumber, licensePlate: t.licensePlate, entryTime: t.entryTime,
          slotNumber: t.allocatedSlot.slotNumber, zoneName: t.allocatedSlot.zone.name,
        } })
      } else {
        const { token, transaction: tx } = await postJson('/api/gate-demo/exit', { parkingLotId: lotId, licensePlate: plate })
        setStage({ kind: 'bill', bill: {
          transactionId: tx.id, licensePlate: token.licensePlate, duration: tx.duration, grossAmount: tx.grossAmount,
          tax: tx.tax, netAmount: tx.netAmount, receiptNumber: tx.receiptNumber, slotNumber: token.allocatedSlot?.slotNumber,
        } })
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong')
      setStage({ kind: 'confirm', reading: null })
    }
  }

  async function pay(bill: Bill, method: GatePaymentMethod) {
    setError('')
    try {
      await postJson('/api/gate-demo/pay', { transactionId: bill.transactionId, paymentMethod: method })
      setStage({ kind: 'done', bill: { ...bill, paidBy: method } })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Payment failed')
    }
  }

  const accent = mode === 'entry' ? 'text-green-400' : 'text-orange-400'
  const box = stage.kind === 'confirm' ? stage.reading?.box : null

  return (
    <div className="h-screen bg-gradient-to-br from-gray-900 to-gray-800 text-white p-8 flex flex-col gap-6">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-4xl font-bold">{lot?.name ?? 'SParking'}</h1>
          <p className="text-gray-400 text-xl">{mode === 'entry' ? 'Entry gate' : 'Exit gate'}{lot?.address ? ` · ${lot.address}` : ''}</p>
        </div>
        <div className="flex items-center gap-4">
          {lots.length > 1 && (
            <select value={lotId} onChange={(e) => setLotId(e.target.value)} className="rounded-lg bg-gray-800 px-3 py-2 text-sm" aria-label="Parking lot">
              {lots.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          )}
          <div className="flex rounded-xl bg-gray-800 p-1">
            <button onClick={() => reset('entry')} className={`flex items-center gap-2 rounded-lg px-5 py-2 text-lg ${mode === 'entry' ? 'bg-green-600' : 'text-gray-400'}`}>
              <LogIn className="h-5 w-5" /> Entry
            </button>
            <button onClick={() => reset('exit')} className={`flex items-center gap-2 rounded-lg px-5 py-2 text-lg ${mode === 'exit' ? 'bg-orange-600' : 'text-gray-400'}`}>
              <LogOut className="h-5 w-5" /> Exit
            </button>
          </div>
          <div className="text-right">
            <div className="text-4xl font-mono">{new Date(now).toLocaleTimeString()}</div>
          </div>
        </div>
      </header>

      <div className="grid flex-1 min-h-0 grid-cols-12 gap-6">
        {/* Gate camera */}
        <section className="col-span-7 flex min-h-0 flex-col gap-4 rounded-2xl bg-gray-800/60 p-6">
          <div className="flex items-center justify-between">
            <h2 className="text-2xl font-semibold">Gate camera</h2>
            {cams.length > 0 && (
              <select value={camId} onChange={(e) => setCamId(e.target.value)} className="rounded-lg bg-gray-900 px-3 py-2 text-sm" aria-label="Live camera">
                <option value="">Live camera…</option>
                {cams.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            )}
          </div>
          <div className="flex flex-1 min-h-0 items-center justify-center overflow-hidden rounded-xl bg-black">
            {image ? (
              <div className="max-h-full max-w-full"><PlateImage url={image.url} width={image.width} height={image.height} box={box} /></div>
            ) : liveUrl ? (
              <HlsPlayer src={liveUrl} videoRef={videoRef} autoPlay muted className="h-full w-full object-contain" />
            ) : (
              <p className="text-xl text-gray-500">{mode === 'entry' ? 'Waiting for a car to arrive…' : 'Waiting for a car to leave…'}</p>
            )}
          </div>
          <div>
            <p className="mb-2 text-sm text-gray-400">Demo: tap a car to drive it {mode === 'entry' ? 'up to the entry' : 'to the exit'}{liveUrl ? ', or snap the live camera' : ''}</p>
            <div className="flex items-center gap-3 overflow-x-auto">
              {SAMPLE_PLATES.map((s) => (
                <button key={s.src} onClick={() => arrive(() => prepareImage(s.src))} title={s.label}
                  className="h-16 w-28 shrink-0 overflow-hidden rounded-lg ring-2 ring-transparent hover:ring-blue-400">
                  {/* eslint-disable-next-line @next/next/no-img-element -- static sample */}
                  <img src={s.src} alt={s.label} className="h-full w-full object-cover" />
                </button>
              ))}
              {liveUrl && (
                <button onClick={() => videoRef.current && arrive(() => captureVideoFrame(videoRef.current!))}
                  className="flex h-16 shrink-0 items-center gap-2 rounded-lg bg-blue-600 px-4">
                  <Camera className="h-5 w-5" /> Snap
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Journey */}
        <section className="col-span-5 flex min-h-0 flex-col justify-center gap-5 rounded-2xl bg-gray-800/60 p-8">
          {stage.kind === 'waiting' && (
            <div className="text-center text-gray-400">
              <ScanLine className="mx-auto mb-4 h-16 w-16" />
              <p className="text-2xl">{mode === 'entry' ? 'Drive up — we read your number plate' : 'Drive up — your fare is calculated from your plate'}</p>
            </div>
          )}

          {(stage.kind === 'reading' || stage.kind === 'working') && (
            <div className="text-center">
              <Loader2 className="mx-auto mb-4 h-16 w-16 animate-spin text-blue-400" />
              <p className="text-2xl">{stage.kind === 'reading' ? 'Reading number plate…' : mode === 'entry' ? 'Finding you a slot…' : 'Calculating your fare…'}</p>
            </div>
          )}

          {stage.kind === 'confirm' && (
            <>
              <p className="text-xl text-gray-400">Number plate</p>
              <input value={plate} onChange={(e) => setPlate(e.target.value.toUpperCase())} aria-label="Number plate"
                className="w-full rounded-xl border-4 border-gray-200 bg-white px-4 py-3 text-center font-mono text-5xl font-bold tracking-widest text-gray-900" />
              {stage.reading && <p className="text-green-400">Read automatically · {Math.round(stage.reading.confidence * 100)}% confidence</p>}
              {stage.note && <p className="flex items-center gap-2 text-amber-400"><AlertTriangle className="h-5 w-5" /> {stage.note}</p>}
              {mode === 'entry' && (
                <select value={vehicleType} onChange={(e) => setVehicleType(e.target.value)} aria-label="Vehicle type"
                  className="rounded-xl bg-gray-900 px-4 py-3 text-xl">
                  {VEHICLE_TYPES.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
                </select>
              )}
              <button onClick={confirm} disabled={!plate || !lotId}
                className={`flex items-center justify-center gap-3 rounded-xl py-4 text-2xl font-semibold disabled:opacity-40 ${mode === 'entry' ? 'bg-green-600' : 'bg-orange-600'}`}>
                {mode === 'entry' ? 'Issue ticket' : 'Calculate fare'} <ArrowRight className="h-6 w-6" />
              </button>
            </>
          )}

          {stage.kind === 'ticket' && (
            <div className="space-y-5">
              <p className="text-2xl text-gray-300">Welcome</p>
              <p className="font-mono text-6xl font-bold tracking-widest">{stage.ticket.licensePlate}</p>
              <div className="rounded-2xl bg-green-600/20 p-6">
                <p className="text-xl text-gray-300">Please park at</p>
                <p className={`text-6xl font-bold ${accent}`}>{stage.ticket.slotNumber}</p>
                <p className="text-2xl">{stage.ticket.zoneName}</p>
              </div>
              <div className="flex items-center justify-between text-xl">
                <span className="text-gray-400">Ticket <span className="font-mono text-white">{stage.ticket.tokenNumber}</span></span>
                <span className="flex items-center gap-2"><Timer className="h-6 w-6 text-green-400" />
                  <span className="font-mono text-3xl">{formatElapsed(now - new Date(stage.ticket.entryTime).getTime())}</span></span>
              </div>
            </div>
          )}

          {stage.kind === 'bill' && (
            <div className="space-y-4">
              <p className="font-mono text-5xl font-bold tracking-widest">{stage.bill.licensePlate}</p>
              <p className="text-xl text-gray-300">Parked {formatElapsed(stage.bill.duration * 60_000)} · minimum charge 1 hour</p>
              <table className="w-full text-2xl">
                <tbody>
                  <tr><td className="text-gray-400">Parking fee</td><td className="text-right">{formatRupees(stage.bill.grossAmount)}</td></tr>
                  <tr><td className="text-gray-400">GST 18%</td><td className="text-right">{formatRupees(stage.bill.tax)}</td></tr>
                  <tr className="border-t border-gray-600 text-4xl font-bold"><td className="pt-2">Total</td><td className={`pt-2 text-right ${accent}`}>{formatRupees(stage.bill.netAmount)}</td></tr>
                </tbody>
              </table>
              <div className="rounded-xl bg-white p-4 text-gray-900">
                <PaymentStep amountPaise={stage.bill.netAmount} note={stage.bill.receiptNumber} upiVpa={upiVpa} busy={false}
                  onPay={(m) => pay((stage as { bill: Bill }).bill, m)} />
              </div>
            </div>
          )}

          {stage.kind === 'done' && (
            <div className="space-y-4 text-center">
              <CheckCircle2 className="mx-auto h-20 w-20 text-green-400" />
              <p className="text-4xl font-bold">Thank you!</p>
              <p className="font-mono text-3xl tracking-widest">{stage.bill.licensePlate}</p>
              <p className="text-2xl">{formatRupees(stage.bill.netAmount)} paid by {stage.bill.paidBy}</p>
              <p className="text-lg text-gray-400">Receipt <span className="font-mono">{stage.bill.receiptNumber}</span>{stage.bill.slotNumber ? ` · slot ${stage.bill.slotNumber} is free again` : ''}</p>
              <p className="text-xl text-gray-300">Have a safe drive</p>
            </div>
          )}

          {error && <p className="flex items-center gap-2 rounded-lg bg-red-500/20 p-3 text-lg text-red-300"><AlertTriangle className="h-5 w-5" /> {error}</p>}
        </section>
      </div>
    </div>
  )
}
