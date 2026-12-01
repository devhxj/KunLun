ALTER TABLE departments ADD COLUMN data_level TEXT
  CHECK (data_level IN ('province', 'branch', 'area', 'station'));

UPDATE _schema_version SET version = 30;
