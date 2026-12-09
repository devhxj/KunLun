"""Database coverage for Amoeba board snapshots and publication."""

from __future__ import annotations

import hashlib
import json
import os
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from uuid import uuid4

import pytest
from tests.support.postgresql import requires_postgresql

from octop.infra.db import migrate
from octop.infra.db.pool import DatabasePool, PostgresPool, SqlitePool
from octop.infra.db.repos.amoeba_design import (
    AmoebaDesignRepo,
    DesignConflict,
    DesignForbidden,
    DesignGrant,
    DesignNotFound,
    DesignVersion,
)
from octop.infra.db.repos.audit import AuditRepo
from octop.infra.db.repos.departments import DepartmentRepo
from octop.infra.db.repos.users import UserRepo


@pytest.fixture(params=["sqlite", pytest.param("postgresql", marks=requires_postgresql)])
def pools(
    tmp_path: Path, request: pytest.FixtureRequest
) -> Iterator[tuple[DatabasePool, DatabasePool]]:
    if request.param == "sqlite":
        path = tmp_path / "octop.db"
        first, second = SqlitePool(path), SqlitePool(path)
        try:
            yield first, second
        finally:
            second.close()
            first.close()
        return

    import psycopg
    from psycopg import sql
    from psycopg.conninfo import make_conninfo

    dsn = os.environ["OCTOP_TEST_DATABASE_URL"]
    schema_name = f"amoeba_test_{uuid4().hex}"
    schema = sql.Identifier(schema_name)
    with psycopg.connect(dsn, autocommit=True) as control:
        control.execute(sql.SQL("CREATE SCHEMA {}").format(schema))
        try:
            test_dsn = make_conninfo(dsn, options=f"-csearch_path={schema_name}")
            pg_first, pg_second = PostgresPool(test_dsn), PostgresPool(test_dsn)
            try:
                yield pg_first, pg_second
            finally:
                pg_second.close()
                pg_first.close()
        finally:
            control.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(schema))


@pytest.fixture
def db(pools: tuple[DatabasePool, DatabasePool]) -> DatabasePool:
    first, _ = pools
    migrate.run_migrations(first)
    return first


def _insert_legacy_version(
    db: DatabasePool, version_id: str, source: str, user_id: int | None = None
) -> str:
    with db.transaction() as conn:
        conn.execute(
            "INSERT INTO amoeba_board_versions "
            "(board_version_id, name, source, source_sha256, sdk_version, created_by, created_at) "
            "VALUES (?, ?, ?, ?, 1, ?, 1)",
            (version_id, source, source, hashlib.sha256(source.encode()).hexdigest(), user_id),
        )
    return version_id


def _legacy_versions(db: DatabasePool) -> set[str]:
    with db.connect() as conn:
        return {
            row[0]
            for row in conn.execute("SELECT board_version_id FROM amoeba_board_versions").fetchall()
        }


def _set_legacy_active(db: DatabasePool, version_id: str) -> None:
    with db.transaction() as conn:
        conn.execute(
            "INSERT INTO settings (key, value) VALUES ('amoeba.board_version', ?)", (version_id,)
        )


def _legacy_active(db: DatabasePool) -> str | None:
    with db.connect() as conn:
        row = conn.execute(
            "SELECT value FROM settings WHERE key = 'amoeba.board_version'"
        ).fetchone()
    return row[0] if row else None


@pytest.mark.parametrize("remove_active", [False, True])
def test_upgrade_removes_only_bundled_v1_and_v2_versions(
    pools: tuple[DatabasePool, DatabasePool], monkeypatch: pytest.MonkeyPatch, remove_active: bool
) -> None:
    first, second = pools
    previous = [(v, p) for v, p in migrate._discover(first.dialect) if v < 42]
    with monkeypatch.context() as patch:
        patch.setattr(migrate, "_discover", lambda dialect: previous)
        migrate.run_migrations(first)

    user = UserRepo(first).create(username="owner", role="admin")
    ids = {}
    for family in ("v1", "v2", "v3"):
        content = f"{family} original"
        version_id = f"{family}-{hashlib.sha256(content.encode()).hexdigest()[:24]}"
        ids[family] = _insert_legacy_version(first, version_id, content)

    user_source = "user preserved"
    user_board = f"v2-{hashlib.sha256(user_source.encode()).hexdigest()[:24]}"
    _insert_legacy_version(first, user_board, user_source, user)
    _insert_legacy_version(first, "v2-unrelated-custom", "custom without owner")
    _set_legacy_active(first, ids["v2"] if remove_active else ids["v3"])

    def published_snapshot(db: DatabasePool) -> dict[str, str]:
        with db.connect() as conn:
            return {
                row["version_id"]: row["config"]
                for row in conn.execute(
                    "SELECT v.version_id, v.config FROM amoeba_design_publications p "
                    "JOIN amoeba_design_versions v ON p.version_id = v.version_id"
                ).fetchall()
            }

    v3_baseline = published_snapshot(first)

    for db in (first, second):
        migrate.run_migrations(db)
        assert _legacy_versions(db) == {ids["v3"], user_board, "v2-unrelated-custom"}
        assert _legacy_active(db) == (None if remove_active else ids["v3"])
        assert published_snapshot(db) == v3_baseline


def test_upgrade_from_schema_42_keeps_old_drafts(
    pools: tuple[DatabasePool, DatabasePool], monkeypatch: pytest.MonkeyPatch
) -> None:
    first, second = pools
    previous = [(v, p) for v, p in migrate._discover(first.dialect) if v <= 42]
    with monkeypatch.context() as patch:
        patch.setattr(migrate, "_discover", lambda dialect: previous)
        migrate.run_migrations(first)
    user = UserRepo(first).create(username="old-editor", role="admin")
    config = {"title": "Old saved draft", "accent": "#123456", "density": "compact"}
    with first.transaction() as conn:
        conn.execute(
            "INSERT INTO amoeba_design_versions "
            "(version_id, object_id, base_version_id, name, config, created_by, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            ("old-frame", "frame", "v3-frame", "Old draft", json.dumps(config), user, 1),
        )
    migrate.run_migrations(first)
    migrate.run_migrations(second)
    upgraded = AmoebaDesignRepo(second).get_version("frame", "old-frame")
    assert upgraded is not None and upgraded.config == config and upgraded.revision == 0
    assert upgraded.base_generation is None


def test_upgrade_from_034_and_repeat_startup(
    pools: tuple[DatabasePool, DatabasePool], monkeypatch: pytest.MonkeyPatch
) -> None:
    first, second = pools
    previous = [
        (version, path) for version, path in migrate._discover(first.dialect) if version <= 34
    ]
    with monkeypatch.context() as patch:
        patch.setattr(migrate, "_discover", lambda dialect: previous)
        migrate.run_migrations(first)
    with first.connect() as conn:
        assert conn.execute("SELECT version FROM _schema_version").fetchone()[0] == 34
    user_id = UserRepo(first).create(username="editor", role="admin")

    migrate.run_migrations(first)
    stored = _insert_legacy_version(first, "legacy-board", "Custom board", user_id)
    migrate.run_migrations(second)
    with second.connect() as conn:
        assert conn.execute("SELECT version FROM _schema_version").fetchone()[0] == 44
        assert (
            conn.execute("SELECT COUNT(*) FROM departments WHERE is_jiaguan IS NULL").fetchone()[0]
            == 0
        )
    assert _legacy_versions(second) == {stored}


@pytest.mark.parametrize("upstream_version", [26, 27])
def test_upgrade_from_upstream_watermark_with_colliding_department_migrations(
    pools: tuple[DatabasePool, DatabasePool],
    monkeypatch: pytest.MonkeyPatch,
    upstream_version: int,
) -> None:
    first, second = pools
    migrations = dict(migrate._discover(first.dialect))
    with monkeypatch.context() as patch:
        base = [(version, path) for version, path in migrations.items() if version <= 25]
        patch.setattr(migrate, "_discover", lambda dialect: base)
        patch.setattr(migrate, "_ensure_invite_redemptions_schema", lambda db: None)
        patch.setattr(migrate, "_ensure_usage_log_preserve_history_schema", lambda db: None)
        migrate.run_migrations(first)

    user_id = UserRepo(first).create(username="upstream-owner", role="admin")
    with first.transaction() as conn:
        conn.execute(
            "INSERT INTO agents(agent_id, user_id, name, created_at, updated_at) "
            "VALUES ('upstream-agent', ?, 'Upstream Agent', 1, 1)",
            (user_id,),
        )
        conn.execute(
            "INSERT INTO usage_log(ts, agent_id, user_id, total_tokens) "
            "VALUES (1, 'upstream-agent', ?, 42)",
            (user_id,),
        )

    # Use the upstream SQL with its original watermarks and without KunLun tables.
    for version in range(26, upstream_version + 1):
        new_version = version + 12
        sql = migrations[new_version].read_text(encoding="utf-8")
        sql = sql.replace(f"SET version = {new_version};", f"SET version = {version};")
        with first.connect() as conn:
            if first.dialect == "postgresql":
                with conn.transaction():
                    migrate._apply_postgresql_migration(conn, sql)
            else:
                conn.executescript(sql)
        assert migrate._current_version(first) == version
    assert not migrate._table_exists(first, "departments")

    migrate.run_migrations(first)
    migrate.run_migrations(second)
    with second.transaction() as conn:
        conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
        usage = conn.execute(
            "SELECT agent_name, username, total_tokens FROM usage_log "
            "WHERE agent_id = 'upstream-agent'"
        ).fetchone()
        assert usage is not None
        assert (usage["agent_name"], usage["username"], usage["total_tokens"]) == (
            "Upstream Agent",
            "upstream-owner",
            42,
        )
    assert {"id_path", "is_jiaguan"} <= migrate._table_columns(second, "departments")
    assert migrate._table_exists(second, "department_profiles")
    assert migrate._current_version(second) == 44


def _design_draft(
    repo: AmoebaDesignRepo, target: str, user_id: int, *, authorized: bool = False
) -> DesignVersion:
    tab = repo.get_object(target)
    assert tab is not None and tab.published_version_id is not None
    base = repo.get_version(target, tab.published_version_id)
    assert base is not None
    config = dict(base.config)
    config["title" if target == "frame" else "heading"] = "Updated"
    return repo.save_draft(
        target,
        name="Draft",
        config=config,
        base_version_id=base.id,
        created_by=user_id,
        actor="editor",
        grant_user_id=user_id if authorized else None,
    )


def test_v3_upgrade_seeds_once_and_preserves_management_and_legacy(
    pools: tuple[DatabasePool, DatabasePool], monkeypatch: pytest.MonkeyPatch
) -> None:
    first, second = pools
    previous = [
        (version, path) for version, path in migrate._discover(first.dialect) if version <= 35
    ]
    with monkeypatch.context() as patch:
        patch.setattr(migrate, "_discover", lambda dialect: previous)
        migrate.run_migrations(first)
    user = UserRepo(first).create(username="editor", role="admin")
    legacy = _insert_legacy_version(first, "custom-board", "Custom board", user)
    _set_legacy_active(first, legacy)

    migrate.run_migrations(first)
    repo = AmoebaDesignRepo(first)
    originals = repo.list_published()
    assert [tab.id for tab, _ in originals] == [
        "frame",
        "core",
        "oil",
        "nonoil",
        "energy",
        "finance",
        "pay",
    ]
    overview = ["summary", "kpis", "sales", "gross", "trend"]
    topic = ["kpis", "trend", "details", "ranks", "drilldown", "station"]
    finance_blocks = [
        "kpis",
        "gross",
        "trend",
        "details",
        "discounts",
        "ranks",
        "drilldown",
        "station",
    ]
    assert {tab.id: version.config for tab, version in originals if version} == {
        "frame": {"title": "湖北销售三级看板", "accent": "#c8102e", "density": "comfortable"},
        **{
            target: {"template": target, "heading": "", "metrics": [], "blocks": blocks}
            for target, blocks in {
                "core": overview,
                "oil": topic,
                "nonoil": topic,
                "energy": topic,
                "finance": finance_blocks,
                "pay": topic,
            }.items()
        },
    }
    core = repo.update_tab("core", actor="editor", name="改名", enabled=False)
    ordered = repo.reorder_tabs(
        ["pay", "core", "oil", "nonoil", "energy", "finance"], actor="editor"
    )
    repo.replace_grants("finance", actor="editor", role_ids=[], user_ids=[user])
    repo.set_static_enabled("static-a", actor="editor", enabled=False)
    finance = _design_draft(repo, "finance", user)
    finance = repo.publish("finance", finance.id, actor="editor", expected_version_id="v3-finance")
    saved_objects = repo.list_objects()

    migrate.run_migrations(second)
    again = AmoebaDesignRepo(second)
    assert again.list_objects() == saved_objects
    assert core.name == "改名" and not core.enabled
    assert again.get_object("core") == ordered[1]
    assert again.get_version("finance", finance.id) == finance
    assert [version.id for version in again.list_versions("finance")] == [finance.id, "v3-finance"]
    assert again.list_grants("finance") == [DesignGrant(None, user)]
    assert again.hidden_static_ids() == {"static-a"}
    assert _legacy_versions(second) == {legacy}
    assert _legacy_active(second) == legacy


def test_v3_rollback_preserves_other_targets_and_audits_changes(db: DatabasePool) -> None:
    user = UserRepo(db).create(username="editor", role="admin")
    repo = AmoebaDesignRepo(db)
    frame = _design_draft(repo, "frame", user)
    finance = _design_draft(repo, "finance", user)
    assert not frame.published
    with pytest.raises(DesignNotFound):
        repo.publish("finance", frame.id, actor="editor", expected_version_id="v3-finance")
    with pytest.raises(DesignConflict):
        repo.publish(
            "frame", frame.id, actor="editor", expected_version_id="v3-frame", rollback=True
        )
    repo.publish("frame", frame.id, actor="editor", expected_version_id="v3-frame")
    repo.publish("finance", finance.id, actor="editor", expected_version_id="v3-finance")
    energy = repo.update_tab("energy", actor="manager", enabled=False)
    grants = repo.replace_grants("finance", actor="manager", role_ids=["user"], user_ids=[user])
    reverted = repo.publish(
        "frame",
        "v3-frame",
        actor="editor",
        expected_version_id=frame.id,
        rollback=True,
        expected_generation=1,
    )

    assert reverted.config["title"] == "湖北销售三级看板"
    assert repo.get_version("frame", frame.id) is not None
    assert repo.get_object("energy") == energy and not energy.enabled
    assert repo.list_grants("finance") == grants
    published = {tab.id: version for tab, version in repo.list_published()}
    assert published["finance"] is not None and published["finance"].id == finance.id
    audit = AuditRepo(db).query(action="amoeba.design.rollback")
    assert [(event.actor, event.target) for event in audit] == [("editor", "frame")]
    assert json.loads(audit[0].payload or "{}") == {
        "previous_version_id": frame.id,
        "version_id": "v3-frame",
    }


def test_v3_role_and_direct_access_are_additive_and_rechecked(db: DatabasePool) -> None:
    user = UserRepo(db).create(username="editor", role="user")
    repo = AmoebaDesignRepo(db)
    grants = repo.replace_grants("finance", actor="manager", role_ids=["user"], user_ids=[user])
    with pytest.raises(DesignNotFound):
        repo.replace_grants("finance", actor="manager", role_ids=["missing"], user_ids=[])
    assert repo.list_grants("finance") == grants
    assert len(AuditRepo(db).query(action="amoeba.design.grants")) == 1
    draft = _design_draft(repo, "finance", user, authorized=True)

    repo.replace_grants("finance", actor="manager", role_ids=[], user_ids=[user])
    repo.publish(
        "finance", draft.id, actor="editor", expected_version_id="v3-finance", grant_user_id=user
    )
    later = _design_draft(repo, "finance", user, authorized=True)
    repo.replace_grants("finance", actor="manager", role_ids=[], user_ids=[])
    with pytest.raises(DesignForbidden):
        repo.publish(
            "finance", later.id, actor="editor", expected_version_id=draft.id, grant_user_id=user
        )
    with pytest.raises(DesignForbidden):
        _design_draft(repo, "finance", user, authorized=True)
    with pytest.raises(DesignForbidden):
        _design_draft(repo, "oil", user, authorized=True)
    subject = repo.get_object("finance")
    assert subject is not None and subject.published_version_id == draft.id
    assert len(repo.list_versions("finance")) == 3


def test_v3_custom_tab_and_order_are_atomic(db: DatabasePool) -> None:
    repo = AmoebaDesignRepo(db)
    custom = repo.create_tab("retail", name="零售", actor="manager")
    assert (custom.position, custom.enabled, custom.name) == (6, False, "零售")
    assert custom.published_version_id is None
    assert repo.list_versions("retail") == []
    before = repo.list_objects()
    with pytest.raises(DesignConflict):
        repo.reorder_tabs(
            ["core", "oil", "nonoil", "energy", "finance", "pay", "pay"], actor="manager"
        )
    assert repo.list_objects() == before
    assert AuditRepo(db).query(action="amoeba.design.reorder") == []
    repo.set_static_enabled("a", actor="manager", enabled=False)
    repo.set_static_enabled("a", actor="manager", enabled=False)
    assert repo.hidden_static_ids() == {"a"}
    repo.set_static_enabled("a", actor="manager", enabled=True)
    assert repo.hidden_static_ids() == set()
    assert len(AuditRepo(db).query(action="amoeba.design.static_entry")) == 2


def test_v3_upgrade_041_preserves_legacy_grants(
    pools: tuple[DatabasePool, DatabasePool], monkeypatch: pytest.MonkeyPatch
) -> None:
    first, second = pools
    previous = [(v, path) for v, path in migrate._discover(first.dialect) if v <= 40]
    with monkeypatch.context() as patch:
        without_design = [(v, path) for v, path in previous if v < 40]
        patch.setattr(migrate, "_discover", lambda dialect: without_design)
        migrate.run_migrations(first)
    assert migrate._current_version(first) == 39
    assert not migrate._table_exists(first, "amoeba_design_objects")

    with monkeypatch.context() as patch:
        patch.setattr(migrate, "_discover", lambda dialect: previous)
        migrate.run_migrations(first)
    editor = UserRepo(first).create(username="editor", role="user")
    with first.transaction() as conn:
        conn.execute(
            "INSERT INTO amoeba_design_grants (object_id, user_id) VALUES ('finance', ?)",
            (editor,),
        )
        conn.execute("INSERT INTO amoeba_design_grants (object_id, role_id) VALUES ('oil', 'user')")
    migrate.run_migrations(first)
    migrate.run_migrations(second)
    repo = AmoebaDesignRepo(second)
    assert repo.list_grants("finance", access="edit") == [DesignGrant(None, editor)]
    assert repo.list_grants("oil", access="edit") == [DesignGrant("user", None)]
    assert repo.list_grants("finance", access="view") == []
    assert {obj.view_scope for obj in repo.list_objects()} == {"all"}


@pytest.mark.parametrize("prior_watermark", [37, 39, 40])
def test_v3_replay_041_preserves_new_grants_and_scope(
    db: DatabasePool, prior_watermark: int
) -> None:
    repo = AmoebaDesignRepo(db)
    department = DepartmentRepo(db).create("Replay department", None)
    assert department is not None
    repo.update_tab("finance", actor="manager", view_scope="selected")
    for access in ("view", "edit"):
        repo.replace_grants(
            "finance",
            access=access,
            role_ids=["user"],
            user_ids=[],
            department_ids=[department.department_id],
            actor="manager",
        )
    with db.transaction() as conn:
        conn.execute("UPDATE _schema_version SET version = ?", (prior_watermark,))
    migrate.run_migrations(db)
    assert repo.get_object("finance").view_scope == "selected"
    assert repo.list_grants("finance", access="view") == [
        DesignGrant("user", None, access="view"),
        DesignGrant(None, None, department.department_id, "view"),
    ]
    assert repo.list_grants("finance", access="edit") == [
        DesignGrant("user", None),
        DesignGrant(None, None, department.department_id),
    ]
    with db.connect() as conn:
        assert conn.execute("SELECT version FROM _schema_version").fetchone()[0] == 44


def test_v3_department_grants_match_direct_memberships_and_separate_view_from_edit(
    db: DatabasePool,
) -> None:
    repo = AmoebaDesignRepo(db)
    departments = DepartmentRepo(db)
    parent = departments.create("Parent", None)
    assert parent is not None
    child = departments.create("Child", parent.department_id)
    assert child is not None
    users = UserRepo(db)
    member = users.create(username="member", role="user", department_ids=[parent.department_id])
    descendant = users.create(
        username="descendant", role="user", department_ids=[child.department_id]
    )
    assert (
        repo.update_tab("finance", actor="manager", view_scope="selected").view_scope == "selected"
    )
    repo.replace_grants(
        "finance",
        role_ids=[],
        user_ids=[],
        department_ids=[parent.department_id],
        access="view",
        actor="manager",
    )
    assert repo.matching_grant_access("finance", member) == {"view"}
    assert repo.matching_grant_access("finance", descendant) == set()
    with pytest.raises(DesignForbidden):
        _design_draft(repo, "finance", member, authorized=True)
    repo.replace_grants(
        "finance",
        role_ids=[],
        user_ids=[],
        department_ids=[parent.department_id],
        access="edit",
        actor="manager",
    )
    assert repo.matching_grant_access("finance", member) == {"view", "edit"}
    assert _design_draft(repo, "finance", member, authorized=True).created_by == member
    with pytest.raises(DesignConflict):
        repo.replace_grants(
            "finance",
            role_ids=[],
            user_ids=[],
            access="view",
            expected=([], [], []),
            actor="manager",
        )
    repo.replace_grants(
        "finance",
        role_ids=[],
        user_ids=[],
        access="view",
        expected=([], [], [parent.department_id]),
        actor="manager",
    )
    assert repo.matching_grant_access("finance", member) == {"edit"}
    subject = repo.get_object("finance")
    assert subject is not None and subject.view_scope == "selected"


def test_v3_reorder_rejects_conflicting_order_and_concurrent_new_tab(db: DatabasePool) -> None:
    repo = AmoebaDesignRepo(db)
    original = [obj.id for obj in repo.list_objects() if obj.id != "frame"]
    changed = original[::-1]
    assert [
        obj.id for obj in repo.reorder_tabs(changed, expected_ids=original, actor="manager")
    ] == changed
    with pytest.raises(DesignConflict):
        repo.reorder_tabs(original, expected_ids=original, actor="manager")
    last = repo.create_tab("custom", name="Custom", actor="manager")
    assert last.position == len(original)
    with pytest.raises(DesignConflict):
        repo.reorder_tabs(original, expected_ids=changed, actor="manager")
    assert [obj.id for obj in repo.list_objects() if obj.id != "frame"] == [*changed, last.id]


def test_v3_private_history_and_draft_check_current_account_permissions(db: DatabasePool) -> None:
    users = UserRepo(db)
    user = users.create(username="editor", role="user", permissions=["amoeba_frame_design"])
    repo = AmoebaDesignRepo(db)
    draft = _design_draft(repo, "frame", user)

    def authorize(role: str, permissions: list[str], has_grant: bool) -> bool:
        return role == "admin" or "amoeba_frame_design" in permissions

    assert repo.list_history("frame", grant_user_id=user, authorize=authorize)[0][0] == draft
    assert repo.get_version("frame", draft.id, grant_user_id=user, authorize=authorize) == draft
    users.set_permissions(user, [])
    with pytest.raises(DesignForbidden):
        repo.get_version("frame", draft.id, grant_user_id=user, authorize=authorize)
    with pytest.raises(DesignForbidden):
        repo.save_draft(
            "frame",
            name="stale request",
            base_version_id="v3-frame",
            config=draft.config,
            created_by=user,
            actor="editor",
            grant_user_id=user,
            authorize=authorize,
        )
    users.set_role(user, "admin")
    users.set_disabled(user, True)
    with pytest.raises(DesignForbidden):
        repo.list_history("frame", grant_user_id=user, authorize=authorize)


def test_v3_edit_receipts_are_atomic_owned_and_replay_original_snapshot(
    db: DatabasePool, pools: tuple[DatabasePool, DatabasePool]
) -> None:
    users = UserRepo(db)
    user = users.create(username="editor", role="admin")
    first, second = (AmoebaDesignRepo(pool) for pool in pools)
    draft = _design_draft(first, "frame", user)

    def authorize(role: str, _permissions: list[str], _grant: bool) -> bool:
        return role == "admin"

    def edit(repo: AmoebaDesignRepo, op: str, revision: int, title: str) -> DesignVersion:
        return repo.apply_edits(
            "frame",
            draft.id,
            config={**draft.config, "title": title},
            expected_revision=revision,
            operation_id=op,
            request_hash=title,
            actor="editor",
            user_id=user,
            authorize=authorize,
        )

    start = Barrier(2)

    def race(repo: AmoebaDesignRepo, title: str) -> DesignVersion | None:
        start.wait(timeout=10)
        try:
            return edit(repo, title, 0, title)
        except DesignConflict as exc:
            assert exc.details["current_revision"] == 1
            return None

    with ThreadPoolExecutor(max_workers=2) as executor:
        attempts = [
            executor.submit(race, repo, title) for repo, title in ((first, "A"), (second, "B"))
        ]
        (winner,) = [result for future in attempts if (result := future.result()) is not None]
    assert winner.revision == 1
    title = winner.config["title"]
    assert edit(second, "no-op", 1, title).revision == 1
    assert edit(second, "next", 1, "Next").revision == 2
    assert edit(first, title, 0, title) == winner
    with pytest.raises(DesignConflict, match=draft.id):
        edit(first, title, 0, "Changed input")
    assert len(AuditRepo(db).query(action="amoeba.design.apply_edits")) == 2
    users.set_disabled(user, True)
    with pytest.raises(DesignForbidden):
        edit(first, title, 0, title)


def test_v3_publication_generation_protects_original_baseline_after_rollback(
    db: DatabasePool,
) -> None:
    user = UserRepo(db).create(username="editor", role="admin")
    repo = AmoebaDesignRepo(db)
    old = _design_draft(repo, "frame", user)
    current = _design_draft(repo, "frame", user)

    def authorize(role: str, _permissions: list[str], _grant: bool) -> bool:
        return role == "admin"

    kwargs = {"actor": "editor", "grant_user_id": user, "authorize": authorize}
    published = repo.publish(
        "frame",
        current.id,
        expected_version_id="v3-frame",
        expected_generation=0,
        expected_revision=0,
        operation_id="publish",
        request_hash="publish",
        **kwargs,
    )
    rollback = repo.publish(
        "frame",
        "v3-frame",
        expected_version_id=current.id,
        expected_generation=1,
        rollback=True,
        operation_id="rollback",
        request_hash="rollback",
        **kwargs,
    )
    assert rollback.id == "v3-frame"
    assert repo.get_object("frame").publication_generation == 2
    assert (
        repo.publish(
            "frame",
            current.id,
            expected_version_id="v3-frame",
            expected_generation=0,
            expected_revision=0,
            operation_id="publish",
            request_hash="publish",
            **kwargs,
        )
        == published
    )
    with pytest.raises(DesignConflict):
        repo.publish(
            "frame",
            old.id,
            expected_version_id="v3-frame",
            expected_generation=2,
            expected_revision=0,
            **kwargs,
        )
    historical = repo.save_draft(
        "frame",
        name="From history",
        base_version_id=current.id,
        config=current.config,
        created_by=user,
        expected_generation=2,
        **kwargs,
    )
    assert historical.base_version_id == current.id
    assert historical.base_active_id == "v3-frame" and historical.base_generation == 2


def test_v3_delayed_edit_after_publication_does_not_change_frozen_version(
    db: DatabasePool, pools: tuple[DatabasePool, DatabasePool]
) -> None:
    user = UserRepo(db).create(username="editor", role="admin")
    editor, publisher = (AmoebaDesignRepo(pool) for pool in pools)
    draft = _design_draft(editor, "frame", user)

    def authorize(role: str, _permissions: list[str], _grant: bool) -> bool:
        return role == "admin"

    first = editor.apply_edits(
        "frame",
        draft.id,
        config={**draft.config, "title": "Reviewed"},
        expected_revision=0,
        operation_id="reviewed",
        request_hash="same",
        actor="editor",
        user_id=user,
        authorize=authorize,
    )
    published = publisher.publish(
        "frame",
        draft.id,
        actor="editor",
        expected_version_id="v3-frame",
        expected_revision=1,
        expected_generation=0,
        grant_user_id=user,
        authorize=authorize,
    )
    with pytest.raises(DesignConflict):
        editor.apply_edits(
            "frame",
            draft.id,
            config={**draft.config, "title": "Arrived late"},
            expected_revision=1,
            operation_id="delayed",
            request_hash="new",
            actor="editor",
            user_id=user,
            authorize=authorize,
        )
    assert editor.get_version("frame", draft.id) == published
    assert (
        editor.apply_edits(
            "frame",
            draft.id,
            config=first.config,
            expected_revision=0,
            operation_id="reviewed",
            request_hash="same",
            actor="editor",
            user_id=user,
            authorize=authorize,
        )
        == first
    )


def test_v3_undo_replays_and_restores_only_the_latest_effective_change(
    db: DatabasePool, pools: tuple[DatabasePool, DatabasePool]
) -> None:
    users = UserRepo(db)
    user = users.create(username="undo-editor", role="admin")
    first, second = (AmoebaDesignRepo(pool) for pool in pools)
    draft = _design_draft(first, "frame", user)

    def authorize(role: str, _permissions: list[str], _grant: bool) -> bool:
        return role == "admin"

    auth = {"actor": "undo-editor", "user_id": user, "authorize": authorize}

    def edit(operation_id: str, revision: int, title: str) -> DesignVersion:
        return first.apply_edits(
            "frame",
            draft.id,
            config={**draft.config, "title": title},
            expected_revision=revision,
            operation_id=operation_id,
            request_hash=title,
            **auth,
        )

    def undo(operation_id: str, revision: int, target: str) -> DesignVersion:
        return second.undo_edit(
            "frame",
            draft.id,
            expected_revision=revision,
            operation_id=operation_id,
            edit_operation_id=target,
            request_hash=target,
            **auth,
        )

    initial_edit = edit("first", 0, "First")
    edit("second", 1, "Second")
    edit("no-change", 2, "Second")
    with pytest.raises(DesignConflict) as superseded:
        undo("undo-stale", 2, "first")
    assert superseded.value.details == {"reason": "edit_superseded", "current_revision": 2}
    with pytest.raises(DesignConflict) as unchanged:
        undo("undo-noop", 2, "no-change")
    assert unchanged.value.details["reason"] == "edit_not_undoable"
    undone = undo("undo", 2, "second")
    assert undone.config == initial_edit.config and undone.revision == 3
    assert undo("undo", 2, "second") == undone
    with pytest.raises(DesignConflict) as reused:
        undo("undo", 2, "first")
    assert reused.value.details["reason"] == "operation_id_reused"
    assert len(AuditRepo(db).query(action="amoeba.design.undo_edit")) == 1
    users.set_disabled(user, True)
    with pytest.raises(DesignForbidden):
        undo("undo", 2, "second")


def test_v3_concurrent_publish_and_undo_cannot_both_commit(
    db: DatabasePool, pools: tuple[DatabasePool, DatabasePool]
) -> None:
    user = UserRepo(db).create(username="publish-editor", role="admin")
    editor, publisher = (AmoebaDesignRepo(pool) for pool in pools)
    draft = _design_draft(editor, "frame", user)

    def authorize(role: str, _permissions: list[str], _grant: bool) -> bool:
        return role == "admin"

    edited = editor.apply_edits(
        "frame",
        draft.id,
        config={**draft.config, "title": "Reviewed"},
        expected_revision=0,
        operation_id="edit",
        request_hash="edit",
        actor="publish-editor",
        user_id=user,
        authorize=authorize,
    )
    start = Barrier(2)

    def undo() -> DesignVersion | None:
        start.wait(timeout=10)
        try:
            return editor.undo_edit(
                "frame",
                draft.id,
                expected_revision=1,
                operation_id="undo",
                edit_operation_id="edit",
                request_hash="undo",
                actor="publish-editor",
                user_id=user,
                authorize=authorize,
            )
        except DesignConflict:
            return None

    def publish() -> DesignVersion | None:
        start.wait(timeout=10)
        try:
            return publisher.publish(
                "frame",
                draft.id,
                actor="publish-editor",
                expected_version_id="v3-frame",
                expected_revision=1,
                expected_generation=0,
                operation_id="publish",
                request_hash="publish",
                grant_user_id=user,
                authorize=authorize,
            )
        except DesignConflict:
            return None

    with ThreadPoolExecutor(max_workers=2) as executor:
        undo_future, publish_future = executor.submit(undo), executor.submit(publish)
        undone, published = undo_future.result(), publish_future.result()
    assert (undone is None) != (published is None)
    current = editor.get_version("frame", draft.id)
    assert current is not None
    if published is not None:
        assert current == published and current.config == edited.config and current.published
    else:
        assert current == undone and current.config == draft.config and current.revision == 2


def test_v3_compare_and_swap_rejects_concurrent_stale_publish(
    db: DatabasePool, pools: tuple[DatabasePool, DatabasePool]
) -> None:
    user = UserRepo(db).create(username="editor", role="admin")
    first, second = pools
    repos = [AmoebaDesignRepo(first), AmoebaDesignRepo(second)]
    drafts = [_design_draft(repo, "finance", user) for repo in repos]
    start = Barrier(2)

    def publish(repo: AmoebaDesignRepo, version: DesignVersion) -> str | None:
        start.wait(timeout=10)
        try:
            return repo.publish(
                "finance", version.id, actor="editor", expected_version_id="v3-finance"
            ).id
        except DesignConflict:
            return None

    with ThreadPoolExecutor(max_workers=2) as threads:
        winners = [result for result in threads.map(publish, repos, drafts) if result is not None]
    assert len(winners) == 1
    current = repos[0].get_object("finance")
    assert current is not None and current.published_version_id == winners[0]
    pending = [version for version in repos[0].list_versions("finance") if not version.published]
    assert len(pending) == 1 and pending[0].id in {version.id for version in drafts}
    with pytest.raises(DesignConflict):
        repos[0].publish("finance", pending[0].id, actor="editor", expected_version_id=winners[0])
    assert len(AuditRepo(db).query(action="amoeba.design.publish")) == 1
