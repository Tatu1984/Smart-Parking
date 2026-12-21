'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, Camera, CheckCircle2, Loader2, LogIn, LogOut, ScanLine, Timer, AlertTriangle } from 'lucide-react'
import { HlsPlayer } from '@/components/camera/HlsPlayer'
import { KioskCabinet } from './KioskCabinet'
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

/** The entrance/exit kiosk: a car arrives, its plate is read, and the journey plays out on the cabinet's screen. */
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
  // The camera picture leaves the screen once there is a ticket or a bill to show.
  const showCamera = !['ticket', 'bill', 'done'].includes(stage.kind)

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-10 bg-gradient-to-br from-neutral-50 via-neutral-100 to-neutral-200 sm:flex-row sm:py-4">
      <KioskCabinet>
        <div className="flex h-full flex-col gap-5 bg-gradient-to-br from-gray-900 to-gray-800 p-6 text-white">
          <header className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h1 className="truncate text-3xl font-bold">{lot?.name ?? 'SParking'}</h1>
              <p className="truncate text-lg text-gray-400">{lot?.address}</p>
            </div>
            <div className="shrink-0 text-right">
              <div className="font-mono text-2xl">{new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
              <div className={`text-lg font-semibold ${accent}`}>{mode === 'entry' ? 'Entry' : 'Exit'}</div>
            </div>
          </header>

          {showCamera && (
            <div className="flex h-[330px] shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-black">
              {image ? (
                <div style={{ width: `min(100%, ${Math.round((330 * image.width) / image.height)}px)` }}>
                  <PlateImage url={image.url} width={image.width} height={image.height} box={box} />
                </div>
              ) : liveUrl ? (
                <HlsPlayer src={liveUrl} videoRef={videoRef} autoPlay muted className="h-full w-full object-contain" />
              ) : (
                <p className="text-xl text-gray-500">{mode === 'entry' ? 'Waiting for a car to arrive…' : 'Waiting for a car to leave…'}</p>
              )}
            </div>
          )}

          <main className="flex min-h-0 flex-1 flex-col justify-center gap-5">
            {stage.kind === 'waiting' && (
              <div className="text-center">
                <ScanLine className={`mx-auto mb-6 h-24 w-24 ${accent}`} />
                <p className="text-4xl font-bold">{mode === 'entry' ? 'Welcome' : 'Leaving?'}</p>
                <p className="mt-3 text-2xl text-gray-300">{mode === 'entry' ? 'Drive up and we read your number plate' : 'Drive up and your fare is calculated from your plate'}</p>
              </div>
            )}

            {(stage.kind === 'reading' || stage.kind === 'working') && (
              <div className="text-center">
                <Loader2 className="mx-auto mb-6 h-20 w-20 animate-spin text-blue-400" />
                <p className="text-3xl">{stage.kind === 'reading' ? 'Reading number plate…' : mode === 'entry' ? 'Finding you a slot…' : 'Calculating your fare…'}</p>
              </div>
            )}

            {stage.kind === 'confirm' && (
              <>
                <p className="text-2xl text-gray-300">Is this your number plate?</p>
                <input value={plate} onChange={(e) => setPlate(e.target.value.toUpperCase())} aria-label="Number plate"
                  className="w-full rounded-xl border-4 border-gray-200 bg-white px-2 py-4 text-center font-mono text-5xl font-bold tracking-wider text-gray-900" />
                {stage.reading && <p className="text-xl text-green-400">Read automatically · {Math.round(stage.reading.confidence * 100)}% confidence</p>}
                {stage.note && <p className="flex items-center gap-2 text-xl text-amber-400"><AlertTriangle className="h-6 w-6 shrink-0" /> {stage.note}</p>}
                {mode === 'entry' && (
                  <select value={vehicleType} onChange={(e) => setVehicleType(e.target.value)} aria-label="Vehicle type"
                    className="rounded-xl bg-gray-900 px-4 py-4 text-2xl">
                    {VEHICLE_TYPES.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
                  </select>
                )}
                <button onClick={confirm} disabled={!plate || !lotId}
                  className={`flex items-center justify-center gap-3 rounded-xl py-6 text-3xl font-semibold disabled:opacity-40 ${mode === 'entry' ? 'bg-green-600' : 'bg-orange-600'}`}>
                  {mode === 'entry' ? 'Issue ticket' : 'Calculate fare'} <ArrowRight className="h-8 w-8" />
                </button>
              </>
            )}

            {stage.kind === 'ticket' && (
              <div className="space-y-8 text-center">
                <CheckCircle2 className="mx-auto h-24 w-24 text-green-400" />
                <div>
                  <p className="text-3xl text-gray-300">Welcome</p>
                  <p className="font-mono text-5xl font-bold tracking-wider">{stage.ticket.licensePlate}</p>
                </div>
                <div className="rounded-3xl bg-green-600/20 px-6 py-10">
                  <p className="text-2xl text-gray-300">Please park at</p>
                  <p className={`my-2 text-8xl font-bold ${accent}`}>{stage.ticket.slotNumber}</p>
                  <p className="text-3xl">{stage.ticket.zoneName}</p>
                </div>
                <div>
                  <p className="flex items-center justify-center gap-3 font-mono text-5xl">
                    <Timer className="h-10 w-10 text-green-400" />{formatElapsed(now - new Date(stage.ticket.entryTime).getTime())}
                  </p>
                  <p className="mt-3 text-xl text-gray-400">Ticket <span className="font-mono text-white">{stage.ticket.tokenNumber}</span></p>
                </div>
              </div>
            )}

            {stage.kind === 'bill' && (
              <div className="space-y-5">
                <div className="text-center">
                  <p className="font-mono text-5xl font-bold tracking-wider">{stage.bill.licensePlate}</p>
                  <p className="mt-2 text-xl text-gray-300">Parked {formatElapsed(stage.bill.duration * 60_000)} · minimum 1 hour</p>
                </div>
                <table className="w-full text-2xl">
                  <tbody>
                    <tr><td className="py-1 text-gray-400">Parking fee</td><td className="text-right">{formatRupees(stage.bill.grossAmount)}</td></tr>
                    <tr><td className="py-1 text-gray-400">GST 18%</td><td className="text-right">{formatRupees(stage.bill.tax)}</td></tr>
                    <tr className="border-t border-gray-600 text-5xl font-bold"><td className="pt-3">Total</td><td className={`pt-3 text-right ${accent}`}>{formatRupees(stage.bill.netAmount)}</td></tr>
                  </tbody>
                </table>
                <div className="rounded-2xl bg-white p-5 text-gray-900">
                  <PaymentStep amountPaise={stage.bill.netAmount} note={stage.bill.receiptNumber} upiVpa={upiVpa} busy={false} large
                    onPay={(m) => pay((stage as { bill: Bill }).bill, m)} />
                </div>
              </div>
            )}

            {stage.kind === 'done' && (
              <div className="space-y-6 text-center">
                <CheckCircle2 className="mx-auto h-32 w-32 text-green-400" />
                <p className="text-5xl font-bold">Thank you!</p>
                <p className="font-mono text-4xl tracking-wider">{stage.bill.licensePlate}</p>
                <p className="text-3xl">{formatRupees(stage.bill.netAmount)} paid by {stage.bill.paidBy}</p>
                <div className="text-xl text-gray-400">
                  <p>Receipt <span className="font-mono">{stage.bill.receiptNumber}</span></p>
                  {stage.bill.slotNumber && <p>Slot {stage.bill.slotNumber} is free again</p>}
                </div>
                <p className="text-3xl text-gray-300">Have a safe drive</p>
              </div>
            )}

            {error && <p className="flex items-center gap-2 rounded-lg bg-red-500/20 p-4 text-xl text-red-300"><AlertTriangle className="h-6 w-6 shrink-0" /> {error}</p>}
          </main>
        </div>
      </KioskCabinet>

      {/* Presenter's controls, beside the kiosk: a driver never sees these */}
      <aside className="w-full max-w-72 space-y-5 p-4 text-gray-900 sm:p-0" aria-label="Demo controls">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-gray-500">Demo controls</h2>
        <div className="flex rounded-xl bg-white p-1 shadow-sm">
          <button onClick={() => reset('entry')} className={`flex flex-1 items-center justify-center gap-2 rounded-lg py-2 ${mode === 'entry' ? 'bg-green-600 text-white' : 'text-gray-600'}`}>
            <LogIn className="h-5 w-5" /> Entry
          </button>
          <button onClick={() => reset('exit')} className={`flex flex-1 items-center justify-center gap-2 rounded-lg py-2 ${mode === 'exit' ? 'bg-orange-600 text-white' : 'text-gray-600'}`}>
            <LogOut className="h-5 w-5" /> Exit
          </button>
        </div>
        {lots.length > 1 && (
          <select value={lotId} onChange={(e) => setLotId(e.target.value)} aria-label="Parking lot" className="w-full rounded-lg bg-white px-3 py-2 text-sm shadow-sm">
            {lots.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        )}
        <div className="space-y-2">
          <p className="text-sm text-gray-600">Tap a car to drive it {mode === 'entry' ? 'up to the entry' : 'to the exit'}</p>
          <div className="grid grid-cols-2 gap-2">
            {SAMPLE_PLATES.map((s) => (
              <button key={s.src} onClick={() => arrive(() => prepareImage(s.src))} title={s.label}
                className="h-16 overflow-hidden rounded-lg shadow-sm ring-2 ring-transparent hover:ring-blue-500">
                {/* eslint-disable-next-line @next/next/no-img-element -- static sample */}
                <img src={s.src} alt={s.label} className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
        </div>
        {cams.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm text-gray-600">Or use a live camera</p>
            <select value={camId} onChange={(e) => { reset(mode); setCamId(e.target.value) }} aria-label="Live camera" className="w-full rounded-lg bg-white px-3 py-2 text-sm shadow-sm">
              <option value="">Live camera…</option>
              {cams.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            {liveUrl && (
              <button onClick={() => videoRef.current && arrive(() => captureVideoFrame(videoRef.current!))} disabled={stage.kind !== 'waiting'}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 py-2.5 font-medium text-white disabled:opacity-40">
                <Camera className="h-5 w-5" /> Snap
              </button>
            )}
          </div>
        )}
      </aside>
    </div>
  )
}
