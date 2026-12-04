CREATE TABLE IF NOT EXISTS amoeba_design_objects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    object_id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    position INTEGER NOT NULL,
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1))
);

CREATE TABLE IF NOT EXISTS amoeba_design_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    version_id TEXT NOT NULL UNIQUE,
    object_id TEXT NOT NULL REFERENCES amoeba_design_objects(object_id),
    base_version_id TEXT,
    name TEXT NOT NULL,
    config TEXT NOT NULL,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at BIGINT NOT NULL,
    published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1)),
    UNIQUE (object_id, version_id),
    FOREIGN KEY (object_id, base_version_id) REFERENCES amoeba_design_versions(object_id, version_id)
);

CREATE TABLE IF NOT EXISTS amoeba_design_publications (
    object_id TEXT PRIMARY KEY REFERENCES amoeba_design_objects(object_id),
    version_id TEXT NOT NULL,
    FOREIGN KEY (object_id, version_id) REFERENCES amoeba_design_versions(object_id, version_id)
);

CREATE TABLE IF NOT EXISTS amoeba_design_grants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    object_id TEXT NOT NULL REFERENCES amoeba_design_objects(object_id) CHECK (object_id <> 'frame'),
    role_id TEXT REFERENCES user_role(user_role_id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    CHECK ((role_id IS NULL) <> (user_id IS NULL)),
    UNIQUE (object_id, role_id),
    UNIQUE (object_id, user_id)
);

CREATE TABLE IF NOT EXISTS amoeba_design_hidden_static (
    board_id TEXT PRIMARY KEY
);

INSERT INTO amoeba_design_objects (object_id, name, position, enabled) VALUES
    ('frame', '框架', -1, 1),
    ('core', '总览', 0, 1),
    ('oil', '油品', 1, 1),
    ('nonoil', '非油', 2, 1),
    ('energy', '新能源', 3, 1),
    ('finance', '财务', 4, 1),
    ('pay', '即时薪酬', 5, 1)
ON CONFLICT (object_id) DO NOTHING;

INSERT INTO amoeba_design_versions (version_id, object_id, name, config, created_at, published) VALUES
    ('v3-frame', 'frame', 'V3', '{"title":"湖北销售三级看板","accent":"#c8102e","density":"comfortable"}', 0, 1),
    ('v3-core', 'core', 'V3', '{"template":"core","heading":"","metrics":[],"blocks":["summary","kpis","sales","gross","trend"]}', 0, 1),
    ('v3-oil', 'oil', 'V3', '{"template":"oil","heading":"","metrics":[],"blocks":["kpis","trend","details","ranks","drilldown","station"]}', 0, 1),
    ('v3-nonoil', 'nonoil', 'V3', '{"template":"nonoil","heading":"","metrics":[],"blocks":["kpis","trend","details","ranks","drilldown","station"]}', 0, 1),
    ('v3-energy', 'energy', 'V3', '{"template":"energy","heading":"","metrics":[],"blocks":["kpis","trend","details","ranks","drilldown","station"]}', 0, 1),
    ('v3-finance', 'finance', 'V3', '{"template":"finance","heading":"","metrics":[],"blocks":["kpis","gross","trend","details","discounts","ranks","drilldown","station"]}', 0, 1),
    ('v3-pay', 'pay', 'V3', '{"template":"pay","heading":"","metrics":[],"blocks":["kpis","trend","details","ranks","drilldown","station"]}', 0, 1)
ON CONFLICT (version_id) DO NOTHING;

INSERT INTO amoeba_design_publications (object_id, version_id) VALUES
    ('frame', 'v3-frame'),
    ('core', 'v3-core'),
    ('oil', 'v3-oil'),
    ('nonoil', 'v3-nonoil'),
    ('energy', 'v3-energy'),
    ('finance', 'v3-finance'),
    ('pay', 'v3-pay')
ON CONFLICT (object_id) DO NOTHING;

UPDATE _schema_version SET version = 40;
