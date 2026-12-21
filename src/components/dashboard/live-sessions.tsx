'use client'

import { useEffect, useState } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Timer, CheckCircle2, ChevronDown, Clock } from 'lucide-react'
import { toast } from 'sonner'
import { formatElapsed, formatRupees } from '@/lib/gate-demo/format'

interface Lot { id: string; name: string }
interface Inside { tokenId: string; tokenNumber: string; licensePlate: string; entryTime: string; slotNumber: string | null; zoneName: string | null; vehicleType: string | null }
interface Pending { transactionId: string; licensePlate: string | null; netAmount: number; duration: number }
interface Completed { transactionId: string; licensePlate: string | null; tokenNumber: string | null; duration: number; netAmount: number; paymentMethod: string | null; paidAt: string; receiptNumber: string }

const PAYMENT_METHODS = [
  { value: 'CASH', label: 'Cash' },
  { value: 'CARD', label: 'Card' },
  { value: 'UPI', label: 'UPI' },
  { value: 'WALLET', label: 'Wallet' },
]

/** Journeys started at the kiosk: cars inside with running timers, unpaid exits, and today's completed journeys. */
export function LiveSessions() {
  const [now, setNow] = useState(() => Date.now())
  const [lots, setLots] = useState<Lot[]>([])
  const [lotId, setLotId] = useState('')
  const [inside, setInside] = useState<Inside[]>([])
  const [pending, setPending] = useState<Pending[]>([])
  const [completed, setCompleted] = useState<Completed[]>([])
  const [paying, setPaying] = useState<string | null>(null)

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    fetch('/api/parking-lots?limit=100').then((r) => r.json()).then((j) => {
      const list: Lot[] = (j.data ?? []).map((l: Lot) => ({ id: l.id, name: l.name }))
      setLots(list)
      setLotId((cur) => cur || list[0]?.id || '')
    }).catch(() => setLots([]))
  }, [])

  useEffect(() => {
    if (!lotId) return
    let cancelled = false
    const load = async () => {
      try {
        const res = await fetch(`/api/gate-demo/active?lotId=${lotId}`)
        if (!res.ok || cancelled) return
        const { data } = await res.json()
        if (cancelled) return
        setInside(data.inside)
        setPending(data.pendingPayments)
        setCompleted(data.completedToday)
      } catch {
        // keep the last view
      }
    }
    const first = setTimeout(load, 0)
    const t = setInterval(load, 3000)
    return () => { cancelled = true; clearTimeout(first); clearInterval(t) }
  }, [lotId])

  async function markPaid(bill: Pending, paymentMethod: string) {
    setPaying(bill.transactionId)
    try {
      const res = await fetch('/api/gate-demo/pay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transactionId: bill.transactionId, paymentMethod }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'Could not record the payment')
      setPending((list) => list.filter((p) => p.transactionId !== bill.transactionId))
      toast.success(`${bill.licensePlate}: ${formatRupees(bill.netAmount)} recorded as paid`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not record the payment')
    } finally {
      setPaying(null)
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle className="flex items-center gap-2">
            Live sessions <span className="h-2 w-2 animate-pulse rounded-full bg-green-500" />
          </CardTitle>
          <CardDescription>Cars entering and leaving through the kiosk, updated every few seconds</CardDescription>
        </div>
        {lots.length > 1 && (
          <Select value={lotId} onValueChange={setLotId}>
            <SelectTrigger className="w-[220px]" aria-label="Parking lot"><SelectValue /></SelectTrigger>
            <SelectContent>{lots.map((l) => <SelectItem key={l.id} value={l.id}>{l.name}</SelectItem>)}</SelectContent>
          </Select>
        )}
      </CardHeader>
      <CardContent className="grid gap-6 lg:grid-cols-2">
        <div>
          <h3 className="mb-2 flex items-center gap-2 font-medium"><Timer className="h-4 w-4 text-green-600" /> Parked now ({inside.length})</h3>
          <Table>
            <TableHeader>
              <TableRow><TableHead>Plate</TableHead><TableHead>Slot</TableHead><TableHead>Ticket</TableHead><TableHead className="text-right">Parked for</TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {inside.length === 0 && (
                <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">No cars inside via the kiosk</TableCell></TableRow>
              )}
              {inside.map((c) => (
                <TableRow key={c.tokenId}>
                  <TableCell className="font-mono font-semibold">{c.licensePlate}</TableCell>
                  <TableCell>{c.slotNumber}<div className="text-xs text-muted-foreground">{c.zoneName}</div></TableCell>
                  <TableCell className="font-mono text-xs">{c.tokenNumber}</TableCell>
                  <TableCell className="text-right font-mono text-base text-green-600">{formatElapsed(now - new Date(c.entryTime).getTime())}</TableCell>
                </TableRow>
              ))}
              {pending.map((p) => (
                <TableRow key={p.transactionId}>
                  <TableCell className="font-mono font-semibold">{p.licensePlate}</TableCell>
                  <TableCell colSpan={2}><Badge variant="secondary"><Clock className="mr-1 h-3 w-3" />At exit · payment due</Badge></TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-3">
                      {formatRupees(p.netAmount)}
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button size="sm" variant="outline" disabled={paying === p.transactionId}>
                            Mark paid <ChevronDown className="h-3 w-3" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {PAYMENT_METHODS.map((m) => (
                            <DropdownMenuItem key={m.value} onSelect={() => markPaid(p, m.value)}>{m.label}</DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <div>
          <h3 className="mb-2 flex items-center gap-2 font-medium"><CheckCircle2 className="h-4 w-4 text-green-600" /> Completed today ({completed.length})</h3>
          <Table>
            <TableHeader>
              <TableRow><TableHead>Plate</TableHead><TableHead>Duration</TableHead><TableHead>Paid</TableHead><TableHead className="text-right">Amount</TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {completed.length === 0 && (
                <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">No completed journeys yet today</TableCell></TableRow>
              )}
              {completed.map((c) => (
                <TableRow key={c.transactionId}>
                  <TableCell className="font-mono font-semibold">{c.licensePlate}<div className="text-xs font-normal text-muted-foreground">{c.receiptNumber}</div></TableCell>
                  <TableCell className="font-mono">{formatElapsed(c.duration * 60_000)}</TableCell>
                  <TableCell>{c.paymentMethod}<div className="text-xs text-muted-foreground">{new Date(c.paidAt).toLocaleTimeString()}</div></TableCell>
                  <TableCell className="text-right font-semibold">{formatRupees(c.netAmount)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  )
}
