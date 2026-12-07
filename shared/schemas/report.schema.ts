import { z } from 'zod'
import { classifications } from '../constants/scoring-rubric'
import { assessmentContract, category, issue } from './analysis.schema'
import { blockSchema } from './extraction.schema'
import { scoreRatings } from '../scoring'

const percent = z.number().int().min(0).max(100)
const common = {
  analysisId: z.uuid(), requestedUrl: z.url(), finalUrl: z.url(), extractionMode: z.literal('static_html'),
  promptVersion: z.string(), rubricVersion: z.string(), completedAt: z.iso.datetime(),
  limitations: z.array(z.string()).max(40),
}
const issueId = z.string().regex(/^I00[1-5]$/)
export const reportIssue = issue.extend({
  id: issueId, scope: z.literal('supplied_static_evidence'),
  checkedFact: z.string().nullable(), interpretationRequiresReview: z.literal(true),
})
export const actionGroups = ['Quick Win', 'Strategic Improvement', 'Planned Improvement', 'Lower Priority'] as const
const action = z.strictObject({
  rank: z.number().int().min(1).max(5), issueId, title: issue.shape.title,
  recommendation: issue.shape.recommendation, severity: issue.shape.severity, effort: issue.shape.effort,
  group: z.enum(actionGroups),
})
export const completedReport = z.strictObject({
  ...common, status: z.literal('completed'), overallScore: percent, classification: z.enum(classifications),
  coverage: percent.min(75), summary: assessmentContract.options[0].shape.summary,
  categories: z.array(category.extend({ weight: percent, weightedContribution: z.number().min(0).max(100).nullable() })).length(6),
  issues: z.array(reportIssue).max(5), fewerIssuesReason: z.string().trim().min(1).max(1100).nullable(),
  actions: z.array(action).max(5), evidence: z.array(blockSchema).max(44),
}).refine(report => {
  const blocks = new Map(report.evidence.map(b => [b.id,b.text]))
  const issues = new Map(report.issues.map(i => [i.id,i]))
  if (new Set(report.categories.map(c => c.dimension)).size !== 6) return false
  const expected = scoreRatings(report.categories)
  return expected.overallScore === report.overallScore && expected.coverage === report.coverage &&
    expected.classification === report.classification && report.categories.every(c => {
      const match = expected.categories.find(item => item.dimension === c.dimension)
      return c.weight === match?.weight && c.weightedContribution === match.weightedContribution &&
        (c.rating === null ? !!c.limitation : c.evidence.length > 0)
    }) && (report.issues.length >= 3 || !!report.fewerIssuesReason) &&
    blocks.size === report.evidence.length && issues.size === report.issues.length &&
    report.actions.length === issues.size && new Set(report.actions.map(a => a.issueId)).size === issues.size &&
    report.actions.every((a,i) => a.rank === i+1 && a.title === issues.get(a.issueId)?.title &&
      a.recommendation === issues.get(a.issueId)?.recommendation && a.severity === issues.get(a.issueId)?.severity &&
      a.effort === issues.get(a.issueId)?.effort) &&
    [...report.categories,...report.issues].every(item => item.evidence.every(ref => blocks.get(ref.blockId)?.includes(ref.quote)))
})
export const insufficientReport = z.strictObject({
  ...common, status: z.literal('insufficient_evidence'), code: z.literal('AI_INSUFFICIENT_EVIDENCE'),
  overallScore: z.null(), classification: z.null(), coverage: percent.nullable(), reason: z.string().min(1),
})
export const failedReport = z.strictObject({
  status: z.literal('failed'), analysisId: z.uuid().optional(), code: z.string().regex(/^[A-Z_]+$/),
})
export const reportSchema = z.discriminatedUnion('status', [completedReport, insufficientReport, failedReport])
export type ReportIssue = z.infer<typeof reportIssue>
export type AnalysisResult = z.infer<typeof reportSchema>
