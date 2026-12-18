import { NextRequest } from 'next/server'
import prisma from '@/lib/db'
import { successResponse, errorResponse, paginatedResponse, handleApiError, parseQueryParams } from '@/lib/utils/api'
import { getAuthUser } from '@/lib/auth/getAuthUser'
import { createTokenSchema } from '@/lib/validators'
import { createToken } from '@/lib/parking/tokens'

// GET /api/tokens - List all tokens
export async function GET(request: NextRequest) {
  try {
    const user = await getAuthUser(request)
    if (!user) return errorResponse('Unauthorized', 401)

    const { searchParams } = new URL(request.url)
    const { page, limit, search } = parseQueryParams(searchParams)
    const parkingLotId = searchParams.get('parkingLotId')
    const status = searchParams.get('status')

    const where: Record<string, any> = {
      ...(parkingLotId && { parkingLotId }),
      ...(status && { status: status as any }),
      ...(search && {
        OR: [
          { tokenNumber: { contains: search, mode: 'insensitive' as const } },
          { licensePlate: { contains: search, mode: 'insensitive' as const } },
        ],
      }),
    }

    // Org isolation: non-SUPER_ADMIN only see their org's data
    if (user.role !== 'SUPER_ADMIN') {
      where.parkingLot = { organizationId: user.organizationId }
    }

    const [tokens, total] = await Promise.all([
      prisma.token.findMany({
        where,
        include: {
          parkingLot: {
            select: { id: true, name: true },
          },
          allocatedSlot: {
            select: {
              id: true,
              slotNumber: true,
              zone: {
                select: { id: true, name: true, code: true, level: true },
              },
            },
          },
          vehicle: {
            select: { id: true, licensePlate: true, vehicleType: true },
          },
          transactions: {
            take: 1,
            orderBy: { createdAt: 'desc' },
          },
        },
        orderBy: { entryTime: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.token.count({ where }),
    ])

    // Calculate duration for active tokens
    const enrichedTokens = tokens.map((token: typeof tokens[number]) => {
      const duration = token.exitTime
        ? Math.round((token.exitTime.getTime() - token.entryTime.getTime()) / 60000)
        : Math.round((Date.now() - token.entryTime.getTime()) / 60000)

      return {
        ...token,
        duration, // in minutes
      }
    })

    return paginatedResponse(enrichedTokens, page, limit, total)
  } catch (error) {
    return handleApiError(error)
  }
}

// POST /api/tokens - Create a new token (entry)
export async function POST(request: NextRequest) {
  try {
    const user = await getAuthUser(request)
    if (!user) return errorResponse('Unauthorized', 401)
    if (!['ADMIN', 'SUPER_ADMIN', 'OPERATOR'].includes(user.role)) {
      return errorResponse('Forbidden', 403)
    }

    const body = await request.json()
    const data = createTokenSchema.parse(body)

    const token = await createToken(data)

    // Note: Slot is already marked as reserved within allocateSlot transaction
    // This prevents race conditions where multiple requests could allocate the same slot

    return successResponse(token, 'Token created successfully')
  } catch (error) {
    return handleApiError(error)
  }
}
