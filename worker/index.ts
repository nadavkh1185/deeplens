import { Hono } from "hono";

import { databaseHealthPath, healthPath } from "../shared/health";

import { getDatabaseHealth, getHealth } from "./routes/health";

import { postAnalysis } from "./routes/analysis";

const app = new Hono<{ Bindings: Env }>();

app.get(healthPath, getHealth);
app.get(databaseHealthPath, getDatabaseHealth);

app.post("/api/analyze", postAnalysis);

app.notFound((context) =>
  context.json(
    {
      success: false,
      error: {
        code: "NOT_FOUND",
        message: "Route not found",
      },
    },
    404,
  ),
);

export default app satisfies ExportedHandler<Env>;
