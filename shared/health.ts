export const healthPath = '/api/health'
export const databaseHealthPath = '/api/health/db'

export const healthResponse = {
  success: true,
  data: { service: 'deeplens-api', status: 'ok' },
} as const

export const databaseHealthResponse = {
  success: true,
  data: { service: 'deeplens-db', status: 'ok' },
} as const
