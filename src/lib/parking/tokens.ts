/**
 * Shared parking-session rules: slot allocation, token creation, fees and
 * token completion. Used by the Tokens API and the Gate Demo so both follow
 * one copy of the rules. Moved verbatim from the route handlers.
 */
import prisma from '@/lib/db'
import { Prisma } from '@prisma/client'
import type { PaymentMethod, TokenType, VehicleType, ZoneType } from '@prisma/client'
import { slotAllocationSchema } from '@/lib/validators'
import { v4 as uuidv4 } from 'uuid'
import QRCode from 'qrcode'

export interface CreateTokenInput {
  parkingLotId: string
  tokenType: TokenType
  licensePlate?: string
  vehicleType?: VehicleType
  expectedDuration?: number
  /** Vehicle type to allocate a slot for, when it differs from the vehicle's own type. */
  slotVehicleType?: VehicleType
  /** Refuse (NoSlotAvailableError) instead of issuing a token with no slot. */
  requireSlot?: boolean
}

/** No free slot matched the vehicle type; no token was created. */
export class NoSlotAvailableError extends Error {
  constructor(public readonly vehicleType: string) {
    super(`No free slot for ${vehicleType}`)
    this.name = 'NoSlotAvailableError'
  }
}

export interface TokenPayment {
  paymentMethod: PaymentMethod
  paymentRef?: string
}

export async function createToken(input: CreateTokenInput) {
  // Generate unique token number
  const tokenNumber = generateTokenNumber()

  // Allocate a slot
  const allocationData = slotAllocationSchema.parse({
    parkingLotId: input.parkingLotId,
    vehicleType: input.slotVehicleType ?? input.vehicleType,
  })
  const allocatedSlot = await allocateSlot(allocationData)
  if (input.requireSlot && !allocatedSlot) {
    throw new NoSlotAvailableError(input.vehicleType ?? 'ANY')
  }

  // Generate QR code
  const qrCodeData = await QRCode.toDataURL(tokenNumber, {
    width: 200,
    margin: 2,
  })

  // Find or create vehicle if license plate provided
  let vehicleId: string | undefined
  if (input.licensePlate) {
    const vehicle = await prisma.vehicle.upsert({
      where: { licensePlate: input.licensePlate.toUpperCase() },
      create: {
        licensePlate: input.licensePlate.toUpperCase(),
        vehicleType: input.vehicleType || 'CAR',
      },
      update: {
        visitCount: { increment: 1 },
        lastVisitAt: new Date(),
      },
    })
    vehicleId = vehicle.id
  }

  const token = await prisma.token.create({
    data: {
      parkingLotId: input.parkingLotId,
      tokenNumber,
      tokenType: input.tokenType,
      qrCode: qrCodeData,
      allocatedSlotId: allocatedSlot?.id,
      vehicleId,
      licensePlate: input.licensePlate?.toUpperCase(),
      vehicleType: input.vehicleType,
      expectedDuration: input.expectedDuration,
    },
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
    },
  })
  return token
}

export async function completeToken(tokenId: string, payment?: TokenPayment) {
  const token = await prisma.token.findUnique({
    where: { id: tokenId },
    include: { allocatedSlot: { include: { zone: { select: { zoneType: true } } } } },
  })
  if (!token) {
    throw new Error('Token not found')
  }
  const id = tokenId

  const exitTime = new Date()
  const duration = Math.round((exitTime.getTime() - token.entryTime.getTime()) / 60000)

  // Calculate parking fee
  const grossAmount = await calculateParkingFee(token.parkingLotId, token.entryTime, exitTime, {
    zoneType: token.allocatedSlot?.zone.zoneType,
    vehicleType: token.vehicleType,
  })
  const tax = Math.round(grossAmount * 0.18) // 18% GST
  const netAmount = grossAmount + tax

  // Create transaction
  const transaction = await prisma.transaction.create({
    data: {
      parkingLotId: token.parkingLotId,
      tokenId: token.id,
      entryTime: token.entryTime,
      exitTime,
      duration,
      grossAmount,
      tax,
      netAmount,
      paymentStatus: payment?.paymentMethod ? 'COMPLETED' : 'PENDING',
      paymentMethod: payment?.paymentMethod,
      paymentRef: payment?.paymentRef,
      paidAt: payment?.paymentMethod ? new Date() : null,
      receiptNumber: generateReceiptNumber(),
    },
  })

  // Update token
  const updatedToken = await prisma.token.update({
    where: { id },
    data: {
      status: 'COMPLETED',
      exitTime,
    },
    include: {
      parkingLot: {
        select: { id: true, name: true },
      },
      allocatedSlot: {
        select: {
          id: true,
          slotNumber: true,
          zone: {
            select: { name: true, code: true },
          },
        },
      },
    },
  })

  // Free up the slot
  if (token.allocatedSlot) {
    await prisma.slot.update({
      where: { id: token.allocatedSlot.id },
      data: {
        status: 'AVAILABLE',
        isOccupied: false,
      },
    })

    // End occupancy record
    await prisma.slotOccupancy.updateMany({
      where: {
        slotId: token.allocatedSlot.id,
        tokenId: token.id,
        endTime: null,
      },
      data: {
        endTime: exitTime,
      },
    })
  }

  return { token: updatedToken, transaction }
}

export function generateTokenNumber(): string {
  const date = new Date()
  const prefix = `TK${date.getFullYear().toString().slice(-2)}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`
  const suffix = uuidv4().slice(0, 6).toUpperCase()
  return `${prefix}-${suffix}`
}

export async function allocateSlot(data: {
  parkingLotId: string
  vehicleType?: string
  preferredZoneType?: string
  isAccessible?: boolean
  needsEvCharging?: boolean
}) {
  // Use transaction with row-level locking to prevent race conditions
  return await prisma.$transaction(async (tx) => {
    // Build slot query conditions
    const conditions: any = {
      zone: { parkingLotId: data.parkingLotId },
      status: 'AVAILABLE',
      isOccupied: false,
      isUnderMaintenance: false,
    }

    if (data.vehicleType) {
      conditions.OR = [
        { vehicleType: data.vehicleType },
        { vehicleType: 'ANY' },
      ]
    }

    if (data.isAccessible) {
      conditions.isAccessible = true
    }

    if (data.needsEvCharging) {
      conditions.hasEvCharger = true
    }

    if (data.preferredZoneType) {
      conditions.zone.zoneType = data.preferredZoneType
    }

    // Find available slot with FOR UPDATE lock using raw query
    // This prevents race conditions where multiple requests could allocate the same slot
    const slots = await tx.$queryRaw<Array<{
      id: string
      slotNumber: string
      zone_id: string
      zone_name: string
      zone_code: string
      zone_level: number
    }>>`
      SELECT s.id, s."slotNumber" as "slotNumber", z.id as zone_id, z.name as zone_name, z.code as zone_code, z.level as zone_level
      FROM slots s
      JOIN zones z ON s."zoneId" = z.id
      WHERE z."parkingLotId" = ${data.parkingLotId}
        AND s.status::text = 'AVAILABLE'
        AND s."isOccupied" = false
        AND s."isUnderMaintenance" = false
        ${data.vehicleType ? Prisma.sql`AND (s."vehicleType"::text = ${data.vehicleType} OR s."vehicleType"::text = 'ANY')` : Prisma.empty}
        ${data.isAccessible ? Prisma.sql`AND s."isAccessible" = true` : Prisma.empty}
        ${data.needsEvCharging ? Prisma.sql`AND s."hasEvCharger" = true` : Prisma.empty}
        ${data.preferredZoneType ? Prisma.sql`AND z."zoneType"::text = ${data.preferredZoneType}` : Prisma.empty}
      ORDER BY z.level ASC, z."sortOrder" ASC, s."slotNumber" ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    `

    if (slots.length === 0) {
      return null
    }

    const slot = slots[0]

    // Immediately mark the slot as reserved within the same transaction
    await tx.slot.update({
      where: { id: slot.id },
      data: {
        status: 'RESERVED',
        isOccupied: false,
      },
    })

    return {
      id: slot.id,
      slotNumber: slot.slotNumber,
      zone: {
        id: slot.zone_id,
        name: slot.zone_name,
        code: slot.zone_code,
        level: slot.zone_level,
      },
    }
  }, {
    isolationLevel: 'Serializable',
    timeout: 10000, // 10 second timeout
  })
}

/** What the car is: picks the pricing rule that applies to its zone and vehicle type. */
export interface FeeContext {
  zoneType?: ZoneType | null
  vehicleType?: VehicleType | null
}

export async function calculateParkingFee(
  parkingLotId: string,
  entryTime: Date,
  exitTime: Date,
  context: FeeContext = {}
): Promise<number> {
  const durationMinutes = Math.round((exitTime.getTime() - entryTime.getTime()) / 60000)
  // Every stay bills at least one hour.
  const durationHours = Math.max(1, Math.ceil(durationMinutes / 60))

  // Get applicable pricing rule
  // A rule with no zone/vehicle types listed applies to all of them.
  const applies: Prisma.PricingRuleWhereInput[] = []
  if (context.zoneType) {
    applies.push({ OR: [{ zoneTypes: { has: context.zoneType } }, { zoneTypes: { isEmpty: true } }] })
  }
  if (context.vehicleType) {
    applies.push({ OR: [{ vehicleTypes: { has: context.vehicleType } }, { vehicleTypes: { isEmpty: true } }] })
  }
  const pricingRule = await prisma.pricingRule.findFirst({
    where: {
      parkingLotId,
      isActive: true,
      ...(applies.length ? { AND: applies } : {}),
    },
    orderBy: { priority: 'desc' },
  })

  if (!pricingRule) {
    // Default: Rs 50 per hour
    return durationHours * 5000 // in paisa
  }

  switch (pricingRule.pricingModel) {
    case 'FLAT_RATE':
      return pricingRule.baseRate

    case 'HOURLY':
      const hourlyTotal = pricingRule.baseRate + (Math.max(0, durationHours - 1) * (pricingRule.hourlyRate || 0))
      return pricingRule.dailyMaxRate
        ? Math.min(hourlyTotal, pricingRule.dailyMaxRate)
        : hourlyTotal

    case 'SLAB':
      if (pricingRule.slabs && Array.isArray(pricingRule.slabs)) {
        let total = 0
        let remainingHours = durationHours
        const slabs = pricingRule.slabs as { upToHours: number; rate: number }[]

        for (const slab of slabs.sort((a, b) => a.upToHours - b.upToHours)) {
          if (remainingHours <= 0) break
          const hoursInSlab = Math.min(remainingHours, slab.upToHours)
          total += hoursInSlab * slab.rate
          remainingHours -= hoursInSlab
        }

        return total
      }
      return pricingRule.baseRate

    case 'FREE':
      return 0

    default:
      return pricingRule.baseRate
  }
}

export function generateReceiptNumber(): string {
  const date = new Date()
  const prefix = `RCP${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`
  const suffix = Math.random().toString(36).substring(2, 8).toUpperCase()
  return `${prefix}-${suffix}`
}
