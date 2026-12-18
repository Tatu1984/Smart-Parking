import { describe, it, expect } from 'vitest'
import { NextRequest } from 'next/server'
import { proxy } from '@/proxy'

const BASE = 'https://sparking.example.com'
const call = (path: string, method = 'GET', base = BASE) => proxy(new NextRequest(base + path, { method }))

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

describe('proxy: kiosk address', () => {
  it('opens the kiosk gate at / on kiosk.<domain>', async () => {
    const res = await call('/', 'GET', 'https://kiosk.example.com')
    expect(res.headers.get('x-middleware-rewrite')).toBe('https://kiosk.example.com/kiosk/gate')
  })

  it('opens the kiosk gate at / on local port 3001', async () => {
    const res = await call('/', 'GET', 'http://localhost:3001')
    expect(res.headers.get('x-middleware-rewrite')).toBe('http://localhost:3001/kiosk/gate')
  })

  it('leaves / alone on the admin address', async () => {
    const res = await call('/')
    expect(res.headers.get('x-middleware-rewrite')).toBeNull()
  })

  it('sends a signed-out visitor at the kiosk gate to login', async () => {
    const res = await call('/kiosk/gate')
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toContain('/login?from=%2Fkiosk%2Fgate')
  })

  it('keeps the public kiosk display open without login', async () => {
    const res = await call('/kiosk')
    expect(res.status).not.toBe(307)
  })
})
