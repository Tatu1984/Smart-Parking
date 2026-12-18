'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { CarFront, LogIn, LogOut, Loader2, Receipt, Timer } from 'lucide-react'
import { GatePanel, type GateCamera } from './GatePanel'
import { PaymentStep, type GatePaymentMethod } from './PaymentStep'
import { VEHICLE_TYPES } from '@/lib/gate-demo/samples'
import { formatElapsed, formatRupees } from '@/lib/gate-demo/format'

interface Lot { id: string; name: string }
interface Ticket {
  tokenNumber: string
  licensePlate: string
  entryTime: string
  slotNumber: string
  zoneName: string
}
interface Bill {
  transactionId: string
  licensePlate: string
  duration: number
  grossAmount: number
  tax: number
  netAmount: number
  receiptNumber: string
  slotNumber?: string
  paid?: { method: string; paidAt: string }
}
interface Inside { tokenId: string; tokenNumber: string; licensePlate: string; entryTime: string; slotNumber: string | null; zoneName: string | null }
interface Pending { transactionId: string; licensePlate: string | null; netAmount: number; grossAmount: number; tax: number; duration: number; receiptNumber: string }

async function postJson(url: string, body: unknown) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`)
  return json.data
}

function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(t)
  }, [intervalMs])
  return now
}

export function GateDemo({ upiVpa }: { upiVpa: string }) {
  const now = useNow()
  const [lots, setLots] = useState<Lot[]>([])
  const [lotId, setLotId] = useState('')
  const [cameras, setCameras] = useState<GateCamera[]>([])
  const [inside, setInside] = useState<Inside[]>([])
  const [pending, setPending] = useState<Pending[]>([])

  const [entryPlate, setEntryPlate] = useState('')
  const [vehicleType, setVehicleType] = useState('CAR')
  const [ticket, setTicket] = useState<Ticket | null>(null)
  const [entryBusy, setEntryBusy] = useState(false)

  const [exitPlate, setExitPlate] = useState('')
  const [bill, setBill] = useState<Bill | null>(null)
  const [exitBusy, setExitBusy] = useState(false)

  useEffect(() => {
    fetch('/api/parking-lots?limit=100')
      .then((r) => r.json())
      .then((j) => {
        const list: Lot[] = (j.data?.items ?? j.data ?? []).map((l: Lot) => ({ id: l.id, name: l.name }))
        setLots(list)
        if (list[0]) setLotId((cur) => cur || list[0].id)
      })
      .catch(() => toast.error('Could not load parking lots'))
    fetch('/api/cameras?limit=100')
      .then((r) => r.json())
      .then((j) => {
        const list = (j.data?.items ?? j.data ?? []) as { id: string; name: string; status: string }[]
        setCameras(list.filter((c) => c.status === 'ONLINE').map((c) => ({ id: c.id, name: c.name })))
      })
      .catch(() => setCameras([]))
  }, [])

  const refresh = useCallback(async () => {
    if (!lotId) return
    try {
      const res = await fetch(`/api/gate-demo/active?lotId=${lotId}`)
      const j = await res.json()
      if (res.ok) {
        setInside(j.data.inside)
        setPending(j.data.pendingPayments)
      }
    } catch {
      // keep the last list
    }
  }, [lotId])

  useEffect(() => {
    refresh()
    const t = setInterval(refresh, 5000)
    return () => clearInterval(t)
  }, [refresh])

  async function allowEntry() {
    setEntryBusy(true)
    try {
      const token = await postJson('/api/gate-demo/entry', { parkingLotId: lotId, licensePlate: entryPlate, vehicleType })
      setTicket({
        tokenNumber: token.tokenNumber,
        licensePlate: token.licensePlate,
        entryTime: token.entryTime,
        slotNumber: token.allocatedSlot.slotNumber,
        zoneName: token.allocatedSlot.zone.name,
      })
      toast.success(`${token.licensePlate} → slot ${token.allocatedSlot.slotNumber}`)
      refresh()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Entry failed')
    } finally {
      setEntryBusy(false)
    }
  }

  async function processExit() {
    setExitBusy(true)
    try {
      const { token, transaction } = await postJson('/api/gate-demo/exit', { parkingLotId: lotId, licensePlate: exitPlate })
      setBill({
        transactionId: transaction.id,
        licensePlate: token.licensePlate,
        duration: transaction.duration,
        grossAmount: transaction.grossAmount,
        tax: transaction.tax,
        netAmount: transaction.netAmount,
        receiptNumber: transaction.receiptNumber,
        slotNumber: token.allocatedSlot?.slotNumber,
      })
      refresh()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Exit failed')
    } finally {
      setExitBusy(false)
    }
  }

  async function pay(method: GatePaymentMethod) {
    if (!bill) return
    setExitBusy(true)
    try {
      const tx = await postJson('/api/gate-demo/pay', { transactionId: bill.transactionId, paymentMethod: method })
      setBill({ ...bill, paid: { method: tx.paymentMethod, paidAt: tx.paidAt } })
      toast.success(`Paid ${formatRupees(bill.netAmount)} by ${method}`)
      refresh()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Payment failed')
    } finally {
      setExitBusy(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Gate Demo</h1>
          <p className="text-muted-foreground">Plate in, plate out: read the number plate at the entry and exit gates.</p>
        </div>
        <div className="space-y-1.5">
          <Label>Parking lot</Label>
          <Select value={lotId} onValueChange={setLotId}>
            <SelectTrigger className="w-[240px]"><SelectValue placeholder="Select a lot" /></SelectTrigger>
            <SelectContent>
              {lots.map((l) => <SelectItem key={l.id} value={l.id}>{l.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <GatePanel
          title="Entry gate"
          description="A car arrives: read its plate, allocate a slot and start the clock."
          cameras={cameras}
          plate={entryPlate}
          onPlateChange={setEntryPlate}
          onNewImage={() => setTicket(null)}
        >
          <div className="flex items-end gap-2">
            <div className="space-y-1.5">
              <Label>Vehicle type</Label>
              <Select value={vehicleType} onValueChange={setVehicleType}>
                <SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {VEHICLE_TYPES.map((v) => <SelectItem key={v.value} value={v.value}>{v.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <Button className="flex-1" disabled={!entryPlate || !lotId || entryBusy} onClick={allowEntry}>
              {entryBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />} Allow entry
            </Button>
          </div>
          {ticket && (
            <div className="rounded-lg border-2 border-green-500/40 bg-green-500/5 p-4">
              <div className="flex items-center justify-between">
                <span className="font-mono text-sm text-muted-foreground">Ticket {ticket.tokenNumber}</span>
                <Badge className="bg-green-600">Inside</Badge>
              </div>
              <div className="mt-2 font-mono text-2xl font-bold tracking-wider">{ticket.licensePlate}</div>
              <div className="mt-1 text-sm">Slot <b>{ticket.slotNumber}</b> · {ticket.zoneName}</div>
              <div className="mt-3 flex items-center gap-2 text-lg">
                <Timer className="h-5 w-5 text-green-600" />
                Parked <span className="font-mono font-semibold">{formatElapsed(now - new Date(ticket.entryTime).getTime())}</span>
              </div>
            </div>
          )}
        </GatePanel>

        <GatePanel
          title="Exit gate"
          description="The car leaves: read its plate again, end the session and take payment."
          cameras={cameras}
          plate={exitPlate}
          onPlateChange={setExitPlate}
          onNewImage={() => setBill(null)}
        >
          {!bill && (
            <Button disabled={!exitPlate || !lotId || exitBusy} onClick={processExit}>
              {exitBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />} Process exit
            </Button>
          )}
          {bill && (
            <div className="rounded-lg border p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-mono text-2xl font-bold tracking-wider">{bill.licensePlate}</span>
                {bill.paid ? <Badge className="bg-green-600">Paid</Badge> : <Badge variant="secondary">Payment due</Badge>}
              </div>
              <div className="text-sm text-muted-foreground">
                Parked {formatElapsed(bill.duration * 60_000)}{bill.slotNumber ? ` · slot ${bill.slotNumber} freed` : ''}
              </div>
              <table className="w-full text-sm">
                <tbody>
                  <tr><td>Parking fee</td><td className="text-right">{formatRupees(bill.grossAmount)}</td></tr>
                  <tr><td>GST 18%</td><td className="text-right">{formatRupees(bill.tax)}</td></tr>
                  <tr className="font-semibold border-t"><td className="pt-1">Total</td><td className="pt-1 text-right">{formatRupees(bill.netAmount)}</td></tr>
                </tbody>
              </table>
              {bill.paid ? (
                <div className="flex items-center gap-2 rounded-md bg-green-500/10 p-3 text-sm">
                  <Receipt className="h-4 w-4 text-green-600" />
                  Receipt <b className="font-mono">{bill.receiptNumber}</b> · paid by {bill.paid.method} at {new Date(bill.paid.paidAt).toLocaleTimeString()}
                </div>
              ) : (
                <PaymentStep amountPaise={bill.netAmount} note={bill.receiptNumber} upiVpa={upiVpa} busy={exitBusy} onPay={pay} />
              )}
            </div>
          )}
        </GatePanel>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-base">Cars inside ({inside.length})</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {inside.length === 0 && <p className="text-sm text-muted-foreground">No cars entered through the gate yet.</p>}
            {inside.map((c) => (
              <button
                key={c.tokenId}
                onClick={() => { setExitPlate(c.licensePlate); setBill(null) }}
                className="flex items-center gap-2 rounded-md border px-3 py-2 text-left hover:bg-muted"
                title="Use this plate at the exit gate"
              >
                <CarFront className="h-4 w-4" />
                <span className="font-mono font-semibold">{c.licensePlate}</span>
                <span className="text-xs text-muted-foreground">{c.slotNumber}</span>
                <span className="font-mono text-xs">{formatElapsed(now - new Date(c.entryTime).getTime())}</span>
              </button>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">Payment pending ({pending.length})</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {pending.length === 0 && <p className="text-sm text-muted-foreground">No unpaid exits.</p>}
            {pending.map((p) => (
              <button
                key={p.transactionId}
                onClick={() => setBill({
                  transactionId: p.transactionId, licensePlate: p.licensePlate ?? '', duration: p.duration,
                  grossAmount: p.grossAmount, tax: p.tax, netAmount: p.netAmount, receiptNumber: p.receiptNumber,
                })}
                className="flex items-center gap-2 rounded-md border px-3 py-2 hover:bg-muted"
                title="Collect this payment"
              >
                <span className="font-mono font-semibold">{p.licensePlate}</span>
                <span className="text-sm">{formatRupees(p.netAmount)}</span>
              </button>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
