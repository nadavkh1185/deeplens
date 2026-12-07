const messages = {
  INVALID_ANALYSIS_RESULT: 'Analysis result data is invalid',
  WRITE_FAILED: 'Database write failed',
  UNEXPECTED_WRITE_COUNT: 'Database write did not affect exactly one record',
} as const

export class RepositoryError extends Error {
  constructor(readonly code: keyof typeof messages, options?: ErrorOptions) {
    super(messages[code], options)
    this.name = 'RepositoryError'
  }
}

export async function writeOne(statement: D1PreparedStatement): Promise<void> {
  let result: D1Result
  try {
    result = await statement.run()
  } catch (cause) {
    throw new RepositoryError('WRITE_FAILED', { cause })
  }

  if (!result.success) {
    throw new RepositoryError('WRITE_FAILED')
  }
  if (result.meta.changes !== 1) {
    throw new RepositoryError('UNEXPECTED_WRITE_COUNT')
  }
}
