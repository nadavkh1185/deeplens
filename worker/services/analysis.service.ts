import { extractionRequest } from '../../shared/schemas/extraction.schema'
import { validateAssessment, type Assessment } from '../../shared/schemas/analysis.schema'
import { rubricVersion } from '../../shared/constants/scoring-rubric'
import { AnalysisRepository } from '../repositories/analysis.repository'
import { LlmLogRepository } from '../repositories/llm-log.repository'
import { parseDailyLimit, reserveGeminiInvocation } from '../repositories/gemini-quota.repository'
import { buildPrompt, promptVersion, repairInstructions } from '../prompts/analyzer.v1'
import { extractPage, reservePageExtraction } from './extraction.service'
import { callGemini, providerConfig, type GeminiEnv } from './gemini.service'
import type { FetchOptions } from './safe-fetch.service'
import { validateUrl } from '../utils/url-validator'
import { ExtractionError } from '../utils/extraction-error'
import { checkClaim, finalizeAssessment } from './report.service'
import { insufficientReport, type AnalysisResult } from '../../shared/schemas/report.schema'

export const totalAnalysisMs = 140_000
export const providerAttemptMs = 70_000
export interface AnalysisOptions {
  extraction: FetchOptions
  providerTransport?: typeof fetch
  extract?: typeof extractPage
  totalMs?: number
}
export async function analyze(request: unknown, env: GeminiEnv & {
  DB: D1Database; GEMINI_DAILY_LIMIT?: string; EXTRACTION_DAILY_LIMIT?: string
}, options: AnalysisOptions): Promise<AnalysisResult> {
  const deadline = Date.now() + Math.min(totalAnalysisMs, options.totalMs ?? totalAnalysisMs)
  const remaining = () => deadline - Date.now()
  const input = extractionRequest.safeParse(request)
  const config = providerConfig(env)
  if (!input.success || env.GEMINI_API_KEY && input.data.url.includes(env.GEMINI_API_KEY)) return { status: 'failed' as const, code: 'INVALID_URL' }
  let requested: URL
  try { requested = validateUrl(input.data.url) }
  catch (cause) { return { status: 'failed' as const, code: cause instanceof ExtractionError ? cause.code : 'INVALID_URL' } }
  if (!config) return { status: 'failed', code: 'AI_NOT_CONFIGURED' }
  const dailyLimit = parseDailyLimit(env.GEMINI_DAILY_LIMIT)
  const extractionLimit = parseDailyLimit(env.EXTRACTION_DAILY_LIMIT)
  if (dailyLimit === null || extractionLimit === null) return { status: 'failed', code: 'ANALYSIS_PROTECTION_UNAVAILABLE' }
  // Query parameters can contain tracking IDs or access tokens. Keep them out of D1.
  const storedUrl = (url: string) => {
    const value = new URL(url)
    value.search = ''
    value.hash = ''
    return value.href
  }
  const analyses = new AnalysisRepository(env.DB)
  const logs = new LlmLogRepository(env.DB)
  let analysisId: string | undefined
  async function fail(code: string) {
    if (analysisId) {
      try { await analyses.markFailed(analysisId, code) }
      catch { return { status: 'failed' as const, analysisId, code: 'ANALYSIS_PERSISTENCE_FAILED' } }
    }
    return { status: 'failed' as const, analysisId, code }
  }
  try {
    analysisId = await analyses.create({ targetUrl: storedUrl(requested.href), rubricVersion })
    if (remaining() <= 0) return await fail('AI_TIMEOUT')
    const extractionDenial = await reservePageExtraction(requested, options.extraction, env.DB, extractionLimit)
    if (extractionDenial) return await fail(extractionDenial)
    if (remaining() <= 0) return await fail('FETCH_TIMEOUT')
    const extraction = await (options.extract ?? extractPage)(requested.href, {
      ...options.extraction, deadlineMs: Math.min(15_000, options.extraction.deadlineMs ?? 15_000, remaining()),
    })
    if (extraction.status === 'failed') return await fail(extraction.code)
    const page = extraction.context
    const details = { finalUrl: storedUrl(page.finalUrl), extractionMode: page.extractionMode, contentHash: page.contentHash }
    const metadata = { analysisId, requestedUrl: storedUrl(requested.href), finalUrl: details.finalUrl,
      extractionMode: page.extractionMode, promptVersion, rubricVersion }
    async function insufficient(reason: string, limitations: string[], coverage: number | null = null) {
      const result = insufficientReport.parse({ ...metadata, status: 'insufficient_evidence', code: 'AI_INSUFFICIENT_EVIDENCE',
        completedAt: new Date().toISOString(), reason, limitations, overallScore: null, classification: null, coverage })
      await analyses.markInsufficientEvidence(metadata.analysisId, { ...details, coverage, result })
      return result
    }
    if (extraction.status === 'insufficient_evidence' || !page.quality.sufficient) {
      return await insufficient('The extracted page has insufficient readable evidence.', page.quality.limitations)
    }
    let prompt: ReturnType<typeof buildPrompt>
    try { prompt = buildPrompt(page) }
    catch { return await fail('AI_INVALID_INPUT') }
    if (prompt.payload.includes(config.key)) return await fail('AI_INVALID_INPUT')
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (remaining() <= 0) return await fail('AI_TIMEOUT')
      try {
        if (!await reserveGeminiInvocation(env.DB, dailyLimit)) return await fail('ANALYSIS_DAILY_LIMIT')
      } catch { return await fail('ANALYSIS_PROTECTION_UNAVAILABLE') }
      if (remaining() <= 0) return await fail('AI_TIMEOUT')
      let logId: string
      try {
        logId = await logs.createPending({
          analysisId, attemptNumber: attempt, provider: 'gemini', model: config.model,
          promptVersion, input: prompt.payload
        })
      } catch { return await fail('LLM_LOG_PERSISTENCE_FAILED') }
      const response = remaining() > 0 ? await callGemini(config, prompt.payload, Math.min(providerAttemptMs, remaining()), options.providerTransport) :
        { code: 'AI_TIMEOUT' as const, metrics: { responseTimeMs: 0 }, retryable: false, retryAfterMs: 0, httpStatus: null, text: '', thinkingTokens: null, finishReason: null }
      let repair: keyof typeof repairInstructions | undefined
      let code = response.code
      let retryable = response.retryable
      let assessment: Assessment | undefined
      if (!code) {
        try {
          assessment = validateAssessment(response.text, prompt.blocks)
          if (assessment.status === 'complete') {
            for (const issue of assessment.issues) {
              try { checkClaim(issue, prompt) }
              catch { repair = 'fact'; throw new Error('Invalid structural claim') }
            }
          }
        }
        catch (error) {
          repair ??= error instanceof Error && error.message === 'Unverified evidence' ? 'quotation' : 'contract'
          code = 'AI_INVALID_RESPONSE'
          retryable = true
        }
      }
      const output = JSON.stringify({ httpStatus: response.httpStatus, finishReason: response.finishReason,
        thinkingTokens: response.thinkingTokens, text: response.text, validationFailure: repair ?? null })
      if (remaining() <= 0) { code = 'AI_TIMEOUT'; retryable = false }
      try {
        if (code === 'AI_INVALID_RESPONSE') await logs.markInvalid(logId, output, code, response.metrics)
        else if (code) await logs.markFailed(logId, code, response.metrics, output)
        else await logs.markSuccess(logId, output, response.metrics)
      } catch { return await fail('LLM_LOG_PERSISTENCE_FAILED') }
      if (code) {
        if (!retryable || attempt === 2 || response.retryAfterMs >= remaining()) return await fail(code)
        if (repair) {
          prompt = buildPrompt(page, repair)
          if (prompt.payload.includes(config.key)) return await fail('AI_INVALID_INPUT')
        }
        if (response.retryAfterMs) await new Promise(resolve => setTimeout(resolve, response.retryAfterMs))
        continue
      }
      if (!assessment) return await fail('AI_INVALID_RESPONSE')
      if (assessment.status === 'insufficient_evidence') {
        return await insufficient(assessment.reason, prompt.limitations)
      }
      if (remaining() <= 0) return await fail('AI_TIMEOUT')
      let report
      try {
        report = finalizeAssessment(assessment, prompt, { ...metadata, completedAt: new Date().toISOString(), limitations: prompt.limitations })
      } catch { return await fail('ANALYSIS_PROCESSING_FAILED') }
      if (remaining() <= 0) return await fail('AI_TIMEOUT')
      if (report.status === 'insufficient_evidence') return await insufficient(report.reason, report.limitations, report.coverage)
      await analyses.complete(analysisId, { ...details, overallScore: report.overallScore, coverage: report.coverage,
        completedAt: report.completedAt, result: report })
      return report
    }
    return await fail('AI_PROVIDER_UNAVAILABLE')
  } catch { return await fail('ANALYSIS_PERSISTENCE_FAILED') }
}
