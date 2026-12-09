-- Retire the old bundled whole-board presets and their active pointer.
-- Some early restores contain users but omit the settings table from v1.
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

DELETE FROM settings
WHERE key = 'amoeba.board_version'
AND value IN (
    SELECT board_version_id FROM amoeba_board_versions
    WHERE created_by IS NULL
      AND (
          board_version_id = 'v1-' || substr(source_sha256, 1, 24)
          OR board_version_id = 'v2-' || substr(source_sha256, 1, 24)
      )
);

DELETE FROM amoeba_board_versions
WHERE created_by IS NULL
  AND (
      board_version_id = 'v1-' || substr(source_sha256, 1, 24)
      OR board_version_id = 'v2-' || substr(source_sha256, 1, 24)
  );

UPDATE _schema_version SET version = 42;
