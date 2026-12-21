'use client'

import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { Button } from '@/components/ui/button'
import { Banknote, CreditCard, QrCode, Wallet, Loader2 } from 'lucide-react'
import { buildUpiLink, formatRupees } from '@/lib/gate-demo/format'

export type GatePaymentMethod = 'CASH' | 'CARD' | 'UPI' | 'WALLET'

const METHODS: { value: GatePaymentMethod; label: string; icon: typeof Banknote }[] = [
  { value: 'CASH', label: 'Cash', icon: Banknote },
  { value: 'CARD', label: 'Card', icon: CreditCard },
  { value: 'UPI', label: 'UPI', icon: QrCode },
  { value: 'WALLET', label: 'Wallet', icon: Wallet },
]

/** Choose how the driver pays, show a UPI QR when needed, then record the payment. */
export function PaymentStep({
  amountPaise,
  note,
  upiVpa,
  busy,
  large = false,
  onPay,
}: {
  amountPaise: number
  note: string
  upiVpa: string
  busy: boolean
  /** Finger-sized controls, for the kiosk. */
  large?: boolean
  onPay: (method: GatePaymentMethod) => void
}) {
  const [method, setMethod] = useState<GatePaymentMethod>('UPI')
  const [qr, setQr] = useState('')

  useEffect(() => {
    if (method !== 'UPI') return
    QRCode.toDataURL(buildUpiLink(upiVpa, amountPaise, note), { width: 180, margin: 1 }).then(setQr).catch(() => setQr(''))
  }, [method, upiVpa, amountPaise, note])

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-4 gap-2">
        {METHODS.map(({ value, label, icon: Icon }) => (
          <Button key={value} variant={method === value ? 'default' : 'outline'} onClick={() => setMethod(value)} className={`flex-col h-auto ${large ? 'py-4' : 'py-2'}`}>
            <Icon className={large ? 'size-7' : 'h-4 w-4'} />
            <span className={large ? 'text-lg' : 'text-xs'}>{label}</span>
          </Button>
        ))}
      </div>
      {method === 'UPI' && qr && (
        <div className="flex items-center gap-3 rounded-lg border p-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- generated data URL */}
          <img src={qr} alt="UPI payment QR" className="h-32 w-32" />
          <p className={`text-muted-foreground ${large ? 'text-lg' : 'text-sm'}`}>Scan to pay {formatRupees(amountPaise)} (demo payee, no money moves).</p>
        </div>
      )}
      <Button className={`w-full ${large ? 'h-16 text-xl' : ''}`} disabled={busy} onClick={() => onPay(method)}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        Mark {formatRupees(amountPaise)} paid by {METHODS.find((m) => m.value === method)!.label}
      </Button>
    </div>
  )
}
