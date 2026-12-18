import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const auth = vi.hoisted(() => ({ getAuthUser: vi.fn() }))
const alpr = vi.hoisted(() => ({ readPlate: vi.fn() }))
vi.mock('@/lib/auth/getAuthUser', () => auth)
vi.mock('@/lib/alpr/client', async (orig) => ({ ...(await orig<typeof import('@/lib/alpr/client')>()), readPlate: alpr.readPlate }))

import { POST } from './route'
import { AlprUnavailableError } from '@/lib/alpr/client'

function req(bytes: number) {
  const form = new FormData()
  form.append('image', new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }), 'p.jpg')
  return new NextRequest('https://x.test/api/gate-demo/read', { method: 'POST', body: form })
}

beforeEach(() => {
  vi.clearAllMocks()
  auth.getAuthUser.mockResolvedValue({ id: 'u1', role: 'OPERATOR', organizationId: 'o1' })
})

describe('POST /api/gate-demo/read', () => {
  it('rejects users without an operator role', async () => {
    auth.getAuthUser.mockResolvedValue({ id: 'u1', role: 'VIEWER', organizationId: 'o1' })
    expect((await POST(req(10))).status).toBe(403)
  })

  it('rejects images over 4 MB with 413', async () => {
    const res = await POST(req(4 * 1024 * 1024 + 1))
    expect(res.status).toBe(413)
    expect(alpr.readPlate).not.toHaveBeenCalled()
  })

  it('answers 503 "Plate reader offline" when the reader is down', async () => {
    alpr.readPlate.mockRejectedValue(new AlprUnavailableError())
    const res = await POST(req(10))
    expect(res.status).toBe(503)
    expect((await res.json()).error).toBe('Plate reader offline')
  })

  it('returns the plates the reader found', async () => {
    alpr.readPlate.mockResolvedValue([{ text: 'KL7BJ5559', confidence: 0.98, box: { x1: 1, y1: 2, x2: 3, y2: 4 } }])
    const res = await POST(req(10))
    expect(res.status).toBe(200)
    expect((await res.json()).data.plates[0].text).toBe('KL7BJ5559')
  })
})
