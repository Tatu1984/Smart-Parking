import { NextRequest } from 'next/server'
import { z } from 'zod'
import prisma from '@/lib/db'
import { errorResponse, successResponse } from '@/lib/utils/api'
import { payTransaction, GATE_PAYMENT_METHODS } from '@/lib/parking/gate'
import { requireGateOperator, requireLotAccess, gateErrorResponse } from '@/lib/parking/gate-http'

const schema = z.object({ transactionId: z.string().min(1), paymentMethod: z.enum(GATE_PAYMENT_METHODS) })

// POST /api/gate-demo/pay - record payment of a gate exit bill and issue the receipt
export async function POST(request: NextRequest) {
  const user = await requireGateOperator(request)
  if (user instanceof Response) return user
  try {
    const data = schema.parse(await request.json())
    const tx = await prisma.transaction.findUnique({ where: { id: data.transactionId }, select: { parkingLotId: true } })
    if (!tx) return errorResponse('Transaction not found', 404)
    const denied = await requireLotAccess(user, tx.parkingLotId)
    if (denied) return denied
    return successResponse(await payTransaction(data), 'Payment recorded')
  } catch (error) {
    return gateErrorResponse(error)
  }
}
