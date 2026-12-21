/**
 * Gate Demo rules: a plate read at the entry gate starts a session, the same
 * plate at the exit gate ends it, and the bill is paid as a separate step.
 */
import prisma from '@/lib/db'
import type { PaymentMethod, VehicleType } from '@prisma/client'
import { normalizePlate } from '@/lib/alpr/client'
import { createToken, completeToken, NoSlotAvailableError } from './tokens'

export class GateError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message)
    this.name = 'GateError'
  }
}

export const GATE_PAYMENT_METHODS = ['CASH', 'CARD', 'UPI', 'WALLET'] as const
export type GatePaymentMethod = (typeof GATE_PAYMENT_METHODS)[number]

/** SUVs and vans use car bays. */
const SLOT_TYPE_FOR: Partial<Record<VehicleType, VehicleType>> = { SUV: 'CAR', VAN: 'CAR' }

function requirePlate(raw: string): string {
  const plate = normalizePlate(raw)
  if (!plate) throw new GateError(400, 'A number plate is required')
  return plate
}

export async function gateEntry(input: { parkingLotId: string; licensePlate: string; vehicleType: VehicleType }) {
  const plate = requirePlate(input.licensePlate)

  const inside = await prisma.token.findFirst({
    where: { parkingLotId: input.parkingLotId, licensePlate: plate, status: 'ACTIVE' },
  })
  if (inside) throw new GateError(409, `${plate} is already inside`)

  let token
  try {
    token = await createToken({
      parkingLotId: input.parkingLotId,
      tokenType: 'ANPR',
      licensePlate: plate,
      vehicleType: input.vehicleType,
      slotVehicleType: SLOT_TYPE_FOR[input.vehicleType],
      requireSlot: true,
    })
  } catch (error) {
    if (error instanceof NoSlotAvailableError) throw new GateError(409, error.message)
    throw error
  }

  // The car is physically in the bay now, not just reserved.
  const slot = token.allocatedSlot!
  await prisma.slot.update({ where: { id: slot.id }, data: { status: 'OCCUPIED', isOccupied: true } })
  await prisma.slotOccupancy.create({ data: { slotId: slot.id, tokenId: token.id, vehicleId: token.vehicleId } })
  return token
}

export async function gateExit(input: { parkingLotId: string; licensePlate: string }) {
  const plate = requirePlate(input.licensePlate)
  const active = await prisma.token.findFirst({
    where: { parkingLotId: input.parkingLotId, licensePlate: plate, status: 'ACTIVE' },
  })
  if (active) return completeToken(active.id)

  // Already through the exit but not paid: show the same bill again.
  const unpaid = await prisma.transaction.findFirst({
    where: { parkingLotId: input.parkingLotId, paymentStatus: 'PENDING', token: { tokenType: 'ANPR', licensePlate: plate } },
    orderBy: { exitTime: 'desc' },
    include: { token: { include: { allocatedSlot: { select: { slotNumber: true } } } } },
  })
  if (!unpaid) throw new GateError(404, 'No car with this plate inside')
  const { token, ...transaction } = unpaid
  return { token, transaction }
}

export async function payTransaction(input: { transactionId: string; paymentMethod: PaymentMethod }) {
  const tx = await prisma.transaction.findUnique({ where: { id: input.transactionId } })
  if (!tx) throw new GateError(404, 'Transaction not found')
  if (tx.paymentStatus !== 'PENDING') throw new GateError(409, 'Already paid')
  return prisma.transaction.update({
    where: { id: tx.id },
    data: { paymentStatus: 'COMPLETED', paymentMethod: input.paymentMethod, paidAt: new Date() },
  })
}

/** Cars currently inside via the gate (ANPR tokens), newest first. */
export async function listActiveGateTokens(parkingLotId: string) {
  const rows = await prisma.token.findMany({
    where: { parkingLotId, status: 'ACTIVE', tokenType: 'ANPR' },
    orderBy: { entryTime: 'desc' },
    take: 50,
    include: { allocatedSlot: { select: { slotNumber: true, zone: { select: { name: true } } } } },
  })
  return rows.map((t) => ({
    tokenId: t.id,
    tokenNumber: t.tokenNumber,
    licensePlate: t.licensePlate,
    vehicleType: t.vehicleType,
    entryTime: t.entryTime,
    slotNumber: t.allocatedSlot?.slotNumber ?? null,
    zoneName: t.allocatedSlot?.zone.name ?? null,
  }))
}

/** Gate exits whose bill is not paid yet. */
export async function listPendingPayments(parkingLotId: string) {
  const rows = await prisma.transaction.findMany({
    where: { parkingLotId, paymentStatus: 'PENDING', token: { tokenType: 'ANPR' } },
    orderBy: { exitTime: 'desc' },
    take: 50,
    include: { token: { select: { tokenNumber: true, licensePlate: true } } },
  })
  return rows.map((t) => ({
    transactionId: t.id,
    tokenNumber: t.token?.tokenNumber ?? null,
    licensePlate: t.token?.licensePlate ?? null,
    exitTime: t.exitTime,
    duration: t.duration,
    grossAmount: t.grossAmount,
    tax: t.tax,
    netAmount: t.netAmount,
    receiptNumber: t.receiptNumber,
  }))
}

/** Gate journeys paid today (server's day), newest first. */
export async function listCompletedToday(parkingLotId: string) {
  const startOfDay = new Date()
  startOfDay.setHours(0, 0, 0, 0)
  const rows = await prisma.transaction.findMany({
    where: { parkingLotId, paymentStatus: 'COMPLETED', paidAt: { gte: startOfDay }, token: { tokenType: 'ANPR' } },
    orderBy: { paidAt: 'desc' },
    take: 50,
    include: { token: { select: { tokenNumber: true, licensePlate: true } } },
  })
  return rows.map((t) => ({
    transactionId: t.id,
    licensePlate: t.token?.licensePlate ?? null,
    tokenNumber: t.token?.tokenNumber ?? null,
    duration: t.duration,
    netAmount: t.netAmount,
    paymentMethod: t.paymentMethod,
    paidAt: t.paidAt,
    receiptNumber: t.receiptNumber,
  }))
}
