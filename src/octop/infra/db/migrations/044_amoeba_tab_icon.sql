ALTER TABLE amoeba_design_objects ADD COLUMN icon TEXT;

UPDATE _schema_version SET version = 44;
