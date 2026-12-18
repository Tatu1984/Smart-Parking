import { NextRequest } from 'next/server'
import { errorResponse, successResponse } from '@/lib/utils/api'
import { readPlate, AlprNotConfiguredError, AlprUnavailableError } from '@/lib/alpr/client'
import { requireGateOperator, gateErrorResponse } from '@/lib/parking/gate-http'

// Vercel caps request bodies at 4.5 MB; the page downsizes images well below this.
const MAX_IMAGE_BYTES = 4 * 1024 * 1024

// POST /api/gate-demo/read - read the number plate in an uploaded image
export async function POST(request: NextRequest) {
  const user = await requireGateOperator(request)
  if (user instanceof Response) return user
  try {
    const form = await request.formData()
    const image = form.get('image')
    // Duck-typed: the form parser's Blob class can differ from the global one.
    if (!isBlob(image)) return errorResponse('An image is required', 400)
    if (image.size > MAX_IMAGE_BYTES) return errorResponse('Image is larger than 4 MB', 413)

    const plates = await readPlate(image)
    return successResponse({ plates })
  } catch (error) {
    if (error instanceof AlprUnavailableError || error instanceof AlprNotConfiguredError) {
      return errorResponse('Plate reader offline', 503)
    }
    return gateErrorResponse(error)
  }
}

function isBlob(value: unknown): value is Blob {
  return typeof value === 'object' && value !== null && 'arrayBuffer' in value && 'size' in value
}
