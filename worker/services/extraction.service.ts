import { limits } from '../../shared/constants/extraction-limits'
import { pageContextSchema, type Block, type Form } from '../../shared/schemas/extraction.schema'
import { ExtractionError } from '../utils/extraction-error'
import { assess } from './content-quality.service'
import { createFetchPolicy, fetchHtml, type FetchOptions } from './safe-fetch.service'
import { reserveExtractionOperation } from '../repositories/gemini-quota.repository'

const normalize = (s: string) => s.replace(/\s+/gu, ' ').trim()
function decode(s: string) {
  const common: Record<string,string> = { amp:'&', lt:'<', gt:'>', quot:'"', apos:"'", nbsp:' ', copy:'©', ndash:'–', mdash:'—' }
  return s.replace(/&(\w+|#\d+|#x[\da-f]+);/gi, (match, key: string) => {
    if (!key.startsWith('#')) return common[key] ?? match
    const n = key[1] === 'x' ? parseInt(key.slice(2),16) : Number(key.slice(1))
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : match
  })
}
function destination(value: string | null, base: string) {
  if (!value || value.length > limits.url) return null
  try {
    const url = new URL(value, base)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null
    url.search = ''
    url.hash = ''
    return url.href.length <= limits.url ? url.href : null
  } catch { return null }
}
type Candidate = Omit<Block,'id'>
const priority = (b: Candidate) => ['heading','cta_candidate','form_label'].includes(b.type) ? 0 :
  ['paragraph','list_item'].includes(b.type) ? 1 : 2

export async function extractEvidence(page: Response, requestedUrl: string, finalUrl: string) {
  let truncated = false
  let order = 0
  let scripts = 0
  let title: string | null = null
  let description: string | null = null
  let language: string | null = null
  let documentBase: string | null = null
  const candidates: Candidate[] = []
  const forms: Form[] = []
  const labels = new Map<string,string>()
  const associations: { field: Form['fields'][number]; key: string }[] = []
  const clean = (s: string) => {
    const text = normalize(decode(s))
    if (text.length > limits.blockChars) truncated = true
    return text.slice(0, limits.blockChars)
  }
  // Remove entire subtrees before any evidence callbacks can observe their attributes or text.
  const visible = new HTMLRewriter().on('script', { element() { scripts++ } })
    .on('script,style,template,noscript,iframe,svg,textarea,select,option,[hidden],[inert],[aria-hidden="true" i],input[type="hidden" i]', {
      element(el) {
        // Preserve safe structural attributes of visible select/textarea controls only.
        if (['select','textarea'].includes(el.tagName) && !el.hasAttribute('hidden') && !el.hasAttribute('inert') &&
            el.getAttribute('aria-hidden')?.toLowerCase() !== 'true') el.setInnerContent('')
        else el.remove()
      },
    }).transform(page)
  let section: string | null = null
  let form: Form | undefined
  let labelKey: string | undefined
  let context: Omit<Candidate,'text'|'order'> = { type:'other_text', tag:'body', section:null }
  let buffer = ''
  let inTitle = false
  let head = false
  let submit = false
  function flush() {
    const text = clean(buffer)
    buffer = ''
    if (!text) return
    if (inTitle) { title ??= text; return }
    if (head) return
    if (labelKey && labels.size < 2000) labels.set(labelKey,text)
    if (submit && form) {
      if (form.submitLabels.length < limits.fields) form.submitLabels.push(text)
      else truncated = true
    }
    const candidate = { ...context, section, text, order: ++order }
    if (candidates.length < limits.candidates) candidates.push(candidate)
    else {
      truncated = true
      if (priority(candidate) === 0) {
        let i = candidates.length - 1
        while (i >= 0 && priority(candidates[i]) === 0) i--
        if (i >= 0) candidates[i] = candidate
      }
    }
  }
  let elements = 0
  const parser = new HTMLRewriter().on('*', { element(el) {
    if (++elements > limits.elements) throw new ExtractionError('EXTRACTION_FAILED')
    const tag = el.tagName
    const attr = (key: string) => el.getAttribute(key)
    if (tag === 'html') language = clean(attr('lang') ?? '') || null
    if (tag === 'base') documentBase ??= destination(attr('href'), finalUrl)
    if (tag === 'meta' && attr('name')?.toLowerCase() === 'description') description ??= clean(attr('content') ?? '') || null
    if (tag === 'head') { head = true; el.onEndTag(() => { flush(); head = false }); return }
    if (tag === 'body') head = false
    if (tag === 'title') { flush(); inTitle = true; el.onEndTag(() => { flush(); inTitle = false }); return }
    if (tag === 'br') { buffer += ' '; return }
    if (/^(main|section|header|footer|nav|aside|article|form)$/.test(tag)) {
      flush()
      const previous = section
      const previousForm = form
      section = tag
      if (tag === 'form') {
        form = undefined
        if (forms.length < limits.forms) {
          form = { method: clean(attr('method') ?? '') || null, action: destination(attr('action'), documentBase ?? finalUrl),
            fieldCount: 0, fields: [], submitLabels: [] }
          forms.push(form)
        } else truncated = true
      }
      el.onEndTag(() => { flush(); section = previous; form = previousForm })
      return
    }
    const inputType = (attr('type') || (tag === 'input' ? 'text' : tag)).toLowerCase()
    if (tag === 'a' && ['paragraph','heading','list_item','form_label'].includes(context.type)) {
      const start = buffer.length
      const target = destination(attr('href'), documentBase ?? finalUrl)
      const parent = context
      el.onEndTag(() => {
        const links = parent.inlineLinks ??= []
        if (links.length < 32) links.push({ text: clean(buffer.slice(start)), destination: target })
        else truncated = true
      })
      return
    }
    if (form && ['input','select','textarea'].includes(tag) && !['submit','image','button','reset','hidden'].includes(inputType)) {
      form.fieldCount++
      if (form.fields.length < limits.fields) {
        const field = { type: clean(inputType), label: clean(attr('aria-label') ?? '') || null, required: el.hasAttribute('required') }
        form.fields.push(field)
        const key = labelKey || attr('id')
        if (key) associations.push({ field, key })
      } else truncated = true
    }
    let type: Block['type']
    if (/^h[1-6]$/.test(tag)) type = 'heading'
    else if (tag === 'p') type = 'paragraph'
    else if (tag === 'li') type = 'list_item'
    else if (tag === 'a') type = 'link'
    else if (tag === 'button' || tag === 'input' && ['submit','button','image'].includes(inputType)) type = 'cta_candidate'
    else if (tag === 'img') type = 'image_alt'
    else if (tag === 'label') type = 'form_label'
    else if (['div','dt','dd','blockquote','td','th'].includes(tag)) type = 'other_text'
    else return
    flush()
    const previous = context
    const previousKey = labelKey
    const previousSubmit = submit
    context = { type, tag, section }
    const href = tag === 'a' && destination(attr('href'), documentBase ?? finalUrl)
    if (href) context.destination = href
    if (type === 'cta_candidate') context.buttonType = clean((attr('type') || 'submit').toLowerCase())
    if (tag === 'label') labelKey = attr('for') || '@label-' + elements
    submit = type === 'cta_candidate' && context.buttonType === 'submit'
    const fallback = attr('aria-label') || ''
    function close() {
      if (!buffer.trim() && (type === 'link' || type === 'cta_candidate')) buffer = fallback
      flush()
      context = previous
      labelKey = previousKey
      submit = previousSubmit
    }
    if (tag === 'input' || tag === 'img') { buffer = attr('alt') || fallback; close() }
    else el.onEndTag(close)
  } }).onDocument({ text(chunk) {
    if (buffer.length < limits.blockChars * 4) buffer += chunk.text
    else if (chunk.text.trim()) truncated = true
  }, end() { flush() } })
  await parser.transform(visible).body!.pipeTo(new WritableStream())
  for (const { field, key } of associations) field.label ??= labels.get(key) ?? null
  const retained: Candidate[] = []
  let chars = 0
  let previous: Candidate | undefined
  for (const b of candidates.sort((a,b) => priority(a)-priority(b) || a.order-b.order)) {
    if (previous && b.order === previous.order + 1 && b.type === 'paragraph' && previous.type === b.type &&
        previous.section === b.section && previous.text === b.text) continue
    previous = b
    if (retained.length >= limits.blocks || chars >= limits.textChars) { truncated = true; break }
    const text = b.text.slice(0, limits.textChars - chars)
    if (text.length !== b.text.length) truncated = true
    chars += text.length
    retained.push({ ...b, text })
  }
  const blocks = retained.sort((a,b) => a.order-b.order).map((b,i) => ({ ...b, id: 'B' + String(i+1).padStart(3,'0') }))
  const evidence = { title, description, language, blocks, forms }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(evidence)))
  const contentHash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('')
  return pageContextSchema.parse({ ...evidence, requestedUrl, finalUrl, extractionMode: 'static_html',
    extractedAt: new Date().toISOString(), contentHash, ...assess(blocks, forms.length, scripts, truncated, title) })
}

export async function reservePageExtraction(url: URL, options: FetchOptions, db: D1Database, limit: number) {
  try { createFetchPolicy(options).checkTarget(url) }
  catch (error) {
    if (error instanceof ExtractionError) return error.code
    throw error
  }
  try { return await reserveExtractionOperation(db, limit) ? null : 'EXTRACTION_DAILY_LIMIT' }
  catch { return 'ANALYSIS_PROTECTION_UNAVAILABLE' }
}

export async function extractPage(url: string, options: FetchOptions) {
  try {
    const fetched = await fetchHtml(url, options)
    const context = await extractEvidence(new Response(fetched.bytes), fetched.requestedUrl, fetched.finalUrl)
    return { status: context.quality.sufficient ? 'success' as const : 'insufficient_evidence' as const,
      code: context.quality.sufficient ? null : 'INSUFFICIENT_CONTENT', upstreamStatus: fetched.status, context }
  } catch (cause) {
    const error = cause instanceof ExtractionError ? cause : new ExtractionError('EXTRACTION_FAILED')
    return { status: 'failed' as const, code: error.code, message: error.message, httpStatus: error.status,
      upstreamStatus: error.upstreamStatus ?? null }
  }
}
