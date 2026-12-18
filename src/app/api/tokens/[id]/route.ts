import { NextRequest } from 'next/server'
import prisma from '@/lib/db'
import { successResponse, errorResponse, handleApiError } from '@/lib/utils/api'
import { completeTokenSchema } from '@/lib/validators'
import { getAuthUser } from '@/lib/auth/getAuthUser'
import { calculateParkingFee, completeToken } from '@/lib/parking/tokens'

// GET /api/tokens/[id] - Get a single token
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getAuthUser(request)
    if (!user) return errorResponse('Unauthorized', 401)

    const { id } = await params

    const token = await prisma.token.findUnique({
      where: { id },
      include: {
        parkingLot: {
          select: { id: true, name: true, slug: true },
        },
        allocatedSlot: {
          include: {
            zone: {
              select: { id: true, name: true, code: true, level: true, zoneType: true },
            },
          },
        },
        vehicle: true,
        transactions: {
          orderBy: { createdAt: 'desc' },
        },
        occupancies: {
          orderBy: { startTime: 'desc' },
          include: {
            slot: {
              select: { id: true, slotNumber: true },
            },
          },
        },
      },
    })

    if (!token) {
      return errorResponse('Token not found', 404)
    }

    // Calculate current duration
    const duration = token.exitTime
      ? Math.round((token.exitTime.getTime() - token.entryTime.getTime()) / 60000)
      : Math.round((Date.now() - token.entryTime.getTime()) / 60000)

    // Calculate estimated fee if still active
    let estimatedFee = 0
    if (token.status === 'ACTIVE') {
      estimatedFee = await calculateParkingFee(token.parkingLotId, token.entryTime, new Date(), {
        zoneType: token.allocatedSlot?.zone.zoneType,
        vehicleType: token.vehicleType,
      })
    }

    return successResponse({
      ...token,
      duration, // in minutes
      estimatedFee, // in paisa
    })
  } catch (error) {
    return handleApiError(error)
  }
}

// PATCH /api/tokens/[id] - Update token (e.g., mark as completed/exit)
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getAuthUser(request)
    if (!user) return errorResponse('Unauthorized', 401)
    const { id } = await params
    const body = await request.json()

    const token = await prisma.token.findUnique({
      where: { id },
      include: {
        allocatedSlot: true,
      },
    })

    if (!token) {
      return errorResponse('Token not found', 404)
    }

    // Handle token completion (exit)
    if (body.action === 'complete') {
      const data = completeTokenSchema.parse({ tokenId: id, ...body })
      const { token: updatedToken, transaction } = await completeToken(
        id,
        data.paymentMethod ? { paymentMethod: data.paymentMethod, paymentRef: data.paymentRef } : undefined
      )

      return successResponse(
        {
          token: updatedToken,
          transaction,
        },
        'Token completed successfully'
      )
    }

    // Handle status updates
    if (body.status) {
      const updatedToken = await prisma.token.update({
        where: { id },
        data: { status: body.status },
      })
      return successResponse(updatedToken, 'Token updated successfully')
    }

    return errorResponse('Invalid action', 400)
  } catch (error) {
    return handleApiError(error)
  }
}

// DELETE /api/tokens/[id] - Cancel a token
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getAuthUser(request)
    if (!user) return errorResponse('Unauthorized', 401)

    const { id } = await params

    const token = await prisma.token.findUnique({
      where: { id },
      select: { allocatedSlotId: true },
    })

    if (!token) {
      return errorResponse('Token not found', 404)
    }

    // Free up allocated slot
    if (token.allocatedSlotId) {
      await prisma.slot.update({
        where: { id: token.allocatedSlotId },
        data: {
          status: 'AVAILABLE',
          isOccupied: false,
        },
      })
    }

    await prisma.token.update({
      where: { id },
      data: { status: 'CANCELLED' },
    })

    return successResponse(null, 'Token cancelled successfully')
  } catch (error) {
    return handleApiError(error)
  }
}
