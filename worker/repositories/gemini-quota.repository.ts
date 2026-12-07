export function parseDailyLimit(value: string | undefined): number | null {
  if (!value || !/^[1-9][0-9]*$/.test(value)) return null
  const limit = Number(value)
  return Number.isSafeInteger(limit) ? limit : null
}

export function reserveGeminiInvocation(db: D1Database, limit: number): Promise<boolean> {
  return reserveDailyUnit(db, 'gemini_daily_quota', limit)
}

export function reserveExtractionOperation(db: D1Database, limit: number): Promise<boolean> {
  return reserveDailyUnit(db, 'extraction_daily_quota', limit)
}

async function reserveDailyUnit(db: D1Database, table: 'gemini_daily_quota' | 'extraction_daily_quota', limit: number): Promise<boolean> {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Invalid daily limit')
  // SQLite makes the threshold check and increment in the same primary write.
  const result = await db.prepare(`
    INSERT INTO ${table} (utc_day, reserved)
    VALUES (date('now'), 1)
    ON CONFLICT (utc_day) DO UPDATE SET reserved = reserved + 1
    WHERE reserved < ?
  `).bind(limit).run()
  if (!result.success || (result.meta.changes !== 0 && result.meta.changes !== 1)) {
    throw new Error('Unconfirmed daily quota reservation')
  }
  return result.meta.changes === 1
}
