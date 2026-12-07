CREATE TABLE analyses (
  id TEXT PRIMARY KEY NOT NULL,
  target_url TEXT NOT NULL,
  final_url TEXT,
  status TEXT NOT NULL CHECK (status IN ('processing', 'completed', 'failed', 'insufficient_evidence')),
  extraction_mode TEXT CHECK (extraction_mode IN ('static_html', 'rendered_dom')),
  content_hash TEXT,
  overall_score INTEGER CHECK (overall_score IS NULL OR (typeof(overall_score) = 'integer' AND overall_score BETWEEN 0 AND 100)),
  coverage INTEGER CHECK (coverage IS NULL OR (typeof(coverage) = 'integer' AND coverage BETWEEN 0 AND 100)),
  result_json TEXT,
  rubric_version TEXT NOT NULL,
  error_code TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE TABLE llm_logs (
  id TEXT PRIMARY KEY NOT NULL,
  analysis_id TEXT NOT NULL REFERENCES analyses(id) ON DELETE RESTRICT,
  attempt_number INTEGER NOT NULL CHECK (typeof(attempt_number) = 'integer' AND attempt_number > 0),
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  input TEXT NOT NULL,
  output TEXT,
  input_tokens INTEGER CHECK (input_tokens IS NULL OR (typeof(input_tokens) = 'integer' AND input_tokens >= 0)),
  output_tokens INTEGER CHECK (output_tokens IS NULL OR (typeof(output_tokens) = 'integer' AND output_tokens >= 0)),
  total_tokens INTEGER CHECK (total_tokens IS NULL OR (typeof(total_tokens) = 'integer' AND total_tokens >= 0)),
  response_time_ms INTEGER CHECK (response_time_ms IS NULL OR (typeof(response_time_ms) = 'integer' AND response_time_ms >= 0)),
  status TEXT NOT NULL CHECK (status IN ('pending', 'success', 'failed', 'invalid')),
  error_code TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (analysis_id, attempt_number)
);
