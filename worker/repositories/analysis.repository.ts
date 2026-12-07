import { z } from 'zod'
import { RepositoryError, writeOne } from './repository-error'
import { insufficientReport } from '../../shared/schemas/report.schema'

export type AnalysisStatus = 'processing' | 'completed' | 'failed' | 'insufficient_evidence'
export type ExtractionMode = 'static_html' | 'rendered_dom'

export interface AnalysisRow {
  id: string
  target_url: string
  final_url: string | null
  status: AnalysisStatus
  extraction_mode: ExtractionMode | null
  content_hash: string | null
  overall_score: number | null
  coverage: number | null
  result_json: string | null
  rubric_version: string
  error_code: string | null
  created_at: string
  completed_at: string | null
}

export interface CreateAnalysisInput {
  targetUrl: string
  rubricVersion: string
}

const percentage = z.number().int().min(0).max(100).nullish()
const extractionDetails = z.object({
  finalUrl: z.string().nullish(),
  extractionMode: z.enum(['static_html', 'rendered_dom']).nullish(),
  contentHash: z.string().nullish(),
  coverage: percentage,
})
const completedAnalysis = extractionDetails.extend({
  completedAt: z.iso.datetime().optional(),
  overallScore: percentage,
  result: z.record(z.string(), z.json()),
})

export type CompleteAnalysisInput = z.input<typeof completedAnalysis>
const insufficient = extractionDetails.extend({ result: insufficientReport.optional() })
export type InsufficientEvidenceInput = z.input<typeof insufficient>

export class AnalysisRepository {
  constructor(private readonly db: D1Database) {}

  async create(input: CreateAnalysisInput): Promise<string> {
    const id = crypto.randomUUID()
    await writeOne(this.db.prepare(
      `INSERT INTO analyses (id, target_url, status, rubric_version, created_at)
       VALUES (?, ?, 'processing', ?, ?)`,
    ).bind(id, input.targetUrl, input.rubricVersion, new Date().toISOString()))
    return id
  }

  getById(id: string): Promise<AnalysisRow | null> {
    return this.db.prepare('SELECT * FROM analyses WHERE id = ?').bind(id).first<AnalysisRow>()
  }

  async complete(id: string, input: CompleteAnalysisInput): Promise<void> {
    const parsed = completedAnalysis.safeParse(input)
    if (!parsed.success) {
      throw new RepositoryError('INVALID_ANALYSIS_RESULT')
    }
    const data = parsed.data

    await writeOne(this.db.prepare(
      `UPDATE analyses
       SET status = 'completed', final_url = ?, extraction_mode = ?, content_hash = ?,
           overall_score = ?, coverage = ?, result_json = ?, completed_at = ?
       WHERE id = ? AND status = 'processing'`,
    ).bind(
      data.finalUrl ?? null, data.extractionMode ?? null, data.contentHash ?? null,
      data.overallScore ?? null, data.coverage ?? null, JSON.stringify(data.result),
      data.completedAt ?? new Date().toISOString(), id,
    ))
  }

  markFailed(id: string, errorCode: string): Promise<void> {
    return writeOne(this.db.prepare(
      `UPDATE analyses SET status = 'failed', error_code = ?, completed_at = ?
       WHERE id = ? AND status = 'processing'`,
    ).bind(errorCode, new Date().toISOString(), id))
  }

  async markInsufficientEvidence(id: string, input: InsufficientEvidenceInput = {}): Promise<void> {
    const parsed = insufficient.safeParse(input)
    if (!parsed.success) {
      throw new RepositoryError('INVALID_ANALYSIS_RESULT')
    }
    const data = parsed.data

    await writeOne(this.db.prepare(
      `UPDATE analyses
       SET status = 'insufficient_evidence', final_url = ?, extraction_mode = ?,
           content_hash = ?, coverage = ?, completed_at = ?, result_json = ?, error_code = ?
       WHERE id = ? AND status = 'processing'`,
    ).bind(
      data.finalUrl ?? null, data.extractionMode ?? null, data.contentHash ?? null,
      data.coverage ?? null, data.result?.completedAt ?? new Date().toISOString(),
      data.result ? JSON.stringify(data.result) : null, data.result?.code ?? null, id,
    ))
  }
}
