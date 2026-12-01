ALTER TABLE departments ADD COLUMN new_data_level TEXT
  CHECK (new_data_level IN ('province', 'branch', 'area', 'station', 'terminal'));
UPDATE departments SET new_data_level = data_level WHERE data_level IS NOT NULL;
ALTER TABLE departments DROP COLUMN data_level;
ALTER TABLE departments RENAME COLUMN new_data_level TO data_level;

UPDATE _schema_version SET version = 33;
