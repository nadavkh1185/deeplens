import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { analyze } from "../services/analysis.service";
import { analysisHttpStatus } from "../utils/analysis-http";
import { guardExtractionRequest } from "./extraction-request";

export async function postAnalysis(
  context: Context<{ Bindings: Env & { ANALYSIS_ENABLED?: string } }>,
) {
  const fail = (code: string, status: number) => {
    return context.json({ status: "failed" as const, code }, status as ContentfulStatusCode);
  };

  context.header("Cache-Control", "no-store");

  // Fail closed when analysis has not been enabled.
  if (context.env?.ANALYSIS_ENABLED !== "true") {
    return fail("ANALYSIS_DISABLED", 503);
  }

  const guard = await guardExtractionRequest(context.req.raw, context.env, true);
  if (!guard.ok) return fail(guard.code, guard.status);

  try {
    const result = await analyze(guard.input, context.env, {
      extraction: guard.extraction,
    });

    return context.json(
      result,
      analysisHttpStatus(result) as ContentfulStatusCode,
    );
  } catch {
    return fail("ANALYSIS_PROCESSING_FAILED", 500);
  }
}
