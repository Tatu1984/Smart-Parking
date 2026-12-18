import { NextRequest } from 'next/server'
import { z } from 'zod'
import { successResponse } from '@/lib/utils/api'
import { gateEntry } from '@/lib/parking/gate'
import { requireGateOperator, requireLotAccess, gateErrorResponse } from '@/lib/parking/gate-http'

const schema = z.object({
  parkingLotId: z.string().min(1),
  licensePlate: z.string().min(1),
  vehicleType: z.enum(['CAR', 'SUV', 'MOTORCYCLE', 'BUS', 'TRUCK', 'VAN', 'BICYCLE']).default('CAR'),
})

// POST /api/gate-demo/entry - start a session for a plate read at the entry gate
export async function POST(request: NextRequest) {
  const user = await requireGateOperator(request)
  if (user instanceof Response) return user
  try {
    const data = schema.parse(await request.json())
    const denied = await requireLotAccess(user, data.parkingLotId)
    if (denied) return denied
    return successResponse(await gateEntry(data), 'Entry recorded')
  } catch (error) {
    return gateErrorResponse(error)
  }
}
