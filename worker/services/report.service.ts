import type { Assessment } from "../../shared/schemas/analysis.schema";
import {
  completedReport,
  type ReportIssue,
} from "../../shared/schemas/report.schema";
import type { Block, Form } from "../../shared/schemas/extraction.schema";
import { scoreRatings } from "../../shared/scoring";

type Complete = Extract<Assessment, { status: "complete" }>;
type Issue = Complete["issues"][number];
type Evidence = { blocks: Block[]; forms: Form[] };

export function checkClaim(issue: Issue, supplied: Evidence): string | null {
  const basis = issue.basis;
  // Only match explicit assertions. Mentioning a design topic in a proposed test
  // or quoting the website is not an observation about its rendered behavior.
  const assertion = issue.title + ". " + issue.impact;
  if (
    /^(?:lack|absence) of (?:verifiable )?(?:trust|credibility) (?:signals|elements|indicators|evidence)/i.test(
      issue.title,
    ) &&
    issue.evidenceType !== "not_detected"
  )
    throw new Error("Missing credibility evidence needs an inspected scope");
  if (
    /\b(?:across|throughout|anywhere on|on) the (?:entire|whole) (?:site|website)\b/i.test(
      assertion,
    ) &&
    issue.evidenceType === "not_detected"
  )
    throw new Error("Absence exceeds supplied scope");
  if (
    /\b(?:contrast is (?:poor|low)|(?:button|CTA) is below the fold|page loads in \d|users abandon at \d|revenue will (?:rise|increase))\b/i.test(
      assertion,
    )
  ) {
    throw new Error("Observation requires unavailable measurement");
  }
  const fieldCount =
    /\b(?:form has|form contains) (\d+) (?:input )?fields?\b/i.exec(assertion);
  if (
    fieldCount &&
    (basis.kind !== "form_field_count" || Number(fieldCount[1]) !== basis.count)
  ) {
    throw new Error("Field count needs matching structural evidence");
  }
  if (
    /\b(?:unlabeled|unlabelled) (?:form )?(?:field|input|textarea)\b/i.test(
      issue.title,
    ) &&
    basis.kind !== "unresolved_label"
  ) {
    throw new Error("Label observation needs a field reference");
  }
  if (
    /^(?:no|missing) (?:CTA|call to action|heading)s?[.!]?$/i.test(issue.title)
  ) {
    const kind = /heading/i.test(issue.title)
      ? "heading_count"
      : "cta_candidate_count";
    if (
      basis.kind !== kind ||
      basis.count !== 0 ||
      issue.evidenceType !== "not_detected"
    )
      throw new Error("Unscoped absence");
  }
  if (basis.kind === "interpretation") return null;
  if (basis.kind === "unresolved_label") {
    const field = supplied.forms[basis.formIndex]?.fields[basis.fieldIndex];
    if (!field || field.label !== null || issue.evidenceType !== "not_detected")
      throw new Error("Unsupported label claim");
    return `Form ${basis.formIndex + 1}, field ${basis.fieldIndex + 1} (${field.type}) has no resolved label in the supplied metadata.`;
  }
  const actual =
    basis.kind === "form_field_count"
      ? supplied.forms[basis.formIndex]?.fieldCount
      : supplied.blocks.filter(
          (b) =>
            b.type ===
            (basis.kind === "heading_count" ? "heading" : "cta_candidate"),
        ).length;
  if (
    basis.count !== actual ||
    (issue.evidenceType === "not_detected" && actual !== 0)
  )
    throw new Error("Contradictory count");
  return basis.kind === "form_field_count"
    ? `Form ${basis.formIndex + 1} has ${actual} counted fields in the supplied metadata.`
    : `Supplied ${basis.kind === "heading_count" ? "heading" : "CTA candidate"} blocks: ${actual}.`;
}

const normalize = (s: string) =>
  s.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");
export function distinctIssues(input: Complete["issues"], supplied: Evidence) {
  const seen = new Set<string>();
  const output: ReportIssue[] = [];
  for (const item of input) {
    const checkedFact = checkClaim(item, supplied);
    const refs = item.evidence
      .map((e) => JSON.stringify([e.blockId, e.quote]))
      .sort();
    const identity = JSON.stringify([
      item.category,
      normalize(item.title),
      normalize(item.location),
      normalize(item.recommendation),
      normalize(item.impact),
      item.evidenceType,
      normalize(item.inspectedScope ?? ""),
      normalize(item.uncertainty ?? ""),
      item.severity,
      item.effort,
      item.basis,
      refs,
    ]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    output.push({
      ...item,
      id: "I" + String(output.length + 1).padStart(3, "0"),
      scope: "supplied_static_evidence",
      checkedFact,
      interpretationRequiresReview: true,
    });
  }
  return output;
}

const severityOrder = { high: 0, medium: 1, low: 2 };
const effortOrder = { low: 0, medium: 1, high: 2 };
export function actionPlan(issues: ReportIssue[]) {
  return [...issues]
    .sort(
      (a, b) =>
        severityOrder[a.severity] - severityOrder[b.severity] ||
        effortOrder[a.effort] - effortOrder[b.effort],
    )
    .map((issue, index) => ({
      rank: index + 1,
      issueId: issue.id,
      title: issue.title,
      recommendation: issue.recommendation,
      severity: issue.severity,
      effort: issue.effort,
      group:
        issue.severity === "low"
          ? "Lower Priority"
          : issue.effort === "low"
            ? "Quick Win"
            : issue.severity === "high"
              ? "Strategic Improvement"
              : "Planned Improvement",
    }));
}

export function finalizeAssessment(
  assessment: Complete,
  supplied: Evidence,
  meta: {
    analysisId: string;
    requestedUrl: string;
    finalUrl: string;
    extractionMode: "static_html";
    promptVersion: string;
    rubricVersion: string;
    completedAt: string;
    limitations: string[];
  },
) {
  if (!assessment.summary.conversionGoal?.trim()) {
    const reason =
      "A meaningful conversion objective could not be established from the supplied page evidence.";

    const applicabilityCategories = assessment.categories.map((category) =>
      category.dimension === "call_to_action" ||
      category.dimension === "conversion_friction"
        ? { ...category, rating: null }
        : category,
    );

    const applicability = scoreRatings(applicabilityCategories);

    return {
      ...meta,
      status: "insufficient_evidence" as const,
      code: "AI_INSUFFICIENT_EVIDENCE" as const,
      overallScore: null,
      classification: null,
      coverage: applicability.coverage,
      limitations: [
        ...new Set([...meta.limitations, ...assessment.limitations, reason]),
      ],
      reason,
    };
  }

  const scored = scoreRatings(assessment.categories);
  const limitations = [
    ...new Set([
      ...meta.limitations,
      ...assessment.limitations,
      ...scored.limitations,
      ...assessment.categories.flatMap((c) =>
        c.limitation ? [c.limitation] : [],
      ),
    ]),
  ];
  if (scored.overallScore === null)
    return {
      ...meta,
      status: "insufficient_evidence" as const,
      code: "AI_INSUFFICIENT_EVIDENCE" as const,
      overallScore: null,
      classification: null,
      coverage: scored.coverage,
      limitations,
      reason: scored.limitations.join(" "),
    };
  const issues = distinctIssues(assessment.issues, supplied);
  const categories = scored.categories.map((weighted) => ({
    ...assessment.categories.find((c) => c.dimension === weighted.dimension)!,
    ...weighted,
  }));
  const ids = new Set(
    [...categories, ...issues].flatMap((item) =>
      item.evidence.map((e) => e.blockId),
    ),
  );
  const fewerIssuesReason =
    issues.length < 3 && issues.length < assessment.issues.length
      ? [
          assessment.fewerIssuesReason,
          `After removing duplicate findings, ${issues.length} distinct findings remain.`,
        ]
          .filter(Boolean)
          .join(" ")
      : assessment.fewerIssuesReason;
  return completedReport.parse({
    ...meta,
    status: "completed",
    summary: assessment.summary,
    categories,
    overallScore: scored.overallScore,
    classification: scored.classification,
    coverage: scored.coverage,
    limitations,
    issues,
    fewerIssuesReason,
    actions: actionPlan(issues),
    evidence: supplied.blocks.filter((b) => ids.has(b.id)),
  });
}
