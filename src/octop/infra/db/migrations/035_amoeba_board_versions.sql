CREATE TABLE IF NOT EXISTS amoeba_board_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    board_version_id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL,
    source_sha256 TEXT NOT NULL,
    sdk_version INTEGER NOT NULL,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
);

UPDATE _schema_version SET version = 35;
