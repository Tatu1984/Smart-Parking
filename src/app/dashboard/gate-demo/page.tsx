import { GateDemo } from '@/components/gate-demo/GateDemo'

export const metadata = { title: 'Gate Demo · SParking' }

export default function GateDemoPage() {
  return <GateDemo upiVpa={process.env.DEMO_UPI_VPA || 'sparking.demo@upi'} />
}
