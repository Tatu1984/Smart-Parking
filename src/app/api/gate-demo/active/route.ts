import { NextRequest } from 'next/server'
import { successResponse } from '@/lib/utils/api'
import { listActiveGateTokens, listPendingPayments } from '@/lib/parking/gate'
import { requireGateOperator, requireLotAccess, gateErrorResponse } from '@/lib/parking/gate-http'

// GET /api/gate-demo/active?lotId= - cars inside via the gate, and unpaid exits
export async function GET(request: NextRequest) {
  const user = await requireGateOperator(request)
  if (user instanceof Response) return user
  try {
    const lotId = request.nextUrl.searchParams.get('lotId')
    const denied = await requireLotAccess(user, lotId)
    if (denied) return denied
    const [inside, pendingPayments] = await Promise.all([
      listActiveGateTokens(lotId!),
      listPendingPayments(lotId!),
    ])
    return successResponse({ inside, pendingPayments })
  } catch (error) {
    return gateErrorResponse(error)
  }
}
