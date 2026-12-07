# Static HTML extraction

The live application analyzes operator-approved HTTPS origins. It extracts structured evidence from static HTML on the server, and the production Worker exposes no diagnostic extraction route. [Live policy and local setup](../README.md#production-security-and-limits)

## Pipeline and outputs

Call `extractPage(url, options)` from server code. The service normalizes the URL, checks the origin policy, checks DNS, fetches one HTML document, parses evidence with native HTMLRewriter, assesses sufficiency and validates the PageContext with Zod. Outcomes are `success`, `insufficient_evidence` (with context), and `failed` (with a stable code).

Blocks carry ordered IDs such as B001, original tag, normalized text, type and nearest supported semantic section. Heading levels come from the tag. Inline links can live in block metadata so a paragraph keeps its sentence intact. Button labels are action candidates. Link destinations and form actions omit query strings and fragments. Form metadata includes visible control count, types, required flags, associated labels and available submit labels. Input values and textarea contents are excluded.

Whitespace is collapsed after accumulating text chunks. Adjacent identical paragraphs in the same semantic location can be deduplicated. Repeated action candidates are retained. The SHA-256 input is the UTF-8 JSON serialization of title, description, language, retained blocks and forms in that order and in extractor-defined field order. Extraction time and runtime statistics are excluded. Hashes are comparable within the same extraction rules.

## Limits and quality

| Resource | Limit |
| --- | --- |
| URL and redirect chain | 2,048 characters and 5 redirects |
| Resolution, redirects, headers and decoded body together | 15 seconds |
| Accepted page | UTF-8 text/html, 2 MiB decoded |
| DNS reply | 32 KiB per query, A and AAAA |
| Parser work | 50,000 elements and 1,500 block candidates |
| Retained evidence | 250 blocks, 2,000 UTF-16 code units per block, 40,000 across block text |
| Form metadata | 20 forms, 100 retained fields and 100 submit labels per form |

After the candidate budget fills, a late heading, action or form label can replace lower-priority text. Selection prioritizes these types before prose, then restores document order. The truncated flag records output limits. Parsing can fail on excessively complex HTML. The typical sufficiency threshold is 200 readable characters and 30 words with body evidence. A shorter page can qualify with a heading, paragraph, link/button/form, at least 55 characters and 10 words. Empty pages, script shells and common challenge/error headings can yield insufficient evidence. The thresholds and language patterns are heuristics.

## Destination policy and production gate

Only HTTP(S) with its default port is accepted. The standard URL parser canonicalizes numeric hosts before address checks. Local names, credentials and special-use networks are rejected. Hostnames are resolved through Cloudflare's fixed HTTPS JSON resolver. Both address families and returned CNAME chains are checked. Unclassifiable results fail closed. Each hop uses a fresh GET, explicit headers, manual redirects and default TLS validation. Redirect cycles, HTTPS downgrades, unsupported MIME types and oversized bodies are rejected. The service never navigates extracted links or loads subresources.

**Allowlist policy.** The deployed analysis route requires `ANALYSIS_ENABLED=true` and a nonempty operator-configured `ANALYSIS_ALLOWED_ORIGINS` list of HTTPS origins. Missing enablement or an empty list disables analysis. Invalid origin configuration is a controlled error. The reusable fetcher checks the allowlist before DNS on every hop and excludes configured self hostnames across schemes. The analysis route supplies its request hostname. Before enabling analysis on multiple application hostnames, account for every alias that can route back to the Worker. Request JSON accepts only a URL. Neither the URL nor request headers can select a binding, resolver, transport, or origin policy.

**Hosted routing.** The application configuration explicitly enables `global_fetch_strictly_public`. For global fetch, Cloudflare documents public-Internet routing, including same-zone requests going through its front door. The historical default can send a same-zone request directly to its origin, bypassing mapped Workers and security settings. Public routing can invoke the same Worker again. Cloudflare says the flag has no effect in local workerd and does not govern binding fetches. [Compatibility flag](https://developers.cloudflare.com/workers/configuration/compatibility-flags/#global-fetch-strictly-public) · [Fetch API](https://developers.cloudflare.com/workers/runtime-apis/fetch/)

**Capabilities.** Global fetch is the live transport for both page and DNS requests. Ordinary workerd defaults to public Internet egress, but its global transport is configurable. Service and VPC bindings represent separate capabilities. DeepLens has D1 and static assets, and the extractor receives neither binding. This boundary assumes the deployed global transport has no private outbound override, tunnel, privileged proxy, or origin authorization based on Worker identity or headers. [Bindings and SSRF](https://blog.cloudflare.com/workers-environment-live-object-bindings/) · [workerd network model](https://blog.cloudflare.com/workerd-open-source-workers-runtime/) · [Workers VPC](https://developers.cloudflare.com/workers-vpc/)

### Public HTTPS policy

Cloudflare's hosted outbound HTTP isolation is the private-network boundary. The Request API does not let DeepLens pin an arbitrary hostname to the exact address inspected in DNS. Public DNS answers can change between prevalidation and connection. This can change which public address receives a request. Cloudflare documents public outbound routing and internal-network isolation, with no published guarantee matching every application-specific denied range. [Hosted security model](https://developers.cloudflare.com/workers/reference/security-model/#api-design) · [Compatibility flag](https://developers.cloudflare.com/workers/configuration/compatibility-flags/#global-fetch-strictly-public) · [Request API](https://developers.cloudflare.com/workers/runtime-apis/request/#requestinitcfproperties)

The default and deployed URL policy is `allowlist`. A separately authorized hosted build is produced with `npm.cmd run build -- --mode hosted` in `dist/hosted`. Standard Vite development and builds do not include the public-mode capability. Vite preview refuses the hosted artifact selected in Wrangler's generated deploy config. Treat the hosted artifact as deploy-only, including when using other emulators. These build and preview guards are local workflow controls. Request metadata and environment variables are configurable or emulatable and do not attest that the application runs on Cloudflare. Actual isolation depends on the deployed Worker and its audited configuration. [Cloudflare local Request.cf simulation](https://developers.cloudflare.com/workers/testing/miniflare/get-started/#requestcf-object)

A separately authorized hosted deployment can set `ANALYSIS_URL_POLICY=public_https`, retain `ANALYSIS_PROTECTION_MODE=production`, and set `ANALYSIS_DISPATCH_HOSTNAMES` to a nonempty comma-separated list of DNS hostnames without schemes, ports, paths or wildcards. Inventory custom domains, workers.dev addresses, preview URLs and other dispatch aliases before enabling the mode. The active request hostname is added. All configured names are rejected on the initial URL, redirects and CNAME hops visible in DNS answers. Public mode accepts HTTPS only, requires HTTPS ingress and production protection, and uses global fetch for website traffic. The analysis endpoint remains POST-only. DNS visibility is limited to returned records and cannot enumerate hidden routing or unrelated reverse proxies.

The allowlist and hosted public HTTPS analysis modes share a daily extraction budget. DeepLens reserves one operation after checking the initial URL policy and before DNS or page fetch. Existing limits cap each operation at six page hops with up to two DNS queries per hostname hop. At the deployed daily limit of 100, up to 1,800 application DNS and page subrequests can result from operations reserved that day. Redirects stay within one reservation. The per-client rate limiter and post-extraction Gemini invocation budget protect separate resources. [Analysis protection settings](analysis.md#analysis-abuse-and-quota-protection)

### Hosted acceptance

Staging observations covered diagnostic authentication, malformed and rejected URLs, HTTPS enforcement, prohibited IPv4 and IPv6 targets, direct self-target rejection, successful public HTTPS extraction, native rate limiting, and recording an extraction reservation in remote D1. The temporary diagnostic and its secret were removed. Production analysis runs under the origin allowlist.

Hosted acceptance for public HTTPS mode is partial. Controlled DNS changes, TLS mismatch, redirect behavior, credential forwarding isolation, and concurrent quota exhaustion were not fully verified on hosted infrastructure. An application rejection before fetch verifies that application control only. Local tests likewise do not establish the hosted network boundary.

## Evidence limits and verification

Static HTML describes source order. JavaScript-rendered content, screenshots, computed CSS visibility, visual hierarchy, and mobile rendering are outside the extractor's capabilities. Hidden/inert/aria-hidden subtrees, scripts, styles, templates, embedded documents and form values are excluded. Common named entities and numeric entities are decoded. Other named entities can remain in source form. Malformed markup and dynamically associated labels can yield incomplete evidence. All returned strings are untrusted data.

The development test suite exercises the URL policy with injected DNS and HTTP responses and uses local Workers for parser tests. The submitted repository excludes the test suite and local diagnostics.

[Cloudflare Fetch API](https://developers.cloudflare.com/workers/runtime-apis/fetch/) · [HTMLRewriter](https://developers.cloudflare.com/workers/runtime-apis/html-rewriter/) · [Workers resource limits](https://developers.cloudflare.com/workers/platform/limits/)
