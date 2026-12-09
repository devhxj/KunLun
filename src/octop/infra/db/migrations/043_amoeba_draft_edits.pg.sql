ALTER TABLE amoeba_design_objects ADD COLUMN IF NOT EXISTS publication_generation BIGINT NOT NULL DEFAULT 0;
ALTER TABLE amoeba_design_versions ADD COLUMN IF NOT EXISTS revision BIGINT NOT NULL DEFAULT 0;
ALTER TABLE amoeba_design_versions ADD COLUMN IF NOT EXISTS base_generation BIGINT;
ALTER TABLE amoeba_design_versions ADD COLUMN IF NOT EXISTS base_active_id TEXT;

CREATE TABLE IF NOT EXISTS amoeba_design_operation_receipts (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    object_id TEXT NOT NULL REFERENCES amoeba_design_objects(object_id),
    version_id TEXT NOT NULL REFERENCES amoeba_design_versions(version_id),
    operation_id TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    result TEXT NOT NULL,
    PRIMARY KEY (user_id, object_id, version_id, operation_id)
);

UPDATE _schema_version SET version = 43;
