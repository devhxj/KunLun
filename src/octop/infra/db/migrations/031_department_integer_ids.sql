CREATE TABLE new_departments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  parent_id INTEGER REFERENCES new_departments(id),
  name TEXT NOT NULL,
  data_level TEXT CHECK (data_level IN ('province', 'branch', 'area', 'station')),
  city_company_code TEXT,
  city_company_name TEXT,
  area_code TEXT,
  area_name TEXT,
  site_code TEXT,
  site_name TEXT,
  id_path TEXT NOT NULL DEFAULT '',
  name_path TEXT NOT NULL DEFAULT ''
);

WITH RECURSIVE paths(department_id, id_path, name_path) AS (
  SELECT department_id, '[' || id || ']/', '[' || name || ']/'
  FROM departments WHERE parent_id IS NULL
  UNION ALL
  SELECT d.department_id, p.id_path || '[' || d.id || ']/', p.name_path || '[' || d.name || ']/'
  FROM departments d JOIN paths p ON d.parent_id = p.department_id
)
INSERT INTO new_departments (
  id, parent_id, name, data_level, city_company_code, city_company_name,
  area_code, area_name, site_code, site_name, id_path, name_path
)
SELECT d.id, parent.id, d.name, d.data_level,
       CAST(json_extract(p.details_json, '$.city_company_code') AS TEXT),
       CAST(json_extract(p.details_json, '$.city_company_name') AS TEXT),
       CAST(json_extract(p.details_json, '$.area_code') AS TEXT),
       CAST(json_extract(p.details_json, '$.area_name') AS TEXT),
       CAST(json_extract(p.details_json, '$.site_code') AS TEXT),
       CAST(json_extract(p.details_json, '$.site_name') AS TEXT),
       paths.id_path, paths.name_path
FROM departments d
LEFT JOIN departments parent ON parent.department_id = d.parent_id
LEFT JOIN department_profiles p ON p.department_id = d.department_id
LEFT JOIN paths ON paths.department_id = d.department_id;

CREATE TABLE new_department_profiles (
  department_id INTEGER PRIMARY KEY NOT NULL REFERENCES new_departments(id) ON DELETE CASCADE,
  sort_order INTEGER,
  details_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO new_department_profiles
SELECT d.id, p.sort_order,
       json_remove(p.details_json, '$.city_company_code', '$.city_company_name',
                   '$.area_code', '$.area_name', '$.site_code', '$.site_name'),
       p.updated_at
FROM department_profiles p JOIN departments d ON d.department_id = p.department_id;

CREATE TABLE new_user_departments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  department_id INTEGER NOT NULL REFERENCES new_departments(id) ON DELETE CASCADE,
  UNIQUE (user_id, department_id)
);
INSERT INTO new_user_departments
SELECT u.id, u.user_id, d.id FROM user_departments u JOIN departments d USING (department_id);

CREATE TABLE new_amoeba_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  department_id INTEGER NOT NULL REFERENCES new_departments(id) ON DELETE CASCADE,
  stat_date TEXT NOT NULL,
  metric_key TEXT NOT NULL,
  value REAL NOT NULL,
  UNIQUE (department_id, stat_date, metric_key)
);
INSERT INTO new_amoeba_snapshots
SELECT s.id, d.id, s.stat_date, s.metric_key, s.value
FROM amoeba_snapshots s JOIN departments d USING (department_id);

CREATE TABLE new_amoeba_budgets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  department_id INTEGER NOT NULL REFERENCES new_departments(id) ON DELETE CASCADE,
  period TEXT NOT NULL,
  metric_key TEXT NOT NULL,
  value REAL NOT NULL,
  UNIQUE (department_id, period, metric_key)
);
INSERT INTO new_amoeba_budgets
SELECT b.id, d.id, b.period, b.metric_key, b.value
FROM amoeba_budgets b JOIN departments d USING (department_id);

-- Preserve the old high-water marks even for rows that were deleted.
INSERT INTO sqlite_sequence(name, seq)
SELECT 'new_departments', 9999
WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'new_departments');
INSERT INTO sqlite_sequence(name, seq)
SELECT 'new_' || old.name, old.seq FROM sqlite_sequence AS old
WHERE old.name IN ('user_departments', 'amoeba_snapshots', 'amoeba_budgets')
  AND NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'new_' || old.name);
UPDATE sqlite_sequence AS current
SET seq = MAX(seq, CASE WHEN name = 'new_departments' THEN 9999 ELSE 0 END,
              COALESCE((SELECT seq FROM sqlite_sequence WHERE name = substr(current.name, 5)), 0))
WHERE name IN ('new_departments', 'new_user_departments', 'new_amoeba_snapshots', 'new_amoeba_budgets');

DROP TABLE department_profiles;
DROP TABLE user_departments;
DROP TABLE amoeba_snapshots;
DROP TABLE amoeba_budgets;
DROP TABLE departments;

ALTER TABLE new_departments RENAME TO departments;
ALTER TABLE new_department_profiles RENAME TO department_profiles;
ALTER TABLE new_user_departments RENAME TO user_departments;
ALTER TABLE new_amoeba_snapshots RENAME TO amoeba_snapshots;
ALTER TABLE new_amoeba_budgets RENAME TO amoeba_budgets;

CREATE INDEX idx_departments_parent ON departments(parent_id);
CREATE INDEX idx_departments_city_code ON departments(city_company_code);
CREATE INDEX idx_departments_area_code ON departments(area_code);
CREATE INDEX idx_departments_site_code ON departments(site_code);
CREATE INDEX idx_user_departments_user ON user_departments(user_id);
CREATE INDEX idx_user_departments_dept ON user_departments(department_id);
CREATE INDEX idx_amoeba_snapshots_metric ON amoeba_snapshots(metric_key, stat_date);
CREATE INDEX idx_amoeba_budgets_metric ON amoeba_budgets(metric_key, period);

UPDATE _schema_version SET version = 31;
