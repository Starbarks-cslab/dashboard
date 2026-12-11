export class ApiError extends Error {
  constructor(message, status) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export async function request(card, path, { method = 'GET', body } = {}) {
  const response = await fetch(`/api/v1${path}`, {
    method,
    headers: {
      'X-Card-Identifier': card,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  })
  if (!response.ok) {
    const text = await response.text()
    throw new ApiError(`${method} ${path}: HTTP ${response.status}${text ? ` — ${text}` : ''}`, response.status)
  }
  if (response.status === 204) return null
  return response.json()
}

export const devicePath = id => `/devices/${encodeURIComponent(id)}`
export const flavorPath = id => `/flavors/${encodeURIComponent(id)}`
export const modulePath = (deviceId, moduleId) =>
  `${devicePath(deviceId)}/modules/${encodeURIComponent(moduleId)}`
export const moduleThresholdPath = (deviceId, moduleId) =>
  `${modulePath(deviceId, moduleId)}/thresholds`

export async function authenticateAdmin(card) {
  await request(card, '/users')
}
