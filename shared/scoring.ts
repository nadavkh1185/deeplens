import { z } from 'zod'
import { classifications, dimensions, rubric } from './constants/scoring-rubric'

const ratings = z.array(z.object({
  dimension: z.enum(dimensions),
  rating: z.number().int().min(0).max(4).nullable(),
})).length(dimensions.length)

export function classify(score: number) {
  if (!Number.isInteger(score) || score < 0 || score > 100) throw new RangeError('Invalid readiness score')
  if (score >= 85) return classifications[3]
  if (score >= 70) return classifications[2]
  if (score >= 50) return classifications[1]
  return classifications[0]
}

export function scoreRatings(input: unknown) {
  const rows = ratings.parse(input)
  const byDimension = new Map(rows.map(row => [row.dimension, row.rating]))
  if (byDimension.size !== dimensions.length) throw new RangeError('Expected six distinct dimensions')
  let coverage = 0
  let sum = 0
  const categories = dimensions.map(dimension => {
    const rating = byDimension.get(dimension)!
    const weight = rubric[dimension].weight
    const weightedContribution = rating === null ? null : weight * rating / 4
    if (weightedContribution !== null) {
      sum += weightedContribution
      coverage += weight
    }
    return { dimension, rating, weight, weightedContribution }
  })
  const limitations: string[] = []
  if (coverage < 75) limitations.push('Assessable dimensions cover less than 75% of the rubric.')
  for (const dimension of ['value_proposition', 'call_to_action'] as const) {
    if (byDimension.get(dimension) === null) limitations.push('A rating is required for ' + dimension + '.')
  }
  const overallScore = limitations.length ? null : Math.round(sum / coverage * 100)
  return { categories, coverage, overallScore, classification: overallScore === null ? null : classify(overallScore), limitations }
}
