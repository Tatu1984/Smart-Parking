import { KioskGate } from '@/components/kiosk-gate/KioskGate'

// Entrance/exit kiosk. Served at the root of the kiosk address (kiosk.<domain>, or port 3001 locally).
export default async function KioskGatePage({ searchParams }: { searchParams: Promise<{ lot?: string }> }) {
  const { lot } = await searchParams
  return <KioskGate initialLotId={lot} upiVpa={process.env.DEMO_UPI_VPA || 'sparking.demo@upi'} />
}
