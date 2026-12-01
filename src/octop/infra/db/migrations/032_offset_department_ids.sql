PRAGMA defer_foreign_keys = ON;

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

UPDATE sqlite_sequence
SET seq = MAX(CASE WHEN seq >= 10000 THEN seq + 10000 ELSE seq END,
              COALESCE((SELECT MAX(id) FROM departments), 9999))
WHERE name = 'departments';

UPDATE _schema_version SET version = 32;
