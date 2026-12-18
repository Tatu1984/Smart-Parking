import { describe, it, expect, vi, afterEach } from 'vitest'
import { MediaMtxClient } from './mediamtx-client'

const base = { controlUrl: 'http://mtx:9997', hlsBase: 'http://mtx:8888', webrtcBase: 'http://mtx:8889' }

afterEach(() => vi.unstubAllGlobals())

function stubFetch() {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response('{}', { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('MediaMtxClient control API auth', () => {
  it('sends Basic auth when apiUser is configured', async () => {
    const fetchMock = stubFetch()
    const client = new MediaMtxClient({ ...base, apiUser: 'sparking_api', apiPass: 's3cret' })
    await client.addOrReplacePath('cam-1', 'rtsp://192.168.1.10/stream')
    const init = fetchMock.mock.calls[0][1] as RequestInit
    const headers = init.headers as Record<string, string>
    expect(headers.Authorization).toBe('Basic ' + Buffer.from('sparking_api:s3cret').toString('base64'))
    expect(headers['Content-Type']).toBe('application/json')
  })

  it('sends no Authorization header without apiUser', async () => {
    const fetchMock = stubFetch()
    const client = new MediaMtxClient(base)
    await client.ping()
    const headers = (fetchMock.mock.calls[0][1] as RequestInit).headers as Record<string, string>
    expect(headers.Authorization).toBeUndefined()
  })
})
