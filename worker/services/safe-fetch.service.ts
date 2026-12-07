import { limits } from '../../shared/constants/extraction-limits'
import { ExtractionError } from '../utils/extraction-error'
import { readBounded } from '../utils/bounded-body'
import { validateUrl } from '../utils/url-validator'
import { verifyDestination } from './destination.service'

export interface FetchOptions {
  transport?: typeof fetch
  verify?: typeof verifyDestination
  mode?: 'allowlist' | 'public_https'
  allowedOrigins?: readonly string[]
  selfHostnames?: readonly string[]
  deadlineMs?: number
}

export function createFetchPolicy(options: FetchOptions) {
  const mode = options.mode ?? 'allowlist'
  const protectedHosts = new Set(options.selfHostnames?.map(host => host.toLowerCase().replace(/\.$/, '')))
  if ((mode !== 'allowlist' && mode !== 'public_https') ||
      (mode === 'public_https' && (!protectedHosts.size || options.verify || options.transport))) {
    throw new ExtractionError('BLOCKED_DESTINATION')
  }
  return {
    mode,
    protectedHosts,
    checkTarget(url: URL) {
      if (protectedHosts.has(url.hostname) ||
          (mode === 'public_https' ? url.protocol !== 'https:' : !options.allowedOrigins?.includes(url.origin))) {
        throw new ExtractionError('BLOCKED_DESTINATION')
      }
    },
  }
}

export async function fetchHtml(input: string, options: FetchOptions = { allowedOrigins: [] }) {
  const { mode, protectedHosts, checkTarget } = createFetchPolicy(options)
  const requested = validateUrl(input)
  const controller = new AbortController()
  const { signal } = controller
  const timer = setTimeout(() => controller.abort(new ExtractionError('FETCH_TIMEOUT')), options.deadlineMs ?? limits.deadlineMs)
  const timeout = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  async function run() {
    const seen = new Set<string>()
    let url = requested
    while (true) {
      signal.throwIfAborted()
      checkTarget(url)
      if (seen.has(url.href)) throw new ExtractionError('UNSAFE_REDIRECT')
      seen.add(url.href)
      if (mode === 'public_https') await verifyDestination(url.hostname, signal, fetch, protectedHosts)
      else await (options.verify ?? verifyDestination)(url.hostname, signal)
      signal.throwIfAborted()
      const response = await (options.transport ?? fetch)(url.href, { method: 'GET', redirect: 'manual', signal,
        headers: { Accept: 'text/html', 'User-Agent': 'DeepLens/0.1', 'Accept-Encoding': 'identity' } })
      const status = response.status
      if ([301,302,303,307,308].includes(status)) {
        void response.body?.cancel()
        if (seen.size > limits.redirects) throw new ExtractionError('REDIRECT_LIMIT_EXCEEDED')
        const location = response.headers.get('location')
        try {
          if (!location || location.length > limits.url) throw new Error()
          const next = validateUrl(new URL(location, url).href)
          if (url.protocol === 'https:' && next.protocol === 'http:') throw new Error()
          url = next
        } catch { throw new ExtractionError('UNSAFE_REDIRECT') }
        continue
      }
      try {
        if (!response.ok) throw new ExtractionError('PAGE_UNAVAILABLE', status)
        const mime = response.headers.get('content-type') ?? ''
        if (!/^text\/html(?:\s*;|$)/i.test(mime) || /charset\s*=/i.test(mime) && !/charset\s*=\s*"?utf-8"?(?:\s*;|\s*$)/i.test(mime))
          throw new ExtractionError('UNSUPPORTED_CONTENT_TYPE', status)
        if (Number(response.headers.get('content-length')) > limits.htmlBytes) throw new ExtractionError('PAGE_TOO_LARGE', status)
        const bytes = await readBounded(response.body, limits.htmlBytes, signal)
        try { new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes) }
        catch { throw new ExtractionError('UNSUPPORTED_CONTENT_TYPE', status) }
        return { requestedUrl: requested.href, finalUrl: url.href, status, bytes }
      } finally {
        if (!response.bodyUsed) void response.body?.cancel()
      }
    }
  }
  try { return await Promise.race([run(), timeout]) }
  catch (error) { throw error instanceof ExtractionError ? error : new ExtractionError('PAGE_UNAVAILABLE') }
  finally { clearTimeout(timer); controller.abort() }
}
