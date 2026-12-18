import type { NextRequest } from 'next/server'
import { getAuthUser } from '@/lib/auth/getAuthUser'
import { checkParkingLotAccess } from '@/lib/auth/org-check'
import { errorResponse, handleApiError } from '@/lib/utils/api'
import { GateError } from './gate'

const GATE_ROLES = ['ADMIN', 'SUPER_ADMIN', 'OPERATOR']

type AuthUser = NonNullable<Awaited<ReturnType<typeof getAuthUser>>>

/** Returns the user, or a 401/403 response to send back. */
export async function requireGateOperator(request: NextRequest): Promise<AuthUser | Response> {
  const user = await getAuthUser(request)
  if (!user) return errorResponse('Unauthorized', 401)
  if (!GATE_ROLES.includes(user.role)) return errorResponse('Forbidden', 403)
  return user
}

export async function requireLotAccess(user: AuthUser, parkingLotId: unknown): Promise<Response | null> {
  if (typeof parkingLotId !== 'string' || !parkingLotId) return errorResponse('parkingLotId is required', 400)
  const allowed = await checkParkingLotAccess(
    { id: user.id, role: user.role, organizationId: user.organizationId },
    parkingLotId
  )
  return allowed ? null : errorResponse('Forbidden', 403)
}

export function gateErrorResponse(error: unknown) {
  if (error instanceof GateError) return errorResponse(error.message, error.status)
  return handleApiError(error)
}
