import type { GenerateRequest } from './request'

export const REQUEST_FILENAME = 'osm2ottd-request.json'

/**
 * Stand-in for the conversion pipeline, which doesn't exist yet: logs the request and
 * downloads it as JSON so it can be inspected.
 */
export function generateStub(request: GenerateRequest): void {
  console.info('osm2ottd: generate request', request)
  const blob = new Blob([JSON.stringify(request, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = REQUEST_FILENAME
  link.click()
  URL.revokeObjectURL(url)
}
