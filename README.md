# DeepLens

DeepLens analyzes landing pages for the KPI Media Associate AI Engineer assessment. It extracts evidence from public HTML, uses Gemini to assess conversion readiness against a six-dimension rubric, and presents a deterministic score, cited findings, and a prioritized action plan.

[Live application](https://deeplens.deeplens-ai.workers.dev) · [GitHub repository](https://github.com/nadavkh1185/deeplens) · [Full Gemini prompts](docs/analysis.md#full-system-instruction) · [Production LLM log sample](docs/llm-log-sample.md)

## How it works

1. The React frontend submits a URL to the same-origin Hono endpoint `POST /api/analyze`. The Worker validates the request and destination, applies the client rate limit, and reserves one extraction operation in D1.
2. Cloudflare Workers fetches bounded HTML and turns it into numbered evidence blocks with links, headings, and safe form metadata. Pages with too little readable evidence stop before inference.
3. Gemini 3.5 Flash Lite receives trusted system instructions separately from a JSON user message constructed from that page's retained evidence. Each provider attempt reserves a separate daily invocation unit and gets its own D1 log row.
4. The Worker validates the response with Zod, checks block IDs and exact quotations, and verifies supported form and count claims. One bounded retry can address a transient failure or invalid output. A 200 from Gemini can still yield an invalid assessment.
5. TypeScript calculates the score and orders the actions. D1 stores the result, and the UI shows the score, rubric breakdown, findings, evidence, limitations, and action plan. Insufficient evidence produces a reason and a null score.

The [prompt documentation](docs/analysis.md#full-system-instruction) contains the complete v1.6 system instruction, serialized rubric, exact retry additions, and a full representative user message. The user message varies with the extracted page. The [extraction guide](docs/extraction.md) documents destination checks and resource limits.

**Stack.** TypeScript, React, Vite, Tailwind CSS, Hono, Cloudflare Workers and D1, Gemini 3.5 Flash Lite, Zod, and Vitest.

## Scoring methodology

| Dimension             | Weight |
| --------------------- | -----: |
| Value Proposition     |    20% |
| Call to Action        |    25% |
| Copywriting           |    15% |
| Trust and Credibility |    15% |
| Conversion Friction   |    15% |
| Content Structure     |    10% |

Rubric v1.0 gives each dimension a rating from 0 to 4 or `null` when the dimension is unassessable. A zero still counts toward coverage. The score sums `weight × rating / 4` across rated dimensions, divides by the sum of their weights, multiplies by 100, and rounds once. A report needs at least **75% coverage** and assessable ratings for both **Value Proposition** and **Call to Action**. If the conversion objective is missing, the Worker treats Call to Action and Conversion Friction as unassessable and returns insufficient evidence. [Scoring implementation](shared/scoring.ts) · [Rubric and anchors](shared/constants/scoring-rubric.ts) · [Report guardrail](worker/services/report.service.ts)

| Score  | Classification            |
| ------ | ------------------------- |
| 85–100 | Strong readiness          |
| 70–84  | Good readiness            |
| 50–69  | Needs improvement         |
| 0–49   | Major improvements needed |

The optional **Prioritized Action Plan** orders validated findings by severity, then lower implementation effort, then their original order for ties. Each action points to its source finding. Both the score and priority labels are heuristics based on available evidence. They do not measure conversion rates or guarantee uplift.

## Production evaluations

The three screenshots show the completed report overview on the live app, including the URL, score, classification, and rubric coverage. Earlier local and fixture results are separate from these production runs.

| Landing page                                                         | Score | Coverage | Classification            |
| -------------------------------------------------------------------- | ----: | -------: | ------------------------- |
| [Plausible Analytics](https://plausible.io/)                         |   100 |     100% | Strong readiness          |
| [Buttondown registration](https://marketing.buttondown.com/register) |    64 |     100% | Needs improvement         |
| [Arngren catalog](https://www.arngren.net/index.html)                |    23 |     100% | Major improvements needed |

### Plausible Analytics

![Production Plausible report overview showing a score of 100 and 100% rubric coverage](docs/screenshots/plausible/plausible.jpeg)

### Buttondown

![Production Buttondown report overview showing a score of 64 and 100% rubric coverage](docs/screenshots/buttondown/buttondown.jpeg)

### Arngren

![Production Arngren report overview showing a score of 23 and 100% rubric coverage](docs/screenshots/arngren/arngren.jpeg)

### Additional Public HTTPS Verification

Following the activation of public HTTPS mode, DeepLens successfully analyzed ZALORA Indonesia (https://www.zalora.co.id/), a previously unregistered website, achieving an overall score of **88/100** with **100% rubric coverage** and a classification of **Strong readiness**.
(docs/screenshots/zalora/zalora.jpeg)
This additional evaluation confirms that users can submit eligible public HTTPS landing pages without prior domain registration.

## LLM execution logs

D1 records input, output, provider token counts, response duration, attempt number, status, and error code for every attempt. The three production evaluations used **4 provider calls**, totaling **45,934 reported tokens** and **18,165 ms** of provider response time. Arngren's first response had HTTP 200 and was rejected as `AI_INVALID_RESPONSE`. Its second attempt succeeded. [Sanitized production log rows with actual input and output excerpts](docs/llm-log-sample.md)

## Production security and limits

The live frontend and analysis route are publicly accessible without Cloudflare Access authentication. Analysis is enabled in production protection mode with the `public_https` URL policy, allowing users to submit eligible public HTTPS landing pages without prior domain registration.

Preview URLs are disabled, and the temporary staging diagnostic and its secret have been removed. Both production and staging hostnames are protected against self-targeting. The HTTPS origin allowlist remains available as an optional restrictive fallback.

- The client rate limit is **3 requests per 60 seconds per client and Cloudflare location**. D1 independently enforces **100 extraction reservations** and **30 Gemini invocation reservations** per UTC day.
- The Worker checks the URL and DNS, validates every redirect, uses a bounded credential-free GET, and relies on Cloudflare's hosted outbound HTTP isolation. DNS prevalidation cannot establish the exact peer IP. The fetcher does not pin IPs or provide complete DNS rebinding or SSRF prevention.
- Observed staging checks covered authentication, URL rejection, HTTPS enforcement, IPv4 and IPv6 rejection, self-target rejection, successful public HTTPS extraction, native rate limiting, and remote D1 extraction quota recording. Hosted acceptance is partial. Controlled DNS changes, TLS mismatch, redirect behavior, credential forwarding isolation, and concurrent quota exhaustion were not fully verified on hosted infrastructure. [Extraction security and hosted observations](docs/extraction.md#hosted-acceptance)

DeepLens reads static HTML, so JavaScript-rendered content, computed styling, actual user behavior, and measured conversion performance are outside the available evidence.

Although the application accepts eligible public HTTPS URLs without prior domain registration, not every website is guaranteed to be accessible or analyzable. Authentication requirements, CAPTCHA, anti-bot restrictions, unsupported content types, prohibited destinations, network failures, and insufficient readable content may result in controlled error responses.

A report can contain fewer than three findings when the extracted evidence supports fewer. The application does not fabricate additional findings to satisfy a fixed recommendation count.

## Run locally

Use Node.js 22.13+, 24.x, or 26+ and npm 11+. On macOS or Linux, use `npm` in place of `npm.cmd`.

```powershell
npm.cmd ci
npm.cmd run db:migrate
npm.cmd run typecheck
npm.cmd run dev -- --host 127.0.0.1
```

Open the URL printed by Vite. The frontend and `GET /api/health` run without provider credentials. `GET /api/health/db` also checks that D1 contains the analysis, log, and both quota tables. To enable local inference, use the ignored `.dev.vars` file with the variables in [.dev.vars.example](.dev.vars.example), including `ANALYSIS_PROTECTION_MODE=local`, an approved HTTPS origin list, both budget limits, and server-side Gemini credentials. The typecheck script regenerates the ignored Worker declarations.

## Deploy to your Cloudflare account

Configure your own Worker name, D1 database UUID, and rate-limiter namespace in a deployment copy of `wrangler.jsonc`. Set `preview_urls` to `false` and set the non-secret Worker variables below in `vars`. For a first deployment, keep `ANALYSIS_ENABLED=false` until the database migrations and Gemini secret are in place. Use a workspace without local secret files when building a hosted artifact.

```powershell
# Run after setting your account-specific worker name, D1 binding and namespace.
npm.cmd exec -- wrangler d1 migrations apply YOUR_DATABASE_NAME --remote --config wrangler.jsonc
npm.cmd run build -- --mode hosted
npm.cmd exec -- wrangler deploy --config dist/hosted/deeplens/wrangler.json
npm.cmd exec -- wrangler secret put GEMINI_API_KEY --config dist/hosted/deeplens/wrangler.json
```

Enter the key at Wrangler’s hidden prompt. Set `ANALYSIS_ENABLED=true` in the deployment configuration, rebuild the hosted artifact, and deploy again.

| Worker setting                | Production policy                                                         |
| ----------------------------- | ------------------------------------------------------------------------- |
| `ANALYSIS_ENABLED`            | `true`                                                                    |
| `ANALYSIS_PROTECTION_MODE`    | `production`                                                              |
| `ANALYSIS_URL_POLICY`         | `public_https`                                                            |
| `ANALYSIS_DISPATCH_HOSTNAMES` | Comma-separated production, staging, and other protected Worker hostnames |
| `EXTRACTION_DAILY_LIMIT`      | `100`                                                                     |
| `GEMINI_DAILY_LIMIT`          | `30`                                                                      |
| `GEMINI_MODEL`                | `gemini-3.5-flash-lite`                                                   |
| `GEMINI_API_KEY`              | Worker secret                                                             |

Once deployed, verify both health endpoints and confirm that the deployment uses the intended public HTTPS policy, protected hostnames, rate limiter, and daily quotas. Keep the `global_fetch_strictly_public` compatibility flag enabled and diagnostics excluded from the deployed application.

Operators requiring a more restrictive deployment may use `ANALYSIS_URL_POLICY=allowlist` together with `ANALYSIS_ALLOWED_ORIGINS`, containing a comma-separated list of approved HTTPS origins.

## Verification record

The release verification recorded **235 passing automated tests across nine files**, successful production TypeScript and hosted builds, passing public frontend/API/D1 health checks, and three documented production evaluations.

A fresh dependency installation, TypeScript check, and hosted build also passed in a credential-free workspace containing only the intended submission files. The repository credential scan found zero actual API-key matches and zero credential-pattern matches. The production artifact scan found zero actual API-key matches and zero diagnostic-route matches.

Following the activation of public HTTPS mode, an additional evaluation of a previously unregistered website, ZALORA Indonesia, completed successfully with a score of 88/100.

The test suite and local tooling were retained in the development workspace and excluded from this submission. Hosted security acceptance remains partial, as documented in the extraction guide.
