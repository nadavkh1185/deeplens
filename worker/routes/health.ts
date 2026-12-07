import type { Context } from 'hono'
import { databaseHealthResponse, healthResponse } from '../../shared/health'

const noStore = { 'Cache-Control': 'no-store' }

export function getHealth(context: Context) {
  return context.json(healthResponse, 200, noStore)
}

export async function getDatabaseHealth(context: Context<{ Bindings: Env }>) {
  try {
    const tableCount = await context.env.DB.prepare(
      "SELECT COUNT(*) AS table_count FROM sqlite_schema WHERE type = 'table' AND name IN (?, ?, ?, ?)",
    ).bind('analyses', 'llm_logs', 'gemini_daily_quota', 'extraction_daily_quota').first<number>('table_count')

    if (tableCount === 4) {
      return context.json(databaseHealthResponse, 200, noStore)
    }
  } catch {
    // A missing binding or D1 query failure uses the same public response.
  }

  return context.json({
    success: false,
    error: { code: 'DB_UNAVAILABLE', message: 'Database unavailable' },
  }, 503, noStore)
}
