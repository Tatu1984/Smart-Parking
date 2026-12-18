// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { NextRequest } from 'next/server'
import { proxy } from '@/proxy'
import { signToken } from '@/lib/auth/jwt'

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
  const signedIn = async (base: string, path = '/') => {
    const token = await signToken({ userId: 'u1', email: 'op@example.com', role: 'OPERATOR', organizationId: 'o1' })
    return proxy(new NextRequest(base + path, { headers: { cookie: `auth-token=${token}` } }))
  }

  it('opens the kiosk gate at / on kiosk.<domain> when signed in', async () => {
    const res = await signedIn('https://kiosk.example.com')
    expect(res.headers.get('x-middleware-rewrite')).toBe('https://kiosk.example.com/kiosk/gate')
  })

  it('opens the kiosk gate at / on local port 3001 when signed in', async () => {
    const res = await signedIn('http://localhost:3001')
    expect(res.headers.get('x-middleware-rewrite')).toBe('http://localhost:3001/kiosk/gate')
  })

  it('sends a signed-out visitor at the kiosk root to login', async () => {
    const res = await call('/', 'GET', 'https://kiosk.example.com')
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe('https://kiosk.example.com/login?from=%2F')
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

describe('proxy: login page for a signed-in user', () => {
  const signedInAt = async (url: string) => {
    const token = await signToken({ userId: 'u1', email: 'op@example.com', role: 'OPERATOR', organizationId: 'o1' })
    return proxy(new NextRequest(url, { headers: { cookie: `auth-token=${token}` } }))
  }

  it('returns to the page in ?from', async () => {
    const res = await signedInAt('http://localhost:3001/login?from=%2F')
    expect(res.headers.get('location')).toBe('http://localhost:3001/')
  })

  it('goes to the dashboard without ?from', async () => {
    const res = await signedInAt('https://sparking.example.com/login')
    expect(res.headers.get('location')).toBe('https://sparking.example.com/dashboard')
  })

  it('ignores an off-site ?from', async () => {
    const res = await signedInAt('https://sparking.example.com/login?from=%2F%2Fevil.example.com')
    expect(res.headers.get('location')).toBe('https://sparking.example.com/dashboard')
  })
})
