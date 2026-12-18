import { describe, it, expect } from 'vitest'
import { NextRequest } from 'next/server'
import { proxy } from '@/proxy'

const BASE = 'https://sparking.example.com'
const call = (path: string, method = 'GET') => proxy(new NextRequest(BASE + path, { method }))

describe('proxy: read-only data behind public pages', () => {
  it('lets anonymous GET /api/find-car through', async () => {
    const res = await call('/api/find-car?token=PMC1016')
    expect(res.status).not.toBe(401)
  })

  it('lets anonymous GET /api/parking-lots/:id/status through (kiosk)', async () => {
    const res = await call('/api/parking-lots/lot123/status')
    expect(res.status).not.toBe(401)
  })

  it('still requires auth for other parking-lot endpoints', async () => {
    const res = await call('/api/parking-lots/lot123')
    expect(res.status).toBe(401)
  })

  it('still requires auth for non-GET requests to /api/find-car', async () => {
    const res = await call('/api/find-car', 'POST')
    expect(res.status).toBe(401)
  })

  it('keeps rate limiting on /api/find-car', async () => {
    const res = await call('/api/find-car?plate=MH01AB1234')
    expect(res.headers.get('x-ratelimit-limit')).not.toBeNull()
  })
})
