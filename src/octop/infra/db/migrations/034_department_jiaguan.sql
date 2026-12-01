ALTER TABLE departments ADD COLUMN is_jiaguan INTEGER NOT NULL DEFAULT 0
  CHECK (is_jiaguan IN (0, 1));

UPDATE _schema_version SET version = 34;
