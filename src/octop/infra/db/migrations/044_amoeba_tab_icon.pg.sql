ALTER TABLE amoeba_design_objects ADD COLUMN IF NOT EXISTS icon TEXT;

UPDATE _schema_version SET version = 44;
