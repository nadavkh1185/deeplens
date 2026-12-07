import { z } from 'zod'
import { dimensions } from '../constants/scoring-rubric'
import type { Block } from './extraction.schema'

const markup = /<(?:\/?[a-z][^>]*|!--[\s\S]*?--|!doctype[^>]*)>/i
// Catch explicit quantitative forecasts and guarantees in generated prose. Quoted
// source evidence can legitimately contain percentages or the site's own claims.
const forecast = /\b(?:predict(?:ed)?|expect(?:ed)?|project(?:ed)?)\s+(?:landing page\s+)?conversion rate\s*(?:of|is|will be|:)?\s*\d+(?:\.\d+)?\s*%|\b(?:will|guaranteed? to)\s+(?:increase|improve|boost|raise|double)\s+(?:the\s+)?conversion(?:s| rates?)?\b/i
const prose = z.string().trim().min(1).max(900)
  .refine(s => !markup.test(s) && !forecast.test(s), 'Use plain text and avoid conversion forecasts')
const dimension = z.enum(dimensions)
const evidence = z.array(z.strictObject({
  blockId: z.string().regex(/^B\d{3}$/), quote: z.string().min(1).max(320).refine(s => !!s.trim() && !markup.test(s)),
})).max(4)
const levels = z.enum(['high', 'medium', 'low'])
export const category = z.strictObject({
  dimension, rating: z.number().int().min(0).max(4).nullable(),
  rationale: prose, evidence, limitation: prose.nullable()
})
const index = z.number().int().nonnegative()
const basis = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('interpretation') }),
  z.strictObject({ kind: z.literal('unresolved_label'), formIndex: index, fieldIndex: index }),
  z.strictObject({ kind: z.literal('form_field_count'), formIndex: index, count: index }),
  z.strictObject({ kind: z.enum(['heading_count', 'cta_candidate_count']), count: index }),
])
export const issue = z.strictObject({
  category: dimension, title: prose, severity: levels, location: prose,
  evidenceType: z.enum(['observed', 'not_detected']), evidence, inspectedScope: prose.nullable(), uncertainty: prose.nullable(),
  impact: prose, recommendation: prose, effort: levels, basis
})
export const assessmentContract = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('complete'), summary: z.strictObject({
      description: prose, pageType: prose,
      targetAudience: prose.nullable(), conversionGoal: prose.nullable()
    }),
    categories: z.array(category).length(6), issues: z.array(issue).max(5), fewerIssuesReason: prose.nullable(),
    limitations: z.array(prose).max(12)
  }),
  z.strictObject({ status: z.literal('insufficient_evidence'), reason: prose }),
])
export const assessmentSchema = assessmentContract.refine(value => {
  if (value.status === 'insufficient_evidence') return true
  return new Set(value.categories.map(c => c.dimension)).size === 6 &&
    value.categories.every(c => c.rating === null ? !!c.limitation : c.evidence.length > 0) &&
    value.issues.every(i => i.evidenceType === 'observed' ? i.evidence.length > 0 : !!i.inspectedScope && !!i.uncertainty) &&
    (value.issues.length >= 3 || !!value.fewerIssuesReason)
})
export type Assessment = z.infer<typeof assessmentSchema>

function decodeBasis(input: unknown) {
  if (input === 'interpretation') return {kind:input}
  if (typeof input !== 'string' || input.length > 80) throw new Error('Invalid fact reference')
  const [kind,...args] = input.split(':')
  if (!args.every(s => /^(?:0|[1-9]\d{0,7})$/.test(s))) throw new Error('Invalid index or count')
  const [first,second] = args.map(Number)
  if (kind === 'unresolved_label' && args.length === 2) return {kind,formIndex:first,fieldIndex:second}
  if (kind === 'form_field_count' && args.length === 2) return {kind,formIndex:first,count:second}
  if (['heading_count','cta_candidate_count'].includes(kind) && args.length === 1) return {kind,count:first}
  throw new Error('Unknown fact reference')
}
export function validateAssessment(text: string, supplied: Pick<Block, 'id' | 'text'>[]) {
  const raw = JSON.parse(text)
  if (raw?.status === 'complete' && Array.isArray(raw.issues)) {
    if (raw.issues.length > 5) throw new Error('Too many issues')
    for (const item of raw.issues) item.basis = decodeBasis(item.basis)
  }
  const value = assessmentSchema.parse(raw)
  if (value.status === 'complete') {
    const blocks = new Map(supplied.map(b => [b.id, b.text]))
    for (const item of [...value.categories, ...value.issues]) {
      for (const ref of item.evidence) {
        if (!blocks.get(ref.blockId)?.includes(ref.quote)) throw new Error('Unverified evidence')
      }
    }
  }
  return value
}
