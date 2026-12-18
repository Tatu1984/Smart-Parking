import { NextRequest } from 'next/server'
import { z } from 'zod'
import { successResponse } from '@/lib/utils/api'
import { gateExit } from '@/lib/parking/gate'
import { requireGateOperator, requireLotAccess, gateErrorResponse } from '@/lib/parking/gate-http'

const schema = z.object({ parkingLotId: z.string().min(1), licensePlate: z.string().min(1) })

// POST /api/gate-demo/exit - end the session for a plate read at the exit gate; bill stays unpaid
export async function POST(request: NextRequest) {
  const user = await requireGateOperator(request)
  if (user instanceof Response) return user
  try {
    const data = schema.parse(await request.json())
    const denied = await requireLotAccess(user, data.parkingLotId)
    if (denied) return denied
    return successResponse(await gateExit(data), 'Exit recorded')
  } catch (error) {
    return gateErrorResponse(error)
  }
}
