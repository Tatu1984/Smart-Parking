import { NextRequest, NextResponse } from 'next/server'
import { spawn } from 'child_process'
import { prisma } from '@/lib/db'
import { getSession } from '@/lib/auth'
import { logger } from '@/lib/logger'
import { decrypt } from '@/lib/crypto/encryption'
import {
  buildCredentialedRtspUrl,
  providerForCamera,
  registerCameraStream,
  streamKeyFor,
} from '@/lib/streaming'

/**
 * Probe RTSP stream connectivity (via the media server, or FFprobe)
 * Updates camera status to ONLINE/OFFLINE based on result
 *
 * POST /api/cameras/[id]/probe
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getSession()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id } = await params

    const camera = await prisma.camera.findUnique({
      where: { id },
    })

    if (!camera) {
      return NextResponse.json({ error: 'Camera not found' }, { status: 404 })
    }

    if (!camera.rtspUrl) {
      return NextResponse.json({ error: 'No RTSP URL configured' }, { status: 400 })
    }

    // Pull cameras are tested through the media server that actually streams
    // them: the web tier may have no ffprobe and may not reach the camera's
    // network. Set CAMERA_PROBE_MODE=ffprobe to probe from this server instead.
    const probeResult =
      camera.sourceMode !== 'EDGE_PUSH' && process.env.CAMERA_PROBE_MODE !== 'ffprobe'
        ? await probeViaMediaServer(camera)
        : await probeRtspStream(
            // Decrypted credentials, correctly URL-encoded (same @-in-password
            // handling as the streaming layer).
            buildCredentialedRtspUrl({
              rtspUrl: camera.rtspUrl,
              username: camera.username ? decrypt(camera.username) : null,
              password: camera.password ? decrypt(camera.password) : null,
            })
          )

    // Update camera status in DB
    const newStatus = probeResult.success ? 'ONLINE' : 'OFFLINE'
    await prisma.camera.update({
      where: { id },
      data: {
        status: newStatus,
        lastPingAt: new Date(),
        ...(newStatus === 'ONLINE' && { lastOnlineAt: new Date() }),
        ...(newStatus === 'OFFLINE' && { lastOfflineAt: new Date() }),
        ...(probeResult.resolution && { resolution: probeResult.resolution }),
        ...(probeResult.fps && { fps: probeResult.fps }),
      },
    })

    // Record the probe outcome in the connection log for diagnostics.
    await prisma.cameraConnectionLog.create({
      data: {
        cameraId: id,
        eventType: probeResult.success ? 'CONNECTED' : 'NETWORK_ERROR',
        message: probeResult.success
          ? `probe ok: ${probeResult.resolution || 'stream'} ${probeResult.codec || ''}`.trim()
          : `probe failed: ${probeResult.error || 'unreachable'}`,
      },
    })

    return NextResponse.json({
      success: true,
      data: {
        status: newStatus,
        resolution: probeResult.resolution,
        fps: probeResult.fps,
        codec: probeResult.codec,
        message: probeResult.success
          ? 'Camera is reachable and streaming'
          : probeResult.error || 'Camera is not reachable',
      },
    })
  } catch (error) {
    logger.error('Probe error:', error instanceof Error ? error : undefined)
    return NextResponse.json(
      { error: 'Failed to probe camera' },
      { status: 500 }
    )
  }
}

interface ProbeResult {
  success: boolean
  resolution?: string
  fps?: number
  codec?: string
  error?: string
}

/**
 * Ask the media server to (re)pull the camera, then wait up to ~10s for the
 * stream to become ready. Ready means the media server is receiving tracks
 * from the camera, the same path a viewer's playback uses.
 */
async function probeViaMediaServer(
  camera: Parameters<typeof registerCameraStream>[0]
): Promise<ProbeResult> {
  try {
    await registerCameraStream(camera)
  } catch (error) {
    logger.warn('probe: media server registration failed', {
      cameraId: camera.id,
      error: error instanceof Error ? error.message : String(error),
    })
    return { success: false, error: 'Media server is not reachable' }
  }

  const provider = providerForCamera(camera)
  const key = streamKeyFor(camera)
  for (let attempt = 0; attempt < 10; attempt++) {
    const health = await provider.health(key)
    if (health.ready) {
      return { success: true, codec: health.tracks?.join(', ') }
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  return {
    success: false,
    error: 'Media server could not read the camera (check the RTSP address, login and network)',
  }
}

/** Parse an FFprobe rational frame-rate string ("num/den") to a number. */
function parseFrameRate(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined
  const [numStr, denStr] = value.split('/')
  const num = Number(numStr)
  const den = denStr === undefined ? 1 : Number(denStr)
  if (!isFinite(num) || !isFinite(den) || den === 0) return undefined
  return num / den
}

function probeRtspStream(rtspUrl: string): Promise<ProbeResult> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    const errChunks: Buffer[] = []

    const ffprobe = spawn('ffprobe', [
      '-rtsp_transport', 'tcp',
      '-v', 'error',
      '-show_entries', 'stream=width,height,r_frame_rate,codec_name',
      '-of', 'json',
      '-timeout', '5000000',  // 5 second timeout in microseconds
      rtspUrl,
    ])

    const timeout = setTimeout(() => {
      ffprobe.kill('SIGTERM')
      resolve({ success: false, error: 'Connection timed out (5s)' })
    }, 8000)

    ffprobe.stdout.on('data', (data: Buffer) => {
      chunks.push(data)
    })

    ffprobe.stderr.on('data', (data: Buffer) => {
      errChunks.push(data)
    })

    ffprobe.on('close', (code) => {
      clearTimeout(timeout)

      if (code === 0 && chunks.length > 0) {
        try {
          const output = JSON.parse(Buffer.concat(chunks).toString())
          const stream = output.streams?.[0]

          if (stream) {
            // r_frame_rate is a "num/den" rational string, e.g. "25/1" → 25.
            const fps = parseFrameRate(stream.r_frame_rate)

            resolve({
              success: true,
              resolution: stream.width && stream.height
                ? `${stream.width}x${stream.height}`
                : undefined,
              fps: fps !== undefined ? Math.round(fps) : undefined,
              codec: stream.codec_name,
            })
          } else {
            resolve({ success: true })
          }
        } catch {
          resolve({ success: true })
        }
      } else {
        const errOutput = Buffer.concat(errChunks).toString().trim()
        resolve({
          success: false,
          error: errOutput.slice(0, 200) || `FFprobe exited with code ${code}`,
        })
      }
    })

    ffprobe.on('error', (error) => {
      clearTimeout(timeout)
      resolve({
        success: false,
        error: error.message.includes('ENOENT')
          ? 'FFmpeg/FFprobe not installed on server'
          : error.message,
      })
    })
  })
}
