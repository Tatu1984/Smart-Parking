import { describe, it, expect, vi, beforeEach } from 'vitest'

const db = vi.hoisted(() => ({
  token: { findFirst: vi.fn(), findMany: vi.fn() },
  slot: { update: vi.fn() },
  slotOccupancy: { create: vi.fn() },
  transaction: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn(), findMany: vi.fn() },
}))
const tokens = vi.hoisted(() => ({ createToken: vi.fn(), completeToken: vi.fn() }))
vi.mock('@/lib/db', () => ({ default: db, prisma: db }))
vi.mock('./tokens', async (orig) => {
  const actual = await orig<typeof import('./tokens')>()
  return { ...actual, createToken: tokens.createToken, completeToken: tokens.completeToken }
})

import { gateEntry, gateExit, payTransaction, listCompletedToday, GateError } from './gate'
import { NoSlotAvailableError } from './tokens'

beforeEach(() => vi.clearAllMocks())

const createdToken = {
  id: 't1', tokenNumber: 'TK261218-ABC123', vehicleId: 'v1', licensePlate: 'KL7BJ5559',
  allocatedSlot: { id: 's1', slotNumber: 'B1-004', zone: { id: 'z1', name: 'Basement 1', code: 'B1', level: -1 } },
}

async function expectGateError(p: Promise<unknown>, status: number, message: RegExp) {
  const err = (await p.catch((e: unknown) => e)) as GateError
  expect(err).toBeInstanceOf(GateError)
  expect(err.status).toBe(status)
  expect(err.message).toMatch(message)
}

describe('gateEntry', () => {
  it('refuses a plate that already has an active session', async () => {
    db.token.findFirst.mockResolvedValue({ id: 'old' })
    await expectGateError(gateEntry({ parkingLotId: 'lot1', licensePlate: 'kl 7bj 5559', vehicleType: 'CAR' }), 409, /already inside/)
    expect(tokens.createToken).not.toHaveBeenCalled()
  })

  it('refuses with 409 when no slot is free for the vehicle type', async () => {
    db.token.findFirst.mockResolvedValue(null)
    tokens.createToken.mockRejectedValue(new NoSlotAvailableError('BUS'))
    await expectGateError(gateEntry({ parkingLotId: 'lot1', licensePlate: 'KA19P8488', vehicleType: 'BUS' }), 409, /No free slot for BUS/)
  })

  it('refuses an empty plate', async () => {
    await expectGateError(gateEntry({ parkingLotId: 'lot1', licensePlate: ' -- ', vehicleType: 'CAR' }), 400, /plate/i)
  })

  it('creates an ANPR token with the normalised plate, occupies the slot and opens an occupancy record', async () => {
    db.token.findFirst.mockResolvedValue(null)
    tokens.createToken.mockResolvedValue(createdToken)
    const token = await gateEntry({ parkingLotId: 'lot1', licensePlate: 'kl-7bj 5559', vehicleType: 'CAR' })
    expect(tokens.createToken).toHaveBeenCalledWith({
      parkingLotId: 'lot1', tokenType: 'ANPR', licensePlate: 'KL7BJ5559', vehicleType: 'CAR', requireSlot: true,
    })
    expect(db.slot.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { status: 'OCCUPIED', isOccupied: true } })
    expect(db.slotOccupancy.create).toHaveBeenCalledWith({ data: { slotId: 's1', tokenId: 't1', vehicleId: 'v1' } })
    expect(token.id).toBe('t1')
  })
})

describe('gateEntry vehicle types', () => {
  it('parks an SUV in a car slot but records it as an SUV', async () => {
    db.token.findFirst.mockResolvedValue(null)
    tokens.createToken.mockResolvedValue(createdToken)
    await gateEntry({ parkingLotId: 'lot1', licensePlate: 'KA19P8488', vehicleType: 'SUV' })
    expect(tokens.createToken).toHaveBeenCalledWith(expect.objectContaining({ vehicleType: 'SUV', slotVehicleType: 'CAR' }))
  })

  it('parks a van in a car slot', async () => {
    db.token.findFirst.mockResolvedValue(null)
    tokens.createToken.mockResolvedValue(createdToken)
    await gateEntry({ parkingLotId: 'lot1', licensePlate: 'KA19P8488', vehicleType: 'VAN' })
    expect(tokens.createToken).toHaveBeenCalledWith(expect.objectContaining({ vehicleType: 'VAN', slotVehicleType: 'CAR' }))
  })
})

describe('gateExit', () => {
  it('returns 404 when no car with that plate is inside', async () => {
    db.token.findFirst.mockResolvedValue(null)
    db.transaction.findFirst.mockResolvedValue(null)
    await expectGateError(gateExit({ parkingLotId: 'lot1', licensePlate: 'KL7BJ5559' }), 404, /No car with this plate inside/)
  })

  it('brings back the unpaid bill of a car that already went through exit', async () => {
    const token = { id: 't1', licensePlate: 'KL7BJ5559', allocatedSlot: { slotNumber: 'B2-002' } }
    db.token.findFirst.mockResolvedValue(null)
    db.transaction.findFirst.mockResolvedValue({ id: 'tx1', netAmount: 4720, paymentStatus: 'PENDING', token })
    const out = await gateExit({ parkingLotId: 'lot1', licensePlate: 'kl 7bj 5559' })
    expect(db.transaction.findFirst.mock.calls[0][0].where).toEqual({
      parkingLotId: 'lot1', paymentStatus: 'PENDING', token: { tokenType: 'ANPR', licensePlate: 'KL7BJ5559' },
    })
    expect(out.token).toEqual(token)
    expect(out.transaction).toEqual({ id: 'tx1', netAmount: 4720, paymentStatus: 'PENDING' })
    expect(tokens.completeToken).not.toHaveBeenCalled()
  })

  it('bills the new visit when the car is inside again, even with an older unpaid bill', async () => {
    db.token.findFirst.mockResolvedValue({ id: 't2' })
    tokens.completeToken.mockResolvedValue({ token: { id: 't2' }, transaction: { id: 'tx2' } })
    const out = await gateExit({ parkingLotId: 'lot1', licensePlate: 'KL7BJ5559' })
    expect(out.transaction.id).toBe('tx2')
    expect(db.transaction.findFirst).not.toHaveBeenCalled()
  })

  it('completes the active token without payment', async () => {
    db.token.findFirst.mockResolvedValue({ id: 't1' })
    tokens.completeToken.mockResolvedValue({ token: { id: 't1' }, transaction: { id: 'tx1', paymentStatus: 'PENDING' } })
    const out = await gateExit({ parkingLotId: 'lot1', licensePlate: 'kl7bj5559' })
    expect(db.token.findFirst).toHaveBeenCalledWith({ where: { parkingLotId: 'lot1', licensePlate: 'KL7BJ5559', status: 'ACTIVE' } })
    expect(tokens.completeToken).toHaveBeenCalledWith('t1')
    expect(out.transaction.paymentStatus).toBe('PENDING')
  })
})

describe('payTransaction', () => {
  it('returns 404 for an unknown transaction', async () => {
    db.transaction.findUnique.mockResolvedValue(null)
    await expectGateError(payTransaction({ transactionId: 'nope', paymentMethod: 'CASH' }), 404, /not found/i)
  })

  it('refuses a transaction that is already paid', async () => {
    db.transaction.findUnique.mockResolvedValue({ id: 'tx1', paymentStatus: 'COMPLETED' })
    await expectGateError(payTransaction({ transactionId: 'tx1', paymentMethod: 'CASH' }), 409, /Already paid/)
  })

  it('marks a pending transaction paid with the chosen method', async () => {
    db.transaction.findUnique.mockResolvedValue({ id: 'tx1', paymentStatus: 'PENDING' })
    db.transaction.update.mockImplementation(async ({ data }) => ({ id: 'tx1', ...data }))
    const tx = await payTransaction({ transactionId: 'tx1', paymentMethod: 'UPI' })
    expect(tx.paymentStatus).toBe('COMPLETED')
    expect(tx.paymentMethod).toBe('UPI')
    expect(tx.paidAt).toBeInstanceOf(Date)
  })
})

describe('listCompletedToday', () => {
  it('lists paid gate journeys from today, newest first', async () => {
    db.transaction.findMany.mockResolvedValue([
      { id: 'tx1', duration: 75, netAmount: 4720, paymentMethod: 'UPI', paidAt: new Date(), receiptNumber: 'R1',
        token: { tokenNumber: 'TK1', licensePlate: 'KL7BJ5559' } },
    ])
    const rows = await listCompletedToday('lot1')
    const where = db.transaction.findMany.mock.calls[0][0].where
    expect(where.paymentStatus).toBe('COMPLETED')
    expect(where.token).toEqual({ tokenType: 'ANPR' })
    expect(where.paidAt.gte).toBeInstanceOf(Date)
    expect(where.paidAt.gte.getHours()).toBe(0)
    expect(rows).toEqual([{ transactionId: 'tx1', licensePlate: 'KL7BJ5559', tokenNumber: 'TK1', duration: 75,
      netAmount: 4720, paymentMethod: 'UPI', paidAt: expect.any(Date), receiptNumber: 'R1' }])
  })
})
