/**
 * Client for the SParking plate reader (alpr-service), which runs on the
 * site's media PC and is reached through a tunnel at ALPR_URL.
 */

export interface PlateBox {
  x1: number
  y1: number
  x2: number
  y2: number
}

export interface PlateReading {
  text: string
  confidence: number
  box: PlateBox
}

/** The reader is configured but could not be reached or failed. */
export class AlprUnavailableError extends Error {
  constructor(message = 'Plate reader offline') {
    super(message)
    this.name = 'AlprUnavailableError'
  }
}

/** ALPR_URL / ALPR_API_KEY are not set. */
export class AlprNotConfiguredError extends Error {
  constructor() {
    super('Plate reader is not configured')
    this.name = 'AlprNotConfiguredError'
  }
}

const TIMEOUT_MS = 10_000

/** Uppercase, letters and digits only: ' ka-01 ab 1234 ' → 'KA01AB1234'. */
export function normalizePlate(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

export async function readPlate(image: Blob): Promise<PlateReading[]> {
  const baseUrl = process.env.ALPR_URL
  const apiKey = process.env.ALPR_API_KEY
  if (!baseUrl || !apiKey) throw new AlprNotConfiguredError()

  const form = new FormData()
  form.append('image', image, 'plate.jpg')

  let res: Response
  try {
    res = await fetch(`${baseUrl.replace(/\/$/, '')}/read`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    throw new AlprUnavailableError()
  }
  if (res.status >= 500 || res.status === 401) {
    // 401 means our key and the reader's disagree: treat as unavailable, not the user's fault.
    throw new AlprUnavailableError()
  }
  if (!res.ok) {
    throw new Error(`Plate reader rejected the image (${res.status})`)
  }

  const body = (await res.json()) as { plates?: PlateReading[] }
  return (body.plates ?? []).map((p) => ({ ...p, text: normalizePlate(p.text) }))
}
