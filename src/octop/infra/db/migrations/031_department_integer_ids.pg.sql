LOCK TABLE departments, department_profiles, user_departments, amoeba_snapshots, amoeba_budgets
IN ACCESS EXCLUSIVE MODE;

ALTER TABLE departments DROP CONSTRAINT departments_parent_id_fkey;
ALTER TABLE department_profiles DROP CONSTRAINT department_profiles_department_id_fkey;
ALTER TABLE user_departments DROP CONSTRAINT user_departments_department_id_fkey;
ALTER TABLE amoeba_snapshots DROP CONSTRAINT amoeba_snapshots_department_id_fkey;
ALTER TABLE amoeba_budgets DROP CONSTRAINT amoeba_budgets_department_id_fkey;

ALTER TABLE departments
  ADD COLUMN mapped_parent_id INTEGER,
  ADD COLUMN city_company_code TEXT,
  ADD COLUMN city_company_name TEXT,
  ADD COLUMN area_code TEXT,
  ADD COLUMN area_name TEXT,
  ADD COLUMN site_code TEXT,
  ADD COLUMN site_name TEXT,
  ADD COLUMN id_path TEXT,
  ADD COLUMN name_path TEXT;
UPDATE departments d SET mapped_parent_id = p.id
FROM departments p WHERE d.parent_id = p.department_id;

UPDATE departments d SET
  city_company_code = p.details_json::jsonb ->> 'city_company_code',
  city_company_name = p.details_json::jsonb ->> 'city_company_name',
  area_code = p.details_json::jsonb ->> 'area_code',
  area_name = p.details_json::jsonb ->> 'area_name',
  site_code = p.details_json::jsonb ->> 'site_code',
  site_name = p.details_json::jsonb ->> 'site_name'
FROM department_profiles p WHERE d.department_id = p.department_id;
UPDATE department_profiles SET details_json = (
  details_json::jsonb - ARRAY['city_company_code', 'city_company_name', 'area_code',
                             'area_name', 'site_code', 'site_name']
)::text;

ALTER TABLE department_profiles ADD COLUMN mapped_department_id INTEGER;
UPDATE department_profiles p SET mapped_department_id = d.id
FROM departments d WHERE p.department_id = d.department_id;
ALTER TABLE department_profiles ALTER COLUMN department_id TYPE INTEGER USING mapped_department_id;
ALTER TABLE department_profiles DROP COLUMN mapped_department_id;

ALTER TABLE user_departments ADD COLUMN mapped_department_id INTEGER;
UPDATE user_departments u SET mapped_department_id = d.id
FROM departments d WHERE u.department_id = d.department_id;
ALTER TABLE user_departments ALTER COLUMN department_id TYPE INTEGER USING mapped_department_id;
ALTER TABLE user_departments DROP COLUMN mapped_department_id;

ALTER TABLE amoeba_snapshots ADD COLUMN mapped_department_id INTEGER;
UPDATE amoeba_snapshots s SET mapped_department_id = d.id
FROM departments d WHERE s.department_id = d.department_id;
ALTER TABLE amoeba_snapshots ALTER COLUMN department_id TYPE INTEGER USING mapped_department_id;
ALTER TABLE amoeba_snapshots DROP COLUMN mapped_department_id;

ALTER TABLE amoeba_budgets ADD COLUMN mapped_department_id INTEGER;
UPDATE amoeba_budgets b SET mapped_department_id = d.id
FROM departments d WHERE b.department_id = d.department_id;
ALTER TABLE amoeba_budgets ALTER COLUMN department_id TYPE INTEGER USING mapped_department_id;
ALTER TABLE amoeba_budgets DROP COLUMN mapped_department_id;

ALTER TABLE departments ALTER COLUMN parent_id TYPE INTEGER USING mapped_parent_id;
ALTER TABLE departments DROP COLUMN mapped_parent_id, DROP COLUMN department_id;

ALTER TABLE departments ADD FOREIGN KEY (parent_id) REFERENCES departments(id);
ALTER TABLE department_profiles ADD FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE CASCADE;
ALTER TABLE user_departments ADD FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE CASCADE;
ALTER TABLE amoeba_snapshots ADD FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE CASCADE;
ALTER TABLE amoeba_budgets ADD FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE CASCADE;

WITH RECURSIVE paths(id, id_path, name_path) AS (
  SELECT id, '[' || id || ']/', '[' || name || ']/' FROM departments WHERE parent_id IS NULL
  UNION ALL
  SELECT d.id, p.id_path || '[' || d.id || ']/', p.name_path || '[' || d.name || ']/'
  FROM departments d JOIN paths p ON d.parent_id = p.id
)
UPDATE departments d SET id_path = p.id_path, name_path = p.name_path
FROM paths p WHERE d.id = p.id;

ALTER TABLE departments
  ALTER COLUMN id_path SET NOT NULL,
  ALTER COLUMN id_path SET DEFAULT '',
  ALTER COLUMN name_path SET NOT NULL,
  ALTER COLUMN name_path SET DEFAULT '',
  ALTER COLUMN id SET START WITH 10000;

CREATE INDEX idx_departments_city_code ON departments(city_company_code);
CREATE INDEX idx_departments_area_code ON departments(area_code);
CREATE INDEX idx_departments_site_code ON departments(site_code);

DO $$
BEGIN
  EXECUTE 'ALTER TABLE departments ALTER COLUMN id RESTART WITH ' || (
    SELECT GREATEST(10000, COALESCE(MAX(id)::bigint + 1, 0),
                    (SELECT last_value + CASE WHEN is_called THEN 1 ELSE 0 END FROM departments_id_seq))
    FROM departments
  ); END; $$;

UPDATE _schema_version SET version = 31;
