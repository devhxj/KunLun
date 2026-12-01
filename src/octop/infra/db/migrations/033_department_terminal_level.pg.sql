ALTER TABLE departments DROP CONSTRAINT departments_data_level_check,
  ADD CONSTRAINT departments_data_level_check
  CHECK (data_level IN ('province', 'branch', 'area', 'station', 'terminal'));

UPDATE _schema_version SET version = 33;
