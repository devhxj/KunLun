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
from octop.infra.db.repos.audit import AuditRepo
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
        assert conn.execute("SELECT version FROM _schema_version").fetchone()[0] == 39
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
    assert migrate._current_version(second) == 39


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
