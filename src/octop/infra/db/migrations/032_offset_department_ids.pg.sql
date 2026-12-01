LOCK TABLE departments, department_profiles, user_departments, amoeba_snapshots, amoeba_budgets
IN ACCESS EXCLUSIVE MODE;

ALTER TABLE departments ALTER CONSTRAINT departments_parent_id_fkey DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE department_profiles ALTER CONSTRAINT department_profiles_department_id_fkey DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE user_departments ALTER CONSTRAINT user_departments_department_id_fkey DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE amoeba_snapshots ALTER CONSTRAINT amoeba_snapshots_department_id_fkey DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE amoeba_budgets ALTER CONSTRAINT amoeba_budgets_department_id_fkey DEFERRABLE INITIALLY DEFERRED;

-- Use negative keys temporarily so the old and new ranges can overlap.
UPDATE departments SET id = -id, parent_id = -parent_id;
UPDATE department_profiles SET department_id = -department_id;
UPDATE user_departments SET department_id = -department_id;
UPDATE amoeba_snapshots SET department_id = -department_id;
UPDATE amoeba_budgets SET department_id = -department_id;

UPDATE departments SET id = 10000 - id, parent_id = 10000 - parent_id;
UPDATE department_profiles SET department_id = 10000 - department_id;
UPDATE user_departments SET department_id = 10000 - department_id;
UPDATE amoeba_snapshots SET department_id = 10000 - department_id;
UPDATE amoeba_budgets SET department_id = 10000 - department_id;

WITH RECURSIVE paths(id, id_path) AS (
  SELECT id, '[' || id || ']/' FROM departments WHERE parent_id IS NULL
  UNION ALL
  SELECT d.id, p.id_path || '[' || d.id || ']/'
  FROM departments d JOIN paths p ON d.parent_id = p.id
)
UPDATE departments SET id_path = paths.id_path FROM paths WHERE departments.id = paths.id;

SET CONSTRAINTS ALL IMMEDIATE;
ALTER TABLE departments ALTER CONSTRAINT departments_parent_id_fkey NOT DEFERRABLE;
ALTER TABLE department_profiles ALTER CONSTRAINT department_profiles_department_id_fkey NOT DEFERRABLE;
ALTER TABLE user_departments ALTER CONSTRAINT user_departments_department_id_fkey NOT DEFERRABLE;
ALTER TABLE amoeba_snapshots ALTER CONSTRAINT amoeba_snapshots_department_id_fkey NOT DEFERRABLE;
ALTER TABLE amoeba_budgets ALTER CONSTRAINT amoeba_budgets_department_id_fkey NOT DEFERRABLE;

DO $$
BEGIN
  EXECUTE 'ALTER TABLE departments ALTER COLUMN id RESTART WITH ' || (
    SELECT GREATEST(10000, COALESCE(MAX(id)::bigint + 1, 0),
                    (SELECT CASE WHEN is_called THEN last_value + 10001
                                 WHEN last_value > 10000 THEN last_value + 10000
                                 ELSE 10000 END FROM departments_id_seq))
    FROM departments
  ); END; $$;

UPDATE _schema_version SET version = 32;
