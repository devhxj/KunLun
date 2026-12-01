ALTER TABLE departments ADD COLUMN IF NOT EXISTS is_jiaguan BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE _schema_version SET version = 34;
