import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { normalizePlate, readPlate, AlprUnavailableError, AlprNotConfiguredError } from './client'

const image = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' })

beforeEach(() => {
  process.env.ALPR_URL = 'https://alpr.example.com/'
  process.env.ALPR_API_KEY = 'k123'
})
afterEach(() => vi.unstubAllGlobals())

describe('normalizePlate', () => {
  it('uppercases and keeps only letters and digits', () => {
    expect(normalizePlate(' ka-01 ab 1234 ')).toBe('KA01AB1234')
  })
})

describe('readPlate', () => {
  it('sends the bearer key and returns normalised plates', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      Response.json({ plates: [{ text: 'kl-7bj 5559', confidence: 0.98, box: { x1: 1, y1: 2, x2: 3, y2: 4 } }] })
    )
    vi.stubGlobal('fetch', fetchMock)
    const plates = await readPlate(image)
    expect(fetchMock.mock.calls[0][0]).toBe('https://alpr.example.com/read')
    expect((fetchMock.mock.calls[0][1]?.headers as Record<string, string>).Authorization).toBe('Bearer k123')
    expect(plates).toEqual([{ text: 'KL7BJ5559', confidence: 0.98, box: { x1: 1, y1: 2, x2: 3, y2: 4 } }])
  })

  it('returns an empty list when no plate is found', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ plates: [] })))
    expect(await readPlate(image)).toEqual([])
  })

  it('throws AlprUnavailableError when the reader cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed') }))
    await expect(readPlate(image)).rejects.toBeInstanceOf(AlprUnavailableError)
  })

  it('throws AlprUnavailableError on a 5xx from the tunnel', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('bad gateway', { status: 502 })))
    await expect(readPlate(image)).rejects.toBeInstanceOf(AlprUnavailableError)
  })

  it('throws AlprNotConfiguredError without ALPR_URL', async () => {
    delete process.env.ALPR_URL
    await expect(readPlate(image)).rejects.toBeInstanceOf(AlprNotConfiguredError)
  })
})
