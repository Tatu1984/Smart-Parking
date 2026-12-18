/** 3_723_000 → '01:02:03'. Negative durations show as zero. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`
}

/** Paise → '₹23.60'. */
export function formatRupees(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`
}

/** UPI deep link for a payment QR. Demo payee; no money moves. */
export function buildUpiLink(vpa: string, amountPaise: number, note: string): string {
  return `upi://pay?pa=${vpa}&pn=SParking&am=${(amountPaise / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(note)}`
}
