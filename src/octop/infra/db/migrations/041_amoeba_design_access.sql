ALTER TABLE amoeba_design_objects
    ADD COLUMN view_scope TEXT NOT NULL DEFAULT 'all' CHECK (view_scope IN ('all', 'selected'));

CREATE TABLE amoeba_design_grants_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    object_id TEXT NOT NULL REFERENCES amoeba_design_objects(object_id) CHECK (object_id <> 'frame'),
    access TEXT NOT NULL CHECK (access IN ('view', 'edit')),
    role_id TEXT REFERENCES user_role(user_role_id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    department_id INTEGER REFERENCES departments(id) ON DELETE CASCADE,
    CHECK (
        (CASE WHEN role_id IS NULL THEN 0 ELSE 1 END)
        + (CASE WHEN user_id IS NULL THEN 0 ELSE 1 END)
        + (CASE WHEN department_id IS NULL THEN 0 ELSE 1 END) = 1
    ),
    UNIQUE (object_id, access, role_id),
    UNIQUE (object_id, access, user_id),
    UNIQUE (object_id, access, department_id)
);

INSERT INTO amoeba_design_grants_new (object_id, access, role_id, user_id)
SELECT object_id, 'edit', role_id, user_id FROM amoeba_design_grants ORDER BY id;

DROP TABLE amoeba_design_grants;

ALTER TABLE amoeba_design_grants_new RENAME TO amoeba_design_grants;

UPDATE _schema_version SET version = 41;
