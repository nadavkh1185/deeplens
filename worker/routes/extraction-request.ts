import { z } from "zod";
import { parseDailyLimit } from "../repositories/gemini-quota.repository";
import { readBounded } from "../utils/bounded-body";
import { ExtractionError } from "../utils/extraction-error";

import { extractionRequest } from "../../shared/schemas/extraction.schema";
import { checkHost } from "../utils/url-validator";
import type { FetchOptions } from "../services/safe-fetch.service";

declare const __DEEPLENS_HOSTED_BUILD__: boolean;

type ExtractionBindings = {
  DB?: D1Database;
  ANALYSIS_RATE_LIMITER?: RateLimit;
  ANALYSIS_ALLOWED_ORIGINS?: string;
  ANALYSIS_PROTECTION_MODE?: string;
  GEMINI_DAILY_LIMIT?: string;
  EXTRACTION_DAILY_LIMIT?: string;
  ANALYSIS_URL_POLICY?: string;
  ANALYSIS_DISPATCH_HOSTNAMES?: string;
};

const MAX_REQUEST_BYTES = 4096;
const BODY_TIMEOUT_MS = 5000;
const clientIp = z.union([z.ipv4(), z.ipv6()]);

function parseAllowedOrigins(value: string | undefined) {
  const origins = new Set<string>();

  for (const entry of (value ?? "").split(",")) {
    const raw = entry.trim();

    if (!raw) continue;

    const url = new URL(raw);

    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    ) {
      throw new Error("Invalid origin configuration");
    }

    origins.add(url.origin);
  }

  return [...origins];
}

function parseDispatchHostnames(value: string | undefined) {
  if (!value) throw new Error("Missing dispatch hostnames");
  return value.split(",").map(entry => {
    const hostname = entry.trim().toLowerCase().replace(/\.$/, "");
    if (/^[\d.]+$/.test(hostname) || hostname.startsWith("[")) {
      throw new Error("Expected a DNS hostname");
    }
    checkHost(hostname);
    return hostname;
  });
}

export async function guardExtractionRequest(request: Request, env: ExtractionBindings, requireGeminiBudget: boolean) {
  const fail = (code: string, status: number) => ({ ok: false as const, code, status });
  // Reject requests initiated from another browser origin.
  const requestUrl = new URL(request.url);
  const origin = request.headers.get("Origin");

  if (origin && origin !== requestUrl.origin) {
    return fail("INVALID_REQUEST", 403);
  }

  const limiter = env.ANALYSIS_RATE_LIMITER;
  const mode = env.ANALYSIS_PROTECTION_MODE;
  const urlPolicy = env.ANALYSIS_URL_POLICY ?? "allowlist";
  const extractionLimit = parseDailyLimit(env.EXTRACTION_DAILY_LIMIT);
  if (typeof limiter?.limit !== "function" || !env.DB ||
      (requireGeminiBudget && parseDailyLimit(env.GEMINI_DAILY_LIMIT) === null) ||
      extractionLimit === null) {
    return fail("ANALYSIS_PROTECTION_UNAVAILABLE", 503);
  }

  let rateKey: string;
  if (mode === "local" && ["localhost", "127.0.0.1", "[::1]"].includes(requestUrl.hostname)) {
    // Use one bucket for loopback tooling and ignore client identity headers.
    rateKey = "analysis:local";
  } else if (mode === "production" && request.cf?.colo && !request.headers.get("CF-Worker")) {
    const ip = clientIp.safeParse(request.headers.get("CF-Connecting-IP"));
    if (!ip.success) return fail("ANALYSIS_PROTECTION_UNAVAILABLE", 503);
    rateKey = "analysis:" + ip.data;
  } else {
    return fail("ANALYSIS_PROTECTION_UNAVAILABLE", 503);
  }

  let extraction: FetchOptions;
  if (urlPolicy === "public_https") {
    if (mode !== "production" || requestUrl.protocol !== "https:" ||
        typeof __DEEPLENS_HOSTED_BUILD__ === "undefined" || !__DEEPLENS_HOSTED_BUILD__) {
      return fail("ANALYSIS_PROTECTION_UNAVAILABLE", 503);
    }
    try {
      const aliases = parseDispatchHostnames(env.ANALYSIS_DISPATCH_HOSTNAMES);
      const activeHostname = parseDispatchHostnames(requestUrl.hostname)[0];
      extraction = { mode: "public_https", selfHostnames: [...aliases, activeHostname] };
    } catch {
      return fail("ANALYSIS_PROTECTION_UNAVAILABLE", 503);
    }
  } else if (urlPolicy === "allowlist") {
    try {
      extraction = { allowedOrigins: parseAllowedOrigins(env.ANALYSIS_ALLOWED_ORIGINS), selfHostnames: [requestUrl.hostname] };
    } catch {
      return fail("AI_NOT_CONFIGURED", 500);
    }
  } else {
    return fail("ANALYSIS_PROTECTION_UNAVAILABLE", 503);
  }

  try {
    const { success } = await limiter.limit({ key: rateKey });
    if (success === false) return fail("ANALYSIS_RATE_LIMITED", 429);
    if (success !== true) return fail("ANALYSIS_PROTECTION_UNAVAILABLE", 503);
  } catch {
    return fail("ANALYSIS_PROTECTION_UNAVAILABLE", 503);
  }

  const contentType = request.headers.get("Content-Type") ?? "";

  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    return fail("INVALID_REQUEST", 400);
  }

  const contentLength = Number(request.headers.get("Content-Length") ?? 0);

  if (contentLength > MAX_REQUEST_BYTES) {
    return fail("INVALID_REQUEST", 413);
  }

  const body = request.body;

  if (!body) {
    return fail("INVALID_REQUEST", 400);
  }

  let payload: unknown;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BODY_TIMEOUT_MS);

  try {
    const bytes = await readBounded(body, MAX_REQUEST_BYTES, controller.signal);
    payload = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes));
  } catch (error) {
    if (controller.signal.aborted) return fail("REQUEST_BODY_TIMEOUT", 408);
    if (error instanceof ExtractionError && error.code === "PAGE_TOO_LARGE") {
      return fail("INVALID_REQUEST", 413);
    }
    return fail("INVALID_REQUEST", 400);
  } finally {
    clearTimeout(timer);
  }

  const input = extractionRequest.safeParse(payload);

  if (!input.success) {
    return fail("INVALID_REQUEST", 400);
  }

  if (urlPolicy === "allowlist" && extraction.allowedOrigins?.length === 0) {
    return fail("ANALYSIS_DISABLED", 503);
  }

  return { ok: true as const, input: input.data, extraction, extractionLimit };
}
