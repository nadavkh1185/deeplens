CREATE TABLE extraction_daily_quota (
  utc_day TEXT PRIMARY KEY NOT NULL,
  reserved INTEGER NOT NULL CHECK (reserved >= 1)
) WITHOUT ROWID;
