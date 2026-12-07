import { useState, type FormEvent } from "react";
import {
  reportSchema,
  type AnalysisResult,
} from "../shared/schemas/report.schema";
import { dimensions, rubric } from "../shared/constants/scoring-rubric";

type CompletedReport = Extract<AnalysisResult, { status: "completed" }>;

type EvidenceReference = {
  blockId: string;
  quote: string;
};

const dimensionLabels: Record<(typeof dimensions)[number], string> = {
  value_proposition: "Value Proposition",
  call_to_action: "Call to Action",
  copywriting: "Copywriting",
  trust_credibility: "Trust & Credibility",
  conversion_friction: "Conversion Friction",
  content_structure: "Content Structure",
};

const limitationMessages: Record<string, string> = {
  evidence_truncated:
    "Some page content was omitted because the extraction limit was reached.",

  prompt_context_reduced:
    "Some extracted evidence was omitted to fit the AI input budget.",
  static_html_only: "Analysis is limited to static HTML content.",

  limited_readable_content:
    "Not enough readable content was available for a reliable assessment.",
};

function formatLimitation(value: string): string {
  return limitationMessages[value] ?? value;
}

const errorMessages: Record<string, string> = {
  ANALYSIS_DISABLED: "The analysis service is not currently enabled.",
  ANALYSIS_PROTECTION_UNAVAILABLE: "Analysis is temporarily unavailable.",
  ANALYSIS_RATE_LIMITED:
    "Too many analysis requests. Wait a minute and try again.",
  ANALYSIS_DAILY_LIMIT:
    "The daily analysis budget has been reached. Try again after midnight UTC.",
  EXTRACTION_DAILY_LIMIT:
    "The daily page extraction budget has been reached. Try again after midnight UTC.",
  REQUEST_BODY_TIMEOUT:
    "The request took too long to upload. Please try again.",
  INVALID_REQUEST: "Please enter a valid landing page URL.",
  INVALID_URL: "Please enter a valid HTTP or HTTPS URL.",
  BLOCKED_DESTINATION:
    "This destination is not currently permitted by the extraction policy.",
  UNSAFE_REDIRECT: "The page redirects to an unsupported destination.",
  REDIRECT_LIMIT_EXCEEDED: "The page contains too many redirects.",
  DNS_RESOLUTION_FAILED: "The website address could not be resolved.",
  PAGE_UNAVAILABLE: "The website could not be accessed.",
  PAGE_TOO_LARGE: "The page exceeds the supported extraction size.",
  UNSUPPORTED_CONTENT_TYPE:
    "This page does not provide supported HTML content.",
  FETCH_TIMEOUT: "The website took too long to respond.",
  EXTRACTION_FAILED: "The page content could not be extracted.",
  INSUFFICIENT_CONTENT: "The page does not contain enough readable content.",
  AI_NOT_CONFIGURED: "The AI analysis service is not configured.",
  AI_AUTH_FAILED: "The AI service is currently unavailable.",
  AI_QUOTA_EXCEEDED: "The AI service has reached its usage quota.",
  AI_RATE_LIMITED: "Too many requests. Please try again later.",
  AI_TIMEOUT: "The AI analysis took too long to complete.",
  AI_PROVIDER_UNAVAILABLE: "The AI provider is temporarily unavailable.",
  AI_INVALID_RESPONSE: "The AI response could not be validated.",
  ANALYSIS_PERSISTENCE_FAILED: "The analysis could not be saved.",
  ANALYSIS_PROCESSING_FAILED: "The analysis could not be finalized.",
  LLM_LOG_PERSISTENCE_FAILED: "The analysis could not be recorded safely.",
};

function Brand() {
  return (
    <a className="brand" href="#top" aria-label="DeepLens home">
      <span className="brand-icon" aria-hidden="true">
        <svg
          viewBox="0 0 32 32"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M11 4H4v7M21 4h7v7M4 21v7h7M28 21v7h-7" />
          <circle cx="15" cy="15" r="6" />
          <path d="m19.5 19.5 4 4" />
        </svg>
      </span>

      <span>
        <strong className="brand-name">DeepLens</strong>
        <span className="brand-description">Landing Page Intelligence</span>
      </span>
    </a>
  );
}

function Evidence({ references }: { references: EvidenceReference[] }) {
  if (references.length === 0) return null;

  return (
    <div className="evidence-list">
      {references.map((reference, index) => (
        <div className="evidence-item" key={`${reference.blockId}-${index}`}>
          <span className="evidence-id">{reference.blockId}</span>
          <blockquote>{reference.quote}</blockquote>
        </div>
      ))}
    </div>
  );
}

function ScoreRing({
  score,
  classification,
}: {
  score: number;
  classification: string;
}) {
  const circumference = 2 * Math.PI * 62;

  const color = score >= 70 ? "#0d9488" : score >= 50 ? "#d97706" : "#b45309";

  return (
    <div
      className="score-ring"
      role="img"
      aria-label={`${score} out of 100. ${classification}`}
    >
      <svg viewBox="0 0 160 160" aria-hidden="true">
        <circle
          cx="80"
          cy="80"
          r="62"
          fill="none"
          stroke="#e4eaed"
          strokeWidth="11"
        />

        <circle
          cx="80"
          cy="80"
          r="62"
          fill="none"
          stroke={color}
          strokeWidth="11"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - score / 100)}
          transform="rotate(-90 80 80)"
        />
      </svg>

      <div className="score-value" aria-hidden="true">
        <strong>{score}</strong>
        <span>OUT OF 100</span>
      </div>
    </div>
  );
}

function SectionHeading({
  number,
  title,
  description,
}: {
  number: string;
  title: string;
  description?: string;
}) {
  return (
    <div className="section-heading">
      <span className="section-number">{number}</span>
      <div>
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
    </div>
  );
}

function AnalysisReport({ report }: { report: CompletedReport }) {
  return (
    <section
      className="report-container"
      aria-label="Landing page analysis report"
    >
      <div className="report-header">
        <div>
          <p className="eyebrow">ANALYSIS REPORT</p>
          <h2>Landing page assessment</h2>
          <p className="report-url">{report.finalUrl}</p>
        </div>

        <span className="report-status">Analysis completed</span>
      </div>

      <section className="report-panel">
        <SectionHeading number="01" title="Conversion readiness" />

        <div className="overview-grid">
          <div className="overview-score">
            <ScoreRing
              score={report.overallScore}
              classification={report.classification}
            />

            <strong>{report.classification}</strong>

            <p>Heuristic score based on available page evidence.</p>
          </div>

          <div className="overview-content">
            <h3>Page summary</h3>
            <p>{report.summary.description}</p>

            <dl className="metadata-grid">
              <div>
                <dt>Page type</dt>
                <dd>{report.summary.pageType}</dd>
              </div>

              <div>
                <dt>Target audience</dt>
                <dd>{report.summary.targetAudience ?? "Not established"}</dd>
              </div>

              <div>
                <dt>Conversion goal</dt>
                <dd>{report.summary.conversionGoal ?? "Not established"}</dd>
              </div>

              <div>
                <dt>Rubric coverage</dt>
                <dd>{report.coverage}%</dd>
              </div>
            </dl>
          </div>
        </div>
      </section>

      <section className="report-panel">
        <SectionHeading
          number="02"
          title="Category breakdown"
          description="Six weighted dimensions of conversion readiness."
        />

        <div className="category-grid">
          {report.categories.map((category) => {
            const value =
              category.rating === null ? null : category.rating * 25;

            return (
              <article className="category-item" key={category.dimension}>
                <div className="category-header">
                  <h3>{dimensionLabels[category.dimension]}</h3>

                  <strong>{value === null ? "N/A" : `${value}/100`}</strong>
                </div>

                <div
                  className="rating-track"
                  aria-label={
                    value === null ? "Not assessable" : `${value} out of 100`
                  }
                >
                  <div
                    className="rating-fill"
                    style={{ width: `${value ?? 0}%` }}
                  />
                </div>

                <span className="muted-text">
                  Weight: {category.weight}%{" · "}
                  Contribution:{" "}
                  {category.weightedContribution === null
                    ? "N/A"
                    : category.weightedContribution.toFixed(2)}
                </span>

                <p>{category.rationale}</p>

                {category.limitation && (
                  <p className="limitation-note">{category.limitation}</p>
                )}

                {category.evidence.length > 0 && (
                  <details className="evidence-details">
                    <summary>Supporting evidence</summary>
                    <Evidence references={category.evidence} />
                  </details>
                )}
              </article>
            );
          })}
        </div>
      </section>

      <section className="report-panel">
        <SectionHeading
          number="03"
          title="Conversion issues"
          description={`${report.issues.length} evidence-supported findings`}
        />

        {report.issues.map((issue) => (
          <article className="issue-item" key={issue.id}>
            <div className="issue-heading">
              <span className="issue-number">{issue.id}</span>

              <div>
                <p className="issue-category">
                  {dimensionLabels[issue.category]}
                </p>
                <h3>{issue.title}</h3>
              </div>

              <span className={`severity severity-${issue.severity}`}>
                {issue.severity} priority
              </span>
            </div>

            <div className="issue-body">
              <p className="issue-location">
                <strong>Location:</strong> {issue.location}
              </p>

              <Evidence references={issue.evidence} />

              {issue.checkedFact && (
                <p className="checked-fact">
                  <strong>Verified structural fact:</strong> {issue.checkedFact}
                </p>
              )}

              {issue.inspectedScope && (
                <p className="muted-text">
                  Inspected scope: {issue.inspectedScope}
                </p>
              )}

              <h4>Why it matters</h4>
              <p>{issue.impact}</p>

              <div className="recommendation">
                <h4>Recommended improvement</h4>
                <p>{issue.recommendation}</p>
              </div>

              {issue.uncertainty && (
                <p className="limitation-note">{issue.uncertainty}</p>
              )}
            </div>
          </article>
        ))}

        {report.fewerIssuesReason && (
          <p className="limitation-note">{report.fewerIssuesReason}</p>
        )}
      </section>

      <section className="report-panel">
        <SectionHeading
          number="04"
          title="Prioritized action plan"
          description="Ranked by issue severity, then estimated implementation effort."
        />

        {report.actions.length === 0 && (
          <p>No additional actions were identified.</p>
        )}

        <div className="action-list">
          {report.actions.map((action) => (
            <article className="action-item" key={action.issueId}>
              <span className="action-rank">
                {String(action.rank).padStart(2, "0")}
              </span>

              <div>
                <span className="action-group">{action.group}</span>

                <h3>{action.title}</h3>
                <p>{action.recommendation}</p>

                <span className="muted-text">
                  {action.severity} severity
                  {" · "}
                  {action.effort} estimated effort
                </span>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="report-panel">
        <SectionHeading number="05" title="Analysis limitations" />

        <ul className="limitations-list">
          {report.limitations.map((limitation, index) => (
            <li key={index}>{formatLimitation(limitation)}</li>
          ))}
          <li>AI interpretations and recommendations require human review.</li>
          <li>
            The readiness score is not a prediction of actual conversion rates.
          </li>
        </ul>

        <div className="report-footer">
          <span>Extraction: Static HTML</span>
          <span>Rubric: {report.rubricVersion}</span>
          <span>Prompt: {report.promptVersion}</span>
        </div>
      </section>
    </section>
  );
}

function HowItWorks() {
  const steps = [
    {
      number: "01",
      title: "Extract real content",
      description:
        "Read headings, calls to action, copy, and available form structure from the page.",
    },
    {
      number: "02",
      title: "Analyze with AI",
      description:
        "Assess six conversion dimensions with structured, evidence-grounded reasoning.",
    },
    {
      number: "03",
      title: "Prioritize improvements",
      description:
        "Discover specific barriers and actionable recommendations ranked by priority.",
    },
  ];

  return (
    <section className="how-it-works">
      <div className="center-heading">
        <p className="eyebrow">HOW IT WORKS</p>
        <h2>From page content to clear priorities.</h2>
      </div>

      <div className="steps-grid">
        {steps.map((step) => (
          <article className="step" key={step.number}>
            <span className="step-number">{step.number}</span>
            <h3>{step.title}</h3>
            <p>{step.description}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

function Methodology() {
  return (
    <section className="methodology" id="methodology">
      <div>
        <p className="eyebrow">OUR METHODOLOGY</p>
        <h2>Built on evidence, not guesswork.</h2>

        <p>
          DeepLens evaluates six weighted conversion dimensions using a
          structured rating rubric. The overall score is calculated by the
          application, not generated directly by the AI.
        </p>

        <p>
          A numeric score requires at least 75% assessment coverage, including
          Value Proposition and Call to Action.
        </p>

        <p className="muted-text">
          Static HTML analysis cannot reliably assess rendered visual design or
          interactive behavior. The score is a heuristic, not a measured
          conversion rate.
        </p>
      </div>

      <div className="methodology-weights">
        {dimensions.map((dimension) => (
          <div className="weight-row" key={dimension}>
            <span>{dimensionLabels[dimension]}</span>
            <strong>{rubric[dimension].weight}%</strong>
          </div>
        ))}

        <div className="weight-total">
          <strong>Total weight</strong>
          <strong>100%</strong>
        </div>
      </div>
    </section>
  );
}

export default function App() {
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleAnalyze(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (loading) return;

    setError(null);
    setResult(null);

    const input = url.trim();
    let normalizedUrl: string;

    try {
      const parsed = new URL(input);

      if (
        !["http:", "https:"].includes(parsed.protocol) ||
        parsed.username ||
        parsed.password ||
        parsed.href.length > 2048
      ) {
        throw new Error("Invalid URL");
      }

      normalizedUrl = parsed.href;
    } catch {
      setError("Enter a valid HTTP or HTTPS landing page URL.");
      return;
    }

    setLoading(true);

    try {
      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ url: normalizedUrl }),
        signal: AbortSignal.timeout(150_000),
      });

      if (response.status === 404) {
        setError(
          "The analysis endpoint is not enabled yet. " +
            "API integration is still being configured.",
        );
        return;
      }

      const payload: unknown = await response.json();
      const parsed = reportSchema.safeParse(payload);

      if (!parsed.success) {
        setError(
          "The server returned an unexpected response. " +
            "Please try again later.",
        );
        return;
      }

      if (!response.ok && parsed.data.status === "completed") {
        setError("The server returned an inconsistent response.");
        return;
      }

      setResult(parsed.data);

      if (parsed.data.status === "failed") {
        setError(
          errorMessages[parsed.data.code] ??
            "The analysis could not be completed.",
        );
      }
    } catch (cause) {
      const name = cause instanceof Error ? cause.name : "";

      setError(
        name === "TimeoutError"
          ? "The request took too long. Please try again."
          : "Unable to complete the request. Please try again.",
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="app-shell" id="top">
      <header className="site-header">
        <div className="header-inner">
          <Brand />

          <nav aria-label="Main navigation">
            <a href="#methodology">Methodology</a>
          </nav>
        </div>
      </header>

      <main className="main-content">
        <section className="hero">
          <p className="eyebrow">AI-POWERED LANDING PAGE ANALYSIS</p>

          <h1>
            See Deeper
            <br />
            <span>Convert Better</span>
          </h1>

          <p className="hero-description">
            Uncover conversion barriers and discover actionable improvements
            backed by real landing page evidence.
          </p>

          <form className="analyze-form" onSubmit={handleAnalyze}>
            <label htmlFor="landing-url" className="sr-only">
              Landing page URL
            </label>

            <div className="input-wrapper">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="9" />
                <ellipse cx="12" cy="12" rx="4" ry="9" />
                <path d="M3 12h18" />
              </svg>

              <input
                id="landing-url"
                type="url"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://your-landing-page.com"
                autoComplete="url"
                maxLength={2048}
                disabled={loading}
                required
              />
            </div>

            <button
              className="analyze-button"
              disabled={loading || !url.trim()}
              type="submit"
            >
              {loading ? "Analyzing..." : "Analyze page"}

              {!loading && <span aria-hidden="true">→</span>}
            </button>
          </form>

          <p className="hero-note">
            Public landing pages · Structured CRO assessment
          </p>
        </section>

        {loading && (
          <section
            className="feedback-panel loading-panel"
            role="status"
            aria-live="polite"
          >
            <div className="spinner" aria-hidden="true" />
            <div>
              <h2>Analyzing your landing page</h2>
              <p>
                Reading available evidence and generating a structured
                conversion assessment.
              </p>
            </div>
          </section>
        )}

        {error && (
          <section className="feedback-panel error-panel" role="alert">
            <h2>Analysis unavailable</h2>
            <p>{error}</p>
          </section>
        )}

        {result?.status === "insufficient_evidence" && (
          <section className="feedback-panel insufficient-panel" role="status">
            <h2>Insufficient page evidence</h2>
            <p>{result.reason}</p>

            {result.coverage !== null && (
              <p>Assessment coverage: {result.coverage}%</p>
            )}

            <ul className="limitations-list">
              {result.limitations.map((limitation, index) => (
                <li key={index}>{formatLimitation(limitation)}</li>
              ))}
            </ul>
          </section>
        )}

        {result?.status === "completed" && <AnalysisReport report={result} />}

        {!loading && result?.status !== "completed" && <HowItWorks />}

        <Methodology />
      </main>

      <footer className="site-footer">
        <div className="footer-inner">
          <strong>DeepLens</strong>
          <span>Evidence-based conversion intelligence.</span>
          <span>AI Landing Page Analyzer</span>
        </div>
      </footer>
    </div>
  );
}
