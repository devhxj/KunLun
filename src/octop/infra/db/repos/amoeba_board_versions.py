"""Immutable Amoeba board snapshots and the published version pointer."""

from __future__ import annotations

import json
from dataclasses import dataclass, fields
from typing import Any, Self

from octop.infra.db.pool import DatabasePool
from octop.infra.db.repos._base import DbRow, bool_int, map_rows, now_ts, partial_updates
from octop.infra.db.repos.audit import AuditRepo
from octop.infra.utils.ulid import new_ulid

_ACTIVE_KEY = "amoeba.board_version"
# PostgreSQL transaction locks use an application-defined key. This lock covers
# the pointer even when the settings row does not exist yet.
_ACTIVE_LOCK = 0x414D4F454241
_META_COLUMNS = (
    "board_version_id AS id, name, note, source_sha256, sdk_version, created_by, "
    "created_at, archived"
)
_DETAIL_COLUMNS = f"{_META_COLUMNS}, source"


class BoardVersionNotFound(Exception):
    pass


class ActiveBoardVersionArchive(Exception):
    pass


class ArchivedBoardVersionPublish(Exception):
    pass


class UnsupportedBoardSdkVersion(Exception):
    pass


@dataclass(frozen=True)
class BoardVersionMetaRow:
    id: str
    name: str
    note: str
    source_sha256: str
    sdk_version: int
    created_by: int | None
    created_at: int
    archived: bool

    @classmethod
    def from_row(cls, row: DbRow) -> Self:
        values = {field.name: row[field.name] for field in fields(cls)}
        values["archived"] = bool(values["archived"])
        return cls(**values)


@dataclass(frozen=True)
class BoardVersionRow(BoardVersionMetaRow):
    source: str


class AmoebaBoardVersionRepo:
    def __init__(self, db: DatabasePool) -> None:
        self._db = db

    @staticmethod
    def _get(conn: Any, version_id: str) -> BoardVersionRow | None:
        row = conn.execute(
            f"SELECT {_DETAIL_COLUMNS} FROM amoeba_board_versions WHERE board_version_id = ?",
            (version_id,),
        ).fetchone()
        return BoardVersionRow.from_row(row) if row is not None else None

    @staticmethod
    def _active_id(conn: Any) -> str | None:
        row = conn.execute("SELECT value FROM settings WHERE key = ?", (_ACTIVE_KEY,)).fetchone()
        return str(row["value"]) if row is not None else None

    def _lock_active(self, conn: Any) -> None:
        if self._db.dialect == "postgresql":
            conn.execute("SELECT pg_advisory_xact_lock(?)", (_ACTIVE_LOCK,))

    @staticmethod
    def _audit(
        conn: Any,
        actor: str,
        action: str,
        version: BoardVersionRow | None,
        previous_active_id: str | None,
        active_id: str | None,
    ) -> None:
        AuditRepo.write_in_transaction(
            conn,
            actor=actor,
            action=f"amoeba.board_version.{action}",
            target=version.id if version is not None else None,
            payload=json.dumps(
                {
                    "version_id": version.id if version is not None else None,
                    "source_sha256": version.source_sha256 if version is not None else None,
                    "previous_active_id": previous_active_id,
                    "active_id": active_id,
                }
            ),
        )

    def get(self, version_id: str) -> BoardVersionRow | None:
        with self._db.connect() as conn:
            return self._get(conn, version_id)

    def list_all(self) -> list[BoardVersionMetaRow]:
        return self.list_with_active()[0]

    def list_with_active(self) -> tuple[list[BoardVersionMetaRow], str | None]:
        with self._db.connect() as conn:
            rows = conn.execute(
                f"SELECT {_META_COLUMNS}, active.active_id "
                "FROM (SELECT (SELECT value FROM settings WHERE key = ?) AS active_id) active "
                "LEFT JOIN amoeba_board_versions ON TRUE "
                "ORDER BY created_at DESC, amoeba_board_versions.id DESC",
                (_ACTIVE_KEY,),
            ).fetchall()
        versions = map_rows(
            [row for row in rows if row["id"] is not None],
            BoardVersionMetaRow,
        )
        return versions, rows[0]["active_id"]

    def get_active_id(self) -> str | None:
        with self._db.connect() as conn:
            return self._active_id(conn)

    def get_active(self) -> BoardVersionRow | None:
        with self._db.connect() as conn:
            row = conn.execute(
                f"SELECT {_DETAIL_COLUMNS} FROM amoeba_board_versions "
                "WHERE board_version_id = (SELECT value FROM settings WHERE key = ?) "
                "AND archived = 0",
                (_ACTIVE_KEY,),
            ).fetchone()
        return BoardVersionRow.from_row(row) if row is not None else None

    def sync_bundled(
        self,
        *,
        family: str,
        name: str,
        source: str,
        source_sha256: str,
        sdk_version: int,
        preserve_existing: bool = False,
    ) -> None:
        """Replace snapshots of one bundled family, carrying its publication and metadata."""
        prefix = f"{family}-"
        version_id = f"{prefix}{source_sha256[:24]}"
        with self._db.transaction() as conn:
            self._lock_active(conn)
            active_id = self._active_id(conn)
            previous = conn.execute(
                "SELECT name, note, archived FROM amoeba_board_versions "
                "WHERE created_by IS NULL AND board_version_id = ? || substr(source_sha256, 1, 24) "
                "ORDER BY CASE WHEN board_version_id = ? THEN 0 ELSE 1 END, created_at DESC, id DESC "
                "LIMIT 1",
                (prefix, active_id),
            ).fetchone()
            if preserve_existing and previous is not None:
                return
            conn.execute(
                "INSERT INTO amoeba_board_versions "
                "(board_version_id, name, note, source, source_sha256, sdk_version, created_at, archived) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(board_version_id) DO NOTHING",
                (
                    version_id,
                    previous["name"] if previous else name,
                    previous["note"] if previous else "",
                    source,
                    source_sha256,
                    sdk_version,
                    now_ts(),
                    previous["archived"] if previous else 0,
                ),
            )
            retired = conn.execute(
                "DELETE FROM amoeba_board_versions WHERE created_by IS NULL "
                "AND board_version_id = ? || substr(source_sha256, 1, 24) "
                "AND board_version_id <> ? RETURNING board_version_id",
                (prefix, version_id),
            ).fetchall()
            if any(row["board_version_id"] == active_id for row in retired):
                conn.execute(
                    "UPDATE amoeba_board_versions SET archived = 0 WHERE board_version_id = ?",
                    (version_id,),
                )
                conn.execute(
                    "UPDATE settings SET value = ? WHERE key = ?", (version_id, _ACTIVE_KEY)
                )
                self._audit(
                    conn, "system", "publish", self._get(conn, version_id), active_id, version_id
                )

    def create(
        self,
        *,
        name: str,
        note: str,
        source: str,
        source_sha256: str,
        sdk_version: int,
        created_by: int,
        actor: str,
    ) -> BoardVersionRow:
        with self._db.transaction() as conn:
            self._lock_active(conn)
            row = conn.execute(
                "INSERT INTO amoeba_board_versions "
                "(board_version_id, name, note, source, source_sha256, sdk_version, created_by, "
                f"created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING {_DETAIL_COLUMNS}",
                (new_ulid(), name, note, source, source_sha256, sdk_version, created_by, now_ts()),
            ).fetchone()
            version = BoardVersionRow.from_row(row)
            active_id = self._active_id(conn)
            self._audit(conn, actor, "create", version, active_id, active_id)
        return version

    def update_meta(
        self,
        version_id: str,
        *,
        actor: str,
        name: str | None = None,
        note: str | None = None,
        archived: bool | None = None,
    ) -> BoardVersionRow:
        with self._db.transaction() as conn:
            self._lock_active(conn)
            version = self._get(conn, version_id)
            if version is None:
                raise BoardVersionNotFound(version_id)
            active_id = self._active_id(conn)
            if archived and active_id == version_id:
                raise ActiveBoardVersionArchive(version_id)
            clauses, params = partial_updates(
                [
                    ("name", name if name != version.name else None),
                    ("note", note if note != version.note else None),
                    (
                        "archived",
                        bool_int(archived)
                        if archived is not None and archived != version.archived
                        else None,
                    ),
                ]
            )
            if not clauses:
                return version
            previous_archived = version.archived
            row = conn.execute(
                f"UPDATE amoeba_board_versions SET {', '.join(clauses)} WHERE board_version_id = ? "
                f"RETURNING {_DETAIL_COLUMNS}",
                (*params, version_id),
            ).fetchone()
            version = BoardVersionRow.from_row(row)
            action = "update"
            if previous_archived != version.archived:
                action = "archive" if version.archived else "unarchive"
            self._audit(conn, actor, action, version, active_id, active_id)
        return version

    def set_active(
        self, version_id: str | None, *, actor: str, supported_sdk_version: int
    ) -> BoardVersionRow | None:
        with self._db.transaction() as conn:
            self._lock_active(conn)
            previous_id = self._active_id(conn)
            if version_id is None:
                if previous_id is not None:
                    previous = self._get(conn, previous_id)
                    conn.execute("DELETE FROM settings WHERE key = ?", (_ACTIVE_KEY,))
                    self._audit(conn, actor, "rollback", previous, previous_id, None)
                return None
            version = self._get(conn, version_id)
            if version is None:
                raise BoardVersionNotFound(version_id)
            if version.archived:
                raise ArchivedBoardVersionPublish(version_id)
            if version.sdk_version != supported_sdk_version:
                raise UnsupportedBoardSdkVersion(version.sdk_version)
            if previous_id != version_id:
                conn.execute(
                    "INSERT INTO settings(key, value) VALUES (?, ?) "
                    "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    (_ACTIVE_KEY, version_id),
                )
                self._audit(conn, actor, "publish", version, previous_id, version_id)
        return version
