import { writeOne } from './repository-error'

export type LlmLogStatus = 'pending' | 'success' | 'failed' | 'invalid'

export interface LlmLogRow {
  id: string
  analysis_id: string
  attempt_number: number
  provider: string
  model: string
  prompt_version: string
  input: string
  output: string | null
  input_tokens: number | null
  output_tokens: number | null
  total_tokens: number | null
  response_time_ms: number | null
  status: LlmLogStatus
  error_code: string | null
  created_at: string
}

export interface CreateLlmLogInput {
  analysisId: string
  attemptNumber: number
  provider: string
  model: string
  promptVersion: string
  input: string
}

export interface LlmMetrics {
  inputTokens?: number | null
  outputTokens?: number | null
  totalTokens?: number | null
  responseTimeMs?: number | null
}

type LlmLogOutcome =
  | { status: 'success'; output: string }
  | { status: 'failed'; errorCode: string; output?: string }
  | { status: 'invalid'; output: string; errorCode: string }

export class LlmLogRepository {
  constructor(private readonly db: D1Database) {}

  async createPending(input: CreateLlmLogInput): Promise<string> {
    const id = crypto.randomUUID()
    await writeOne(this.db.prepare(
      `INSERT INTO llm_logs (id, analysis_id, attempt_number, provider, model, prompt_version, input, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    ).bind(
      id, input.analysisId, input.attemptNumber, input.provider, input.model, input.promptVersion,
      input.input, new Date().toISOString(),
    ))
    return id
  }

  markSuccess(id: string, output: string, metrics?: LlmMetrics): Promise<void> {
    return this.finalize(id, { status: 'success', output }, metrics)
  }

  markFailed(id: string, errorCode: string, metrics?: LlmMetrics, output?: string): Promise<void> {
    return this.finalize(id, { status: 'failed', errorCode, output }, metrics)
  }

  markInvalid(id: string, output: string, errorCode: string, metrics?: LlmMetrics): Promise<void> {
    return this.finalize(id, { status: 'invalid', output, errorCode }, metrics)
  }

  async listByAnalysisId(analysisId: string): Promise<LlmLogRow[]> {
    const result = await this.db.prepare(
      'SELECT * FROM llm_logs WHERE analysis_id = ? ORDER BY attempt_number',
    ).bind(analysisId).all<LlmLogRow>()
    return result.results
  }

  private finalize(id: string, outcome: LlmLogOutcome, metrics: LlmMetrics = {}): Promise<void> {
    return writeOne(this.db.prepare(
      `UPDATE llm_logs SET status = ?, output = ?, error_code = ?, input_tokens = ?,
                           output_tokens = ?, total_tokens = ?, response_time_ms = ?
       WHERE id = ? AND status = 'pending'`,
    ).bind(
      outcome.status, 'output' in outcome ? outcome.output ?? null : null,
      'errorCode' in outcome ? outcome.errorCode : null, metrics.inputTokens ?? null,
      metrics.outputTokens ?? null, metrics.totalTokens ?? null, metrics.responseTimeMs ?? null, id,
    ))
  }
}
