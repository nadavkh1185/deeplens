import { z } from 'zod'
import { readBounded } from '../utils/bounded-body'
import type { LlmMetrics } from '../repositories/llm-log.repository'

export interface GeminiEnv { GEMINI_MODEL?: string; GEMINI_API_KEY?: string }
export function providerConfig(env: GeminiEnv) {
  const key = env.GEMINI_API_KEY?.trim()
  const model = env.GEMINI_MODEL
  if (!key || !model || !/^gemini-[a-z0-9][a-z0-9.-]{0,78}$/.test(model)) return null
  return { key, model }
}
type Config = NonNullable<ReturnType<typeof providerConfig>>
const count = z.number().int().nonnegative().optional()
const responseSchema = z.object({
  candidates: z.array(z.object({
    finishReason: z.string().optional(),
    content: z.object({ parts: z.array(z.object({ text: z.string().optional(), thought: z.boolean().optional() })) }).optional()
  })).optional(),
  usageMetadata: z.object({ promptTokenCount: count, candidatesTokenCount: count, totalTokenCount: count, thoughtsTokenCount: count }).optional(),
})
export type ProviderCode = 'AI_AUTH_FAILED' | 'AI_QUOTA_EXCEEDED' | 'AI_RATE_LIMITED' | 'AI_TIMEOUT' | 'AI_PROVIDER_UNAVAILABLE' | 'AI_INVALID_RESPONSE' | 'AI_NOT_CONFIGURED' | 'AI_REQUEST_REJECTED' | 'AI_SCHEMA_REJECTED'
export interface Invocation {
  code: ProviderCode | null
  retryable: boolean
  retryAfterMs: number
  httpStatus: number | null
  text: string
  finishReason: string | null
  thinkingTokens: number | null
  metrics: LlmMetrics
}
export async function callGemini(config: Config, payload: string, timeoutMs: number, transport = fetch): Promise<Invocation> {
  const controller = new AbortController()
  const { signal } = controller
  const result: Invocation = { code: null, retryable: false, retryAfterMs: 0, httpStatus: null, text: '', finishReason: null, thinkingTokens: null, metrics: {} }
  const start = Date.now()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const expired = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true }))
  try {
    const response = await Promise.race([transport('https://generativelanguage.googleapis.com/v1beta/models/' + config.model + ':generateContent', {
      method: 'POST', redirect: 'manual', signal, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.key }, body: payload,
    }), expired])
    result.httpStatus = response.status
    const bytes = await Promise.race([readBounded(response.body, 196608, signal), expired])
    const raw = new TextDecoder().decode(bytes)
    if (!response.ok) {
      const retry = response.headers.get('retry-after')
      if (retry) result.retryAfterMs = Math.max(0, /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now()) || 0
      if (response.status === 401 || response.status === 403 || /API_KEY_INVALID/.test(raw)) result.code = 'AI_AUTH_FAILED'
      else if (response.status === 429) {
        const temporary = /per.?minute|per.?second|\bRPM\b/i.test(raw) && !/per.?day|daily|limit:\s*0\b/i.test(raw)
        result.code = temporary ? 'AI_RATE_LIMITED' : 'AI_QUOTA_EXCEEDED'
        result.retryable = temporary
      } else if (response.status === 400) result.code = /schema|too many states/i.test(raw) ? 'AI_SCHEMA_REJECTED' : 'AI_REQUEST_REJECTED'
      else if (response.status >= 500) { result.code = 'AI_PROVIDER_UNAVAILABLE'; result.retryable = true }
      else result.code = 'AI_NOT_CONFIGURED'
      return result
    }
    result.code = 'AI_INVALID_RESPONSE'
    const parsed = responseSchema.parse(JSON.parse(raw))
    const usage = parsed.usageMetadata
    result.metrics = { inputTokens: usage?.promptTokenCount, outputTokens: usage?.candidatesTokenCount, totalTokens: usage?.totalTokenCount }
    result.thinkingTokens = usage?.thoughtsTokenCount ?? null
    const candidate = parsed.candidates?.[0]
    const reason = candidate?.finishReason
    result.finishReason = reason && /^[A-Z_]{1,48}$/.test(reason) ? reason : null
    result.text = (candidate?.content?.parts ?? []).filter(p => !p.thought).map(p => p.text ?? '').join('')
    if (result.text.includes(config.key)) result.text = ''
    if (parsed.candidates?.length === 1 && reason === 'STOP' && result.text.trim()) result.code = null
    else result.retryable = reason === 'MAX_TOKENS' || reason === 'STOP'
    return result
  } catch {
    if (signal.aborted) result.code = 'AI_TIMEOUT'
    else if (result.httpStatus === 200) result.code = 'AI_INVALID_RESPONSE'
    else result.code = 'AI_PROVIDER_UNAVAILABLE'
    result.retryable = !signal.aborted && (result.httpStatus === null || result.httpStatus === 200)
    return result
  } finally {
    result.metrics.responseTimeMs = Date.now() - start
    clearTimeout(timer)
    controller.abort()
  }
}
