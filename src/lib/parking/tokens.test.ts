import { describe, it, expect, vi, beforeEach } from 'vitest'

const db = vi.hoisted(() => ({
  pricingRule: { findFirst: vi.fn() },
  token: { findUnique: vi.fn(), update: vi.fn() },
  transaction: { create: vi.fn() },
  slot: { update: vi.fn() },
  slotOccupancy: { updateMany: vi.fn() },
  $transaction: vi.fn(),
}))
vi.mock('@/lib/db', () => ({ default: db, prisma: db }))

import { calculateParkingFee, completeToken, createToken, NoSlotAvailableError } from './tokens'

const entry = new Date('2026-12-18T10:00:00Z')
const minutesLater = (m: number) => new Date(entry.getTime() + m * 60_000)

beforeEach(() => vi.clearAllMocks())

describe('calculateParkingFee', () => {
  it('bills the base rate for a 2-minute stay on an hourly rule', async () => {
    db.pricingRule.findFirst.mockResolvedValue({ pricingModel: 'HOURLY', baseRate: 2000, hourlyRate: 2000, dailyMaxRate: null })
    expect(await calculateParkingFee('lot1', entry, minutesLater(2))).toBe(2000)
  })

  it('bills a second hour after 61 minutes on an hourly rule', async () => {
    db.pricingRule.findFirst.mockResolvedValue({ pricingModel: 'HOURLY', baseRate: 2000, hourlyRate: 2000, dailyMaxRate: null })
    expect(await calculateParkingFee('lot1', entry, minutesLater(61))).toBe(4000)
  })

  it('bills at least one hour for a zero-minute stay', async () => {
    db.pricingRule.findFirst.mockResolvedValue(null)
    expect(await calculateParkingFee('lot1', entry, minutesLater(0))).toBe(5000)
  })

  it('falls back to Rs 50/hour without a pricing rule', async () => {
    db.pricingRule.findFirst.mockResolvedValue(null)
    expect(await calculateParkingFee('lot1', entry, minutesLater(30))).toBe(5000)
  })
})

describe('calculateParkingFee rule matching', () => {
  it('only considers rules for the car\'s zone type and vehicle type', async () => {
    db.pricingRule.findFirst.mockResolvedValue(null)
    await calculateParkingFee('lot1', entry, minutesLater(30), { zoneType: 'GENERAL', vehicleType: 'CAR' })
    const where = db.pricingRule.findFirst.mock.calls[0][0].where
    expect(where.AND).toEqual([
      { OR: [{ zoneTypes: { has: 'GENERAL' } }, { zoneTypes: { isEmpty: true } }] },
      { OR: [{ vehicleTypes: { has: 'CAR' } }, { vehicleTypes: { isEmpty: true } }] },
    ])
  })
})

describe('completeToken', () => {
  beforeEach(() => {
    db.token.findUnique.mockResolvedValue({ id: 't1', parkingLotId: 'lot1', entryTime: entry, vehicleType: 'CAR',
      allocatedSlot: { id: 's1', zone: { zoneType: 'GENERAL' } } })
    db.pricingRule.findFirst.mockResolvedValue(null)
    db.transaction.create.mockImplementation(async ({ data }) => ({ id: 'tx1', ...data }))
    db.token.update.mockResolvedValue({ id: 't1', status: 'COMPLETED' })
  })

  it('leaves the transaction PENDING when no payment is given', async () => {
    const { transaction } = await completeToken('t1')
    expect(transaction.paymentStatus).toBe('PENDING')
    expect(transaction.paidAt).toBeNull()
  })

  it('marks the transaction COMPLETED when paid by UPI', async () => {
    const { transaction } = await completeToken('t1', { paymentMethod: 'UPI' })
    expect(transaction.paymentStatus).toBe('COMPLETED')
    expect(transaction.paymentMethod).toBe('UPI')
  })

  it('prices the stay with the rule for the slot\'s zone and the vehicle type', async () => {
    await completeToken('t1')
    const where = db.pricingRule.findFirst.mock.calls[0][0].where
    expect(where.AND[0].OR[0]).toEqual({ zoneTypes: { has: 'GENERAL' } })
    expect(where.AND[1].OR[0]).toEqual({ vehicleTypes: { has: 'CAR' } })
  })

  it('frees the slot and ends the occupancy record', async () => {
    await completeToken('t1')
    expect(db.slot.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { status: 'AVAILABLE', isOccupied: false } })
    expect(db.slotOccupancy.updateMany).toHaveBeenCalled()
  })
})

describe('createToken with requireSlot', () => {
  it('throws NoSlotAvailableError and creates no token when the lot has no free slot', async () => {
    db.$transaction.mockResolvedValue(null) // allocateSlot finds nothing
    const tokenCreate = vi.fn()
    ;(db.token as Record<string, unknown>).create = tokenCreate
    await expect(
      createToken({ parkingLotId: 'lot1', tokenType: 'ANPR', vehicleType: 'BUS', requireSlot: true })
    ).rejects.toBeInstanceOf(NoSlotAvailableError)
    expect(tokenCreate).not.toHaveBeenCalled()
  })
})
