"""Database coverage for Amoeba board snapshots and publication."""

from __future__ import annotations

import hashlib
import json
import os
import sqlite3
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from uuid import uuid4

import pytest
from tests.support.postgresql import requires_postgresql

from octop.infra.amoeba.board_versions import seed_bundled_boards
from octop.infra.db import migrate
from octop.infra.db.pool import DatabasePool, PostgresPool, SqlitePool
from octop.infra.db.repos import amoeba_board_versions
from octop.infra.db.repos.amoeba_board_versions import (
    ActiveBoardVersionArchive,
    AmoebaBoardVersionRepo,
    ArchivedBoardVersionPublish,
    BoardVersionNotFound,
    BoardVersionRow,
    UnsupportedBoardSdkVersion,
)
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


def _version(
    repo: AmoebaBoardVersionRepo, user_id: int, name: str = "Draft", sdk_version: int = 1
) -> BoardVersionRow:
    source = 'export default function Board() { return "看板"; }'
    return repo.create(
        name=name,
        note="Initial",
        source=source,
        source_sha256=hashlib.sha256(source.encode()).hexdigest(),
        sdk_version=sdk_version,
        created_by=user_id,
        actor="editor",
    )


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
    stored = _version(AmoebaBoardVersionRepo(first), user_id)
    migrate.run_migrations(second)
    with second.connect() as conn:
        assert conn.execute("SELECT version FROM _schema_version").fetchone()[0] == 41
        assert (
            conn.execute("SELECT COUNT(*) FROM departments WHERE is_jiaguan IS NULL").fetchone()[0]
            == 0
        )
    assert AmoebaBoardVersionRepo(second).get(stored.id) == stored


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
    assert migrate._current_version(second) == 41


def test_snapshot_metadata_and_submitter_deletion(db: DatabasePool) -> None:
    user_id = UserRepo(db).create(username="editor", role="admin")
    repo = AmoebaBoardVersionRepo(db)
    assert repo.list_with_active() == ([], None)
    first = _version(repo, user_id)
    second = _version(repo, user_id, "Next")

    assert first.id != second.id
    assert repo.get(first.id) == first
    assert repo.get("missing") is None
    assert repo.get_active() is None
    edited = repo.update_meta(first.id, actor="editor", name="Renamed", note="", archived=True)
    assert (edited.name, edited.note, edited.archived) == ("Renamed", "", True)
    assert (edited.source, edited.source_sha256, edited.sdk_version, edited.created_at) == (
        first.source,
        first.source_sha256,
        first.sdk_version,
        first.created_at,
    )
    rows = repo.list_all()
    assert [(row.id, row.name, row.archived) for row in rows] == [
        (second.id, "Next", False),
        (first.id, "Renamed", True),
    ]
    assert all(not hasattr(row, "source") for row in rows)
    UserRepo(db).delete(user_id)
    assert [row.created_by for row in repo.list_all()] == [None, None]


@pytest.mark.parametrize(("family", "other_family"), [("v2", "v3"), ("v3", "v2")])
@pytest.mark.parametrize("published", ["legacy", "current", "other", "user", "builtin"])
def test_sync_removes_only_retired_presets_of_the_same_family(
    db: DatabasePool, published: str, family: str, other_family: str
) -> None:
    repo = AmoebaBoardVersionRepo(db)
    user_id = UserRepo(db).create(username="editor", role="admin")
    draft = _version(repo, user_id, name="V2 custom")
    UserRepo(db).delete(user_id)
    digests = [hashlib.sha256(text.encode()).hexdigest() for text in ("first", "second", "latest")]
    ids = [f"{family}-{digest[:24]}" for digest in digests]
    repo.sync_bundled(
        family=other_family, name="Other", source="latest", source_sha256=digests[-1], sdk_version=1
    )
    other_id = f"{other_family}-{digests[-1][:24]}"
    with db.transaction() as conn:
        for key, digest, source in zip(ids, digests, ("first", "second", "latest"), strict=True):
            conn.execute(
                "INSERT INTO amoeba_board_versions (board_version_id,name,source_sha256,source,"
                "sdk_version,created_at) VALUES (?, 'V2', ?, ?, 1, 123)",
                (key, digest, source),
            )
    previous = {
        "legacy": ids[0],
        "current": ids[2],
        "other": other_id,
        "user": draft.id,
        "builtin": None,
    }[published]
    repo.set_active(previous, actor="editor", supported_sdk_version=1)
    repo.update_meta(
        ids[2], actor="editor", name="My V2", note="keep", archived=published != "current"
    )
    for _ in range(2):
        repo.sync_bundled(
            family=family, name="Preset", source="latest", source_sha256=digests[-1], sdk_version=1
        )
    versions, active = repo.list_with_active()
    assert {v.id for v in versions} == {draft.id, other_id, ids[2]}
    assert active == (ids[2] if published == "legacy" else previous)
    kept = repo.get(ids[2])
    assert kept is not None
    assert (kept.name, kept.note, kept.source, kept.archived) == (
        "My V2",
        "keep",
        "latest",
        published in {"builtin", "user", "other"},
    )
    assert all(repo.get(key) is None for key in ids[:2])
    if published == "legacy":
        transfer = [entry for entry in AuditRepo(db).query() if entry.actor == "system"]
        assert len(transfer) == 1
        assert json.loads(transfer[0].payload or "{}")["previous_active_id"] == previous


def test_updated_preset_keeps_its_name_note_and_default(db: DatabasePool) -> None:
    repo = AmoebaBoardVersionRepo(db)
    first, second = [hashlib.sha256(s.encode()).hexdigest() for s in ("old", "new")]
    repo.sync_bundled(family="v2", name="V2", source="old", source_sha256=first, sdk_version=1)
    old_id = f"v2-{first[:24]}"
    repo.update_meta(old_id, actor="editor", name="四级经营看板V2", note="保留说明")
    repo.set_active(old_id, actor="editor", supported_sdk_version=1)
    repo.sync_bundled(family="v2", name="V2", source="new", source_sha256=second, sdk_version=1)
    current = repo.get_active()
    assert current is not None
    assert (current.name, current.note, current.source) == ("四级经营看板V2", "保留说明", "new")
    assert [row.id for row in repo.list_all()] == [current.id]


@pytest.mark.parametrize(
    ("prior_bundle", "published"),
    [(False, "none"), (False, "custom"), (True, "legacy"), (True, "custom")],
)
def test_bundled_seed_preserves_legacy_v3_and_publication(
    db: DatabasePool, prior_bundle: bool, published: str
) -> None:
    repo = AmoebaBoardVersionRepo(db)
    saved_ids = []
    if prior_bundle:
        with db.transaction() as conn:
            for source, archived in (("Legacy V3 source", 0), ("Archived V3 source", 1)):
                digest = hashlib.sha256(source.encode()).hexdigest()
                version_id = f"v3-{digest[:24]}"
                conn.execute(
                    "INSERT INTO amoeba_board_versions "
                    "(board_version_id, name, source_sha256, source, sdk_version, "
                    "created_at, archived) VALUES (?, ?, ?, ?, 1, 123, ?)",
                    (version_id, source, digest, source, archived),
                )
                saved_ids.append(version_id)
    active_id = None
    if published == "custom":
        user = UserRepo(db).create(username="editor", role="admin")
        active_id = _version(repo, user, name="Custom legacy design").id
        saved_ids.append(active_id)
    elif published == "legacy":
        active_id = saved_ids[0]
    repo.set_active(active_id, actor="editor", supported_sdk_version=1)
    before = {version_id: repo.get(version_id) for version_id in saved_ids}
    audit_before = AuditRepo(db).query()

    seed_bundled_boards(repo)
    first_startup = repo.list_with_active()
    seed_bundled_boards(repo)

    assert repo.list_with_active() == first_startup
    versions, active = first_startup
    assert active == active_id
    assert {version_id: repo.get(version_id) for version_id in saved_ids} == before
    assert AuditRepo(db).query() == audit_before
    assert sum(version.id.startswith("v2-") for version in versions) == 1
    assert sum(version.id.startswith("v3-") for version in versions) == (2 if prior_bundle else 1)


def test_duplicate_public_id_preserves_original_snapshot(
    db: DatabasePool, monkeypatch: pytest.MonkeyPatch
) -> None:
    user_id = UserRepo(db).create(username="editor", role="admin")
    repo = AmoebaBoardVersionRepo(db)
    original = _version(repo, user_id)
    monkeypatch.setattr(amoeba_board_versions, "new_ulid", lambda: original.id)
    error: type[Exception] = sqlite3.IntegrityError
    if db.dialect == "postgresql":
        from psycopg.errors import UniqueViolation

        error = UniqueViolation
    with pytest.raises(error, match="board_version_id"):
        _version(repo, user_id, "Duplicate")
    assert repo.get(original.id) == original
    assert [row.id for row in repo.list_all()] == [original.id]
    assert len(AuditRepo(db).query(action="amoeba.board_version.create")) == 1


def test_publish_rollback_and_archive_audit(db: DatabasePool) -> None:
    user_id = UserRepo(db).create(username="editor", role="admin")
    repo = AmoebaBoardVersionRepo(db)
    draft = _version(repo, user_id)
    unsupported = _version(repo, user_id, sdk_version=2)

    with pytest.raises(BoardVersionNotFound):
        repo.set_active("missing", actor="editor", supported_sdk_version=1)
    with pytest.raises(UnsupportedBoardSdkVersion):
        repo.set_active(unsupported.id, actor="editor", supported_sdk_version=1)
    assert repo.set_active(draft.id, actor="publisher", supported_sdk_version=1) == draft
    assert repo.get_active() == draft
    versions, active_id = repo.list_with_active()
    assert [version.id for version in versions] == [unsupported.id, draft.id]
    assert active_id == draft.id
    with pytest.raises(ActiveBoardVersionArchive):
        repo.update_meta(draft.id, actor="editor", archived=True)
    assert repo.set_active(None, actor="publisher", supported_sdk_version=1) is None
    assert repo.get_active_id() is None
    repo.update_meta(draft.id, actor="editor", archived=True)
    with pytest.raises(ArchivedBoardVersionPublish):
        repo.set_active(draft.id, actor="publisher", supported_sdk_version=1)
    assert repo.update_meta(draft.id, actor="editor", archived=False).archived is False

    rows = [row for row in AuditRepo(db).query() if row.target == draft.id]
    assert {row.action: (row.actor, json.loads(row.payload or "{}")) for row in rows} == {
        f"amoeba.board_version.{action}": (
            actor,
            {
                "version_id": draft.id,
                "source_sha256": draft.source_sha256,
                "previous_active_id": previous,
                "active_id": active,
            },
        )
        for action, actor, previous, active in [
            ("create", "editor", None, None),
            ("publish", "publisher", None, draft.id),
            ("rollback", "publisher", draft.id, None),
            ("archive", "editor", None, None),
            ("unarchive", "editor", None, None),
        ]
    }


@pytest.mark.parametrize("has_active", [False, True], ids=["first_publish", "replace_active"])
def test_publish_and_archive_serialize_across_connections(
    db: DatabasePool, pools: tuple[DatabasePool, DatabasePool], has_active: bool
) -> None:
    _, second = pools
    user_id = UserRepo(db).create(username="editor", role="admin")
    publishing = AmoebaBoardVersionRepo(db)
    archiving = AmoebaBoardVersionRepo(second)
    original = _version(publishing, user_id, "Original") if has_active else None
    if original is not None:
        publishing.set_active(original.id, actor="editor", supported_sdk_version=1)
    draft = _version(publishing, user_id)
    start = Barrier(2, timeout=10)

    def publish() -> bool:
        start.wait()
        try:
            publishing.set_active(draft.id, actor="publisher", supported_sdk_version=1)
        except ArchivedBoardVersionPublish:
            return False
        return True

    def archive() -> bool:
        start.wait()
        try:
            archiving.update_meta(draft.id, actor="editor", archived=True)
        except ActiveBoardVersionArchive:
            return False
        return True

    with ThreadPoolExecutor(max_workers=2) as executor:
        published, archived = executor.submit(publish), executor.submit(archive)
        assert published.result() != archived.result()
    assert publishing.get_active() == (draft if published.result() else original)
    persisted = publishing.get(draft.id)
    assert persisted is not None
    assert persisted.archived is archived.result()


@pytest.mark.parametrize("action", ["create", "publish", "rollback", "archive", "update"])
def test_audit_failure_rolls_back_mutation(
    db: DatabasePool, monkeypatch: pytest.MonkeyPatch, action: str
) -> None:
    user_id = UserRepo(db).create(username="editor", role="admin")
    repo = AmoebaBoardVersionRepo(db)
    draft = _version(repo, user_id)
    if action == "rollback":
        repo.set_active(draft.id, actor="editor", supported_sdk_version=1)
    previous_active = repo.get_active_id()
    previous_audit = AuditRepo(db).query()

    def fail(*args: object, **kwargs: object) -> None:
        raise RuntimeError("audit unavailable")

    monkeypatch.setattr(AuditRepo, "write_in_transaction", staticmethod(fail))
    operations = {
        "create": lambda: _version(repo, user_id, "New"),
        "publish": lambda: repo.set_active(draft.id, actor="editor", supported_sdk_version=1),
        "rollback": lambda: repo.set_active(None, actor="editor", supported_sdk_version=1),
        "archive": lambda: repo.update_meta(draft.id, actor="editor", archived=True),
        "update": lambda: repo.update_meta(draft.id, actor="editor", name="Changed"),
    }
    with pytest.raises(RuntimeError, match="audit unavailable"):
        operations[action]()
    assert [row.id for row in repo.list_all()] == [draft.id]
    assert repo.get(draft.id) == draft
    assert repo.get_active_id() == previous_active
    assert {row.id for row in AuditRepo(db).query()} == {row.id for row in previous_audit}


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
    old = AmoebaBoardVersionRepo(first)
    legacy = _version(old, user)
    old.set_active(legacy.id, actor="editor", supported_sdk_version=1)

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
    assert AmoebaBoardVersionRepo(second).get_active() == legacy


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
        "frame", "v3-frame", actor="editor", expected_version_id=frame.id, rollback=True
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
    assert custom.published_version_id is not None
    version = repo.get_version("retail", custom.published_version_id)
    assert version is not None and version.config == {
        "template": "custom",
        "heading": "",
        "metrics": [],
        "blocks": [],
    }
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
        assert conn.execute("SELECT version FROM _schema_version").fetchone()[0] == 41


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
