"""Stored Amoeba V3 design objects, versions, and management settings."""

from __future__ import annotations

import json
from collections.abc import Callable, Sequence
from dataclasses import asdict, dataclass
from typing import Any, Literal, cast

from octop.infra.db.pool import DatabasePool
from octop.infra.db.repos._base import DbRow, now_ts, partial_updates
from octop.infra.db.repos.audit import AuditRepo
from octop.infra.db.repos.users import UserRow
from octop.infra.utils.ulid import new_ulid

_OBJECT_COLUMNS = (
    "object.object_id, object.name, object.icon, object.position, object.enabled, object.view_scope, "
    "pointer.version_id AS published_version_id, object.publication_generation"
)
_OBJECT_FROM = """
FROM amoeba_design_objects object
LEFT JOIN amoeba_design_publications pointer ON pointer.object_id = object.object_id
"""
_OBJECT_QUERY = f"SELECT {_OBJECT_COLUMNS} {_OBJECT_FROM}"
_EMPTY_TAB = """
object.object_id <> 'frame' AND object.publication_generation = 0
AND pointer.version_id IS NULL
AND NOT EXISTS (
    SELECT 1 FROM amoeba_design_versions version WHERE version.object_id = object.object_id
)
"""
_VERSION_COLUMNS = (
    "version_id, object_id, base_version_id, name AS version_name, config, "
    "created_by, created_at, published, revision, base_generation, base_active_id"
)
type DesignAuthorization = Callable[[str, list[str], bool], bool]
type GrantAccess = Literal["view", "edit"]
type ViewScope = Literal["all", "selected"]
type ExpectedGrants = (
    tuple[Sequence[str], Sequence[int]] | tuple[Sequence[str], Sequence[int], Sequence[int]]
)


class DesignNotFound(Exception):
    pass


class DesignConflict(Exception):
    def __init__(self, subject: str, **details: Any) -> None:
        super().__init__(subject)
        self.details = details


class DesignForbidden(Exception):
    pass


class DesignTabInUse(Exception):
    pass


@dataclass(frozen=True)
class DesignObject:
    id: str
    name: str
    position: int
    enabled: bool
    published_version_id: str | None
    view_scope: ViewScope = "all"
    publication_generation: int = 0
    icon: str | None = None

    @classmethod
    def from_row(cls, row: DbRow) -> DesignObject:
        return cls(
            row["object_id"],
            row["name"],
            row["position"],
            bool(row["enabled"]),
            row["published_version_id"],
            row["view_scope"],
            int(row["publication_generation"]),
            row["icon"],
        )


@dataclass(frozen=True)
class DesignVersion:
    id: str
    object_id: str
    base_version_id: str | None
    name: str
    config: dict[str, Any]
    created_by: int | None
    created_at: int
    published: bool
    revision: int = 0
    base_generation: int | None = None
    base_active_id: str | None = None

    @classmethod
    def from_row(cls, row: DbRow) -> DesignVersion:
        return cls(
            row["version_id"],
            row["object_id"],
            row["base_version_id"],
            row["version_name"],
            json.loads(row["config"]),
            row["created_by"],
            row["created_at"],
            bool(row["published"]),
            int(row["revision"]),
            row["base_generation"],
            row["base_active_id"],
        )


@dataclass(frozen=True)
class DesignGrant:
    role_id: str | None
    user_id: int | None
    department_id: int | None = None
    access: GrantAccess = "edit"


class AmoebaDesignRepo:
    def __init__(self, db: DatabasePool) -> None:
        self._db = db

    @staticmethod
    def _audit(conn: Any, actor: str, action: str, target: str, **payload: Any) -> None:
        AuditRepo.write_in_transaction(
            conn,
            actor=actor,
            action=f"amoeba.design.{action}",
            target=target,
            payload=json.dumps(payload, ensure_ascii=False),
        )

    @staticmethod
    def _get_object(conn: Any, object_id: str) -> DesignObject | None:
        row = conn.execute(_OBJECT_QUERY + " WHERE object.object_id = ?", (object_id,)).fetchone()
        return DesignObject.from_row(row) if row is not None else None

    def _require_locked_object(self, conn: Any, object_id: str) -> DesignObject:
        # Match SQLite's write lock with a per-object lock on PostgreSQL.
        if self._db.dialect == "postgresql":
            conn.execute(
                "SELECT object_id FROM amoeba_design_objects WHERE object_id = ? FOR UPDATE",
                (object_id,),
            ).fetchone()
        row = self._get_object(conn, object_id)
        if row is None:
            raise DesignNotFound(object_id)
        return row

    def _require_grant(
        self,
        conn: Any,
        object_id: str,
        user_id: int | None,
        authorize: DesignAuthorization | None,
    ) -> None:
        if user_id is None:
            return
        lock = " FOR SHARE" if self._db.dialect == "postgresql" else ""
        user_row = conn.execute("SELECT * FROM users WHERE id = ?" + lock, (user_id,)).fetchone()
        if user_row is None or user_row["disabled"]:
            raise DesignForbidden(object_id)
        user = UserRow.from_row(user_row)
        has_grant = "edit" in self._matching_access(conn, object_id, user_id)
        if not (authorize(user.role, user.permissions, has_grant) if authorize else has_grant):
            raise DesignForbidden(object_id)

    @staticmethod
    def _matching_access(conn: Any, object_id: str, user_id: int) -> set[GrantAccess]:
        rows = conn.execute(
            "SELECT DISTINCT grant_row.access FROM amoeba_design_grants grant_row "
            "JOIN users account ON account.id = ? AND account.disabled = 0 "
            "WHERE grant_row.object_id = ? AND (grant_row.user_id = account.id "
            "OR grant_row.role_id = account.role OR EXISTS ("
            "SELECT 1 FROM user_departments membership WHERE membership.user_id = account.id "
            "AND membership.department_id = grant_row.department_id))",
            (user_id, object_id),
        )
        return {row["access"] for row in rows}

    def matching_grant_access(self, object_id: str, user_id: int) -> set[GrantAccess]:
        with self._db.connect() as conn:
            return self._matching_access(conn, object_id, user_id)

    def get_object(self, object_id: str) -> DesignObject | None:
        with self._db.connect() as conn:
            return self._get_object(conn, object_id)

    def list_objects(self) -> list[DesignObject]:
        with self._db.connect() as conn:
            rows = conn.execute(_OBJECT_QUERY + " ORDER BY object.position, object.object_id")
            return [DesignObject.from_row(row) for row in rows]

    def empty_tab_ids(self) -> set[str]:
        with self._db.connect() as conn:
            rows = conn.execute(f"SELECT object.object_id {_OBJECT_FROM} WHERE {_EMPTY_TAB}")
            return {row["object_id"] for row in rows}

    def list_published(self) -> list[tuple[DesignObject, DesignVersion | None]]:
        order = " ORDER BY object.position, object.object_id"
        with self._db.connect() as conn:
            rows = conn.execute(
                f"SELECT {_OBJECT_COLUMNS}, v.version_id, v.base_version_id, v.name AS version_name, "
                f"v.config, v.created_by, v.created_at, v.published, v.revision, "
                f"v.base_generation, v.base_active_id {_OBJECT_FROM} "
                "LEFT JOIN amoeba_design_versions v ON v.version_id = pointer.version_id" + order
            )
            return [
                (
                    DesignObject.from_row(row),
                    DesignVersion.from_row(row) if row["version_id"] else None,
                )
                for row in rows
            ]

    @staticmethod
    def _get_version(
        conn: Any, object_id: str, version_id: str, user_id: int | None = None
    ) -> DesignVersion | None:
        sql = (
            f"SELECT {_VERSION_COLUMNS} FROM amoeba_design_versions "
            "WHERE object_id = ? AND version_id = ?"
        )
        params: tuple[str | int, ...] = (object_id, version_id)
        if user_id is not None:
            sql += " AND (published = 1 OR created_by = ?)"
            params += (user_id,)
        row = conn.execute(sql, params).fetchone()
        return DesignVersion.from_row(row) if row is not None else None

    def get_version(
        self,
        object_id: str,
        version_id: str,
        *,
        grant_user_id: int | None = None,
        authorize: DesignAuthorization | None = None,
    ) -> DesignVersion | None:
        connection = self._db.transaction if grant_user_id is not None else self._db.connect
        with connection() as conn:
            if grant_user_id is not None:
                self._require_locked_object(conn, object_id)
                self._require_grant(conn, object_id, grant_user_id, authorize)
            return self._get_version(conn, object_id, version_id, grant_user_id)

    def bind_expert_thread(
        self,
        object_id: str,
        version_id: str,
        thread_id: str,
        *,
        grant_user_id: int,
        authorize: DesignAuthorization,
    ) -> None:
        key = f"amoeba.design_expert_thread.{thread_id}"
        with self._db.transaction() as conn:
            self._require_locked_object(conn, object_id)
            self._require_grant(conn, object_id, grant_user_id, authorize)
            version = self._get_version(conn, object_id, version_id, grant_user_id)
            if version is None:
                raise DesignNotFound(version_id)
            if version.published:
                raise DesignConflict(version_id)
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING",
                (key, version_id),
            )
            row = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
            if row is None or row["value"] != version_id:
                raise DesignConflict(version_id)

    @staticmethod
    def _thread_draft_id(conn: Any, thread_id: str) -> str | None:
        row = conn.execute(
            "SELECT value FROM settings WHERE key = ?",
            (f"amoeba.design_expert_thread.{thread_id}",),
        ).fetchone()
        return str(row["value"]) if row is not None else None

    def expert_thread_draft_id(self, thread_id: str) -> str | None:
        with self._db.connect() as conn:
            return self._thread_draft_id(conn, thread_id)

    def version_target(self, version_id: str) -> str | None:
        with self._db.connect() as conn:
            row = conn.execute(
                "SELECT object_id FROM amoeba_design_versions WHERE version_id = ?",
                (version_id,),
            ).fetchone()
        return str(row["object_id"]) if row is not None else None

    @staticmethod
    def _list_versions(
        conn: Any, object_id: str, user_id: int | None = None
    ) -> list[DesignVersion]:
        sql = f"SELECT {_VERSION_COLUMNS} FROM amoeba_design_versions WHERE object_id = ?"
        params: tuple[str | int, ...] = (object_id,)
        if user_id is not None:
            sql += " AND (published = 1 OR created_by = ?)"
            params += (user_id,)
        rows = conn.execute(sql + " ORDER BY id DESC", params)
        return [DesignVersion.from_row(row) for row in rows]

    def list_versions(self, object_id: str) -> list[DesignVersion]:
        with self._db.connect() as conn:
            return self._list_versions(conn, object_id)

    def list_history(
        self,
        object_id: str,
        *,
        grant_user_id: int | None = None,
        authorize: DesignAuthorization | None = None,
    ) -> tuple[list[DesignVersion], DesignObject]:
        with self._db.transaction() as conn:
            subject = self._require_locked_object(conn, object_id)
            self._require_grant(conn, object_id, grant_user_id, authorize)
            return self._list_versions(conn, object_id, grant_user_id), subject

    def save_draft(
        self,
        object_id: str,
        *,
        base_version_id: str | None,
        name: str,
        config: dict[str, Any],
        created_by: int,
        actor: str,
        grant_user_id: int | None = None,
        authorize: DesignAuthorization | None = None,
        expected_generation: int | None = None,
    ) -> DesignVersion:
        with self._db.transaction() as conn:
            subject = self._require_locked_object(conn, object_id)
            self._require_grant(conn, object_id, grant_user_id, authorize)
            if (
                base_version_id is not None
                and self._get_version(conn, object_id, base_version_id, grant_user_id) is None
            ):
                raise DesignNotFound(base_version_id)
            if (
                expected_generation is not None
                and expected_generation != subject.publication_generation
            ):
                raise DesignConflict(object_id, current_generation=subject.publication_generation)
            if expected_generation is None and base_version_id != subject.published_version_id:
                raise DesignConflict(object_id)
            row = conn.execute(
                "INSERT INTO amoeba_design_versions "
                "(version_id, object_id, base_version_id, name, config, created_by, created_at, base_generation, base_active_id) "
                f"VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING {_VERSION_COLUMNS}",
                (
                    new_ulid(),
                    object_id,
                    base_version_id,
                    name,
                    json.dumps(config, ensure_ascii=False),
                    created_by,
                    now_ts(),
                    subject.publication_generation,
                    subject.published_version_id,
                ),
            ).fetchone()
            version = DesignVersion.from_row(row)
            self._audit(
                conn,
                actor,
                "draft",
                object_id,
                version_id=version.id,
                base_version_id=base_version_id,
            )
            return version

    def update_draft(
        self,
        object_id: str,
        version_id: str,
        *,
        base_version_id: str | None,
        config: dict[str, Any],
        expected_config: dict[str, Any],
        config_defaults: dict[str, Any],
        actor: str,
        grant_user_id: int,
        authorize: DesignAuthorization,
    ) -> DesignVersion:
        with self._db.transaction() as conn:
            subject = self._require_locked_object(conn, object_id)
            self._require_grant(conn, object_id, grant_user_id, authorize)
            version = self._get_version(conn, object_id, version_id, grant_user_id)
            if version is None:
                raise DesignNotFound(version_id)
            if (
                version.config.get("schemaVersion") is not None
                or config.get("schemaVersion") is not None
            ):
                raise DesignConflict(
                    version_id,
                    reason="structured_edits_required",
                    current_revision=version.revision,
                )
            if (
                version.published
                or version.base_version_id != base_version_id
                or (
                    version.base_generation is None
                    and subject.published_version_id != base_version_id
                )
                or (
                    version.base_generation is not None
                    and (
                        subject.publication_generation != version.base_generation
                        or subject.published_version_id != version.base_active_id
                    )
                )
                or (config_defaults | version.config) != (config_defaults | expected_config)
            ):
                raise DesignConflict(version_id)
            if version.config == config:
                return version
            row = conn.execute(
                "UPDATE amoeba_design_versions SET config = ?, revision = revision + 1 "
                f"WHERE object_id = ? AND version_id = ? AND published = 0 RETURNING {_VERSION_COLUMNS}",
                (json.dumps(config, ensure_ascii=False), object_id, version_id),
            ).fetchone()
            if row is None:
                raise DesignConflict(version_id)
            self._audit(
                conn,
                actor,
                "update_draft",
                object_id,
                version_id=version_id,
                base_version_id=base_version_id,
            )
            return DesignVersion.from_row(row)

    @staticmethod
    def _receipt(
        conn: Any, key: tuple[int, str, str, str], request_hash: str
    ) -> DesignVersion | None:
        row = conn.execute(
            "SELECT request_hash, result FROM amoeba_design_operation_receipts "
            "WHERE user_id = ? AND object_id = ? AND version_id = ? AND operation_id = ?",
            key,
        ).fetchone()
        if row is None:
            return None
        if row["request_hash"] != request_hash:
            raise DesignConflict(key[2], reason="operation_id_reused")
        saved = json.loads(row["result"])
        return DesignVersion(**saved.get("version", saved))

    @staticmethod
    def _write_receipt(
        conn: Any,
        key: tuple[int, str, str, str],
        request_hash: str,
        result: DesignVersion,
        *,
        previous_config: dict[str, Any] | None = None,
    ) -> None:
        receipt: dict[str, Any] = {"version": asdict(result)}
        if previous_config is not None:
            receipt["previous_config"] = previous_config
        conn.execute(
            "INSERT INTO amoeba_design_operation_receipts "
            "(user_id, object_id, version_id, operation_id, request_hash, result) VALUES (?, ?, ?, ?, ?, ?)",
            (*key, request_hash, json.dumps(receipt, ensure_ascii=False)),
        )

    def operation_receipt(
        self,
        object_id: str,
        version_id: str,
        *,
        user_id: int,
        operation_id: str,
        request_hash: str,
        authorize: DesignAuthorization,
        thread_id: str | None = None,
    ) -> DesignVersion | None:
        with self._db.transaction() as conn:
            self._require_locked_object(conn, object_id)
            self._require_grant(conn, object_id, user_id, authorize)
            if thread_id is not None:
                self._require_edit_thread(conn, thread_id, version_id, user_id)
            return self._receipt(conn, (user_id, object_id, version_id, operation_id), request_hash)

    def _require_edit_thread(
        self, conn: Any, thread_id: str, version_id: str, user_id: int
    ) -> None:
        if self._thread_draft_id(conn, thread_id) != version_id:
            raise DesignConflict(version_id, reason="conversation_binding_changed")
        lock = " FOR SHARE" if self._db.dialect == "postgresql" else ""
        thread = conn.execute(
            "SELECT user_id, channel_type, conversation_mode FROM threads WHERE thread_id = ?"
            + lock,
            (thread_id,),
        ).fetchone()
        if (
            thread is None
            or thread["user_id"] != user_id
            or thread["channel_type"] != "dashboard"
            or thread["conversation_mode"] in ("ask", "plan")
        ):
            raise DesignForbidden(thread_id)

    @staticmethod
    def _replace_draft_config(
        conn: Any, version: DesignVersion, config: dict[str, Any]
    ) -> DesignVersion:
        row = conn.execute(
            "UPDATE amoeba_design_versions SET config = ?, revision = revision + 1 "
            f"WHERE object_id = ? AND version_id = ? AND published = 0 RETURNING {_VERSION_COLUMNS}",
            (json.dumps(config, ensure_ascii=False), version.object_id, version.id),
        ).fetchone()
        if row is None:
            raise DesignConflict(version.id)
        return DesignVersion.from_row(row)

    def apply_edits(
        self,
        object_id: str,
        version_id: str,
        *,
        config: dict[str, Any],
        expected_revision: int,
        operation_id: str,
        request_hash: str,
        actor: str,
        user_id: int,
        authorize: DesignAuthorization,
        thread_id: str | None = None,
    ) -> DesignVersion:
        key = (user_id, object_id, version_id, operation_id)
        with self._db.transaction() as conn:
            self._require_locked_object(conn, object_id)
            self._require_grant(conn, object_id, user_id, authorize)
            if thread_id is not None:
                self._require_edit_thread(conn, thread_id, version_id, user_id)
            receipt = self._receipt(conn, key, request_hash)
            if receipt is not None:
                return receipt
            version = self._get_version(conn, object_id, version_id, user_id)
            if version is None:
                raise DesignNotFound(version_id)
            if version.published or version.revision != expected_revision:
                raise DesignConflict(version_id, current_revision=version.revision)
            previous = None
            if config != version.config:
                previous = version.config
                version = self._replace_draft_config(conn, version, config)
                self._audit(
                    conn,
                    actor,
                    "apply_edits",
                    object_id,
                    version_id=version_id,
                    revision=version.revision,
                    operation_id=operation_id,
                )
            self._write_receipt(conn, key, request_hash, version, previous_config=previous)
            return version

    def undo_edit(
        self,
        object_id: str,
        version_id: str,
        *,
        expected_revision: int,
        operation_id: str,
        edit_operation_id: str,
        request_hash: str,
        actor: str,
        user_id: int,
        authorize: DesignAuthorization,
        thread_id: str | None = None,
    ) -> DesignVersion:
        key = (user_id, object_id, version_id, operation_id)
        with self._db.transaction() as conn:
            self._require_locked_object(conn, object_id)
            self._require_grant(conn, object_id, user_id, authorize)
            if thread_id is not None:
                self._require_edit_thread(conn, thread_id, version_id, user_id)
            replay = self._receipt(conn, key, request_hash)
            if replay is not None:
                return replay
            version = self._get_version(conn, object_id, version_id, user_id)
            if version is None:
                raise DesignNotFound(version_id)
            if version.published or version.revision != expected_revision:
                raise DesignConflict(version_id, current_revision=version.revision)
            row = conn.execute(
                "SELECT result FROM amoeba_design_operation_receipts "
                "WHERE user_id = ? AND object_id = ? AND version_id = ? AND operation_id = ?",
                (user_id, object_id, version_id, edit_operation_id),
            ).fetchone()
            receipt = json.loads(row["result"]) if row is not None else {}
            previous = receipt.get("previous_config")
            if not isinstance(previous, dict):
                raise DesignConflict(
                    version_id,
                    reason="edit_not_undoable",
                    current_revision=version.revision,
                )
            if receipt["version"]["revision"] != version.revision:
                raise DesignConflict(
                    version_id,
                    reason="edit_superseded",
                    current_revision=version.revision,
                )
            version = self._replace_draft_config(conn, version, previous)
            self._audit(
                conn,
                actor,
                "undo_edit",
                object_id,
                version_id=version_id,
                revision=version.revision,
                operation_id=operation_id,
                undone_operation_id=edit_operation_id,
            )
            self._write_receipt(conn, key, request_hash, version)
            return version

    def publish(
        self,
        object_id: str,
        version_id: str,
        *,
        actor: str,
        expected_version_id: str | None,
        expected_config: dict[str, Any] | None = None,
        config_defaults: dict[str, Any] | None = None,
        rollback: bool = False,
        grant_user_id: int | None = None,
        authorize: DesignAuthorization | None = None,
        expected_revision: int | None = None,
        expected_generation: int | None = None,
        operation_id: str | None = None,
        request_hash: str = "",
    ) -> DesignVersion:
        with self._db.transaction() as conn:
            subject = self._require_locked_object(conn, object_id)
            self._require_grant(conn, object_id, grant_user_id, authorize)
            key = (
                (grant_user_id, object_id, version_id, operation_id)
                if grant_user_id is not None and operation_id is not None
                else None
            )
            if key is not None:
                replay = self._receipt(conn, key, request_hash)
                if replay is not None:
                    return replay
            version = self._get_version(conn, object_id, version_id, grant_user_id)
            if version is None:
                raise DesignNotFound(version_id)
            current_id = subject.published_version_id
            generation = subject.publication_generation
            if (
                current_id != expected_version_id
                or (expected_generation is not None and expected_generation != generation)
                or (expected_generation is None and (generation != 0 or version.revision != 0))
            ):
                raise DesignConflict(
                    object_id, current_generation=generation, current_active_id=current_id
                )
            if (expected_revision is not None and expected_revision != version.revision) or (
                not rollback and expected_generation is not None and expected_revision is None
            ):
                raise DesignConflict(version_id, current_revision=version.revision)
            defaults = config_defaults or {}
            if expected_config is not None and (defaults | version.config) != (
                defaults | expected_config
            ):
                raise DesignConflict(version_id)
            if current_id == version_id:
                if key is not None:
                    self._write_receipt(conn, key, request_hash, version)
                return version
            if rollback and not version.published:
                raise DesignConflict(version_id)
            if not rollback and (
                version.published
                or (
                    version.base_generation is not None
                    and (
                        version.base_generation != generation
                        or version.base_active_id != current_id
                    )
                )
                or (
                    version.base_generation is None
                    and (generation != 0 or version.base_version_id != current_id)
                )
            ):
                raise DesignConflict(version_id)
            if current_id is None:
                cursor = conn.execute(
                    "INSERT INTO amoeba_design_publications (object_id, version_id) "
                    "VALUES (?, ?) ON CONFLICT (object_id) DO NOTHING",
                    (object_id, version_id),
                )
            else:
                cursor = conn.execute(
                    "UPDATE amoeba_design_publications SET version_id = ? "
                    "WHERE object_id = ? AND version_id = ?",
                    (version_id, object_id, current_id),
                )
            if cursor.rowcount != 1:
                raise DesignConflict(object_id)
            conn.execute(
                "UPDATE amoeba_design_objects SET publication_generation = publication_generation + 1 "
                "WHERE object_id = ?",
                (object_id,),
            )
            row = conn.execute(
                "UPDATE amoeba_design_versions SET published = 1 "
                f"WHERE version_id = ? RETURNING {_VERSION_COLUMNS}",
                (version_id,),
            ).fetchone()
            self._audit(
                conn,
                actor,
                "rollback" if rollback else "publish",
                object_id,
                previous_version_id=current_id,
                version_id=version_id,
            )
            result = DesignVersion.from_row(row)
            if key is not None:
                self._write_receipt(conn, key, request_hash, result)
            return result

    def create_tab(
        self,
        object_id: str,
        *,
        name: str,
        icon: str | None = None,
        actor: str,
        grant_user_id: int | None = None,
        authorize: DesignAuthorization | None = None,
    ) -> DesignObject:
        with self._db.transaction() as conn:
            self._require_locked_object(conn, "frame")
            self._require_grant(conn, "frame", grant_user_id, authorize)
            row = conn.execute(
                "INSERT INTO amoeba_design_objects (object_id, name, icon, position, enabled) "
                "SELECT ?, ?, ?, COALESCE(MAX(position), -1) + 1, 0 FROM amoeba_design_objects "
                "WHERE object_id <> 'frame' ON CONFLICT (object_id) DO NOTHING "
                "RETURNING object_id, name, position, enabled",
                (object_id, name, icon),
            ).fetchone()
            if row is None:
                raise DesignConflict(object_id)
            self._audit(
                conn,
                actor,
                "create_tab",
                object_id,
                name=name,
                position=row["position"],
                enabled=False,
            )
            return DesignObject(object_id, name, row["position"], False, None, icon=icon)

    def update_tab(
        self,
        object_id: str,
        *,
        actor: str,
        name: str | None = None,
        icon: str | None = None,
        position: int | None = None,
        enabled: bool | None = None,
        view_scope: ViewScope | None = None,
        grant_user_id: int | None = None,
        authorize: DesignAuthorization | None = None,
    ) -> DesignObject:
        if object_id == "frame":
            raise DesignNotFound(object_id)
        with self._db.transaction() as conn:
            if position is not None:
                self._require_locked_object(conn, "frame")
            before = self._require_locked_object(conn, object_id)
            self._require_grant(conn, object_id, grant_user_id, authorize)
            changes = {
                field: value
                for field, value in (
                    ("name", name),
                    ("icon", icon),
                    ("position", position),
                    ("enabled", enabled),
                    ("view_scope", view_scope),
                )
                if value is not None and value != getattr(before, field)
            }
            if not changes:
                return before
            clauses, params = partial_updates(
                [
                    (field, int(value) if isinstance(value, bool) else value)
                    for field, value in changes.items()
                ]
            )
            conn.execute(
                f"UPDATE amoeba_design_objects SET {', '.join(clauses)} WHERE object_id = ?",
                (*params, object_id),
            )
            self._audit(
                conn,
                actor,
                "update_tab",
                object_id,
                previous={field: getattr(before, field) for field in changes},
                changes=changes,
            )
            return cast(DesignObject, self._get_object(conn, object_id))

    def delete_tab(
        self,
        object_id: str,
        *,
        actor: str,
        grant_user_id: int,
        authorize: DesignAuthorization,
    ) -> None:
        if object_id == "frame":
            raise DesignNotFound(object_id)
        with self._db.transaction() as conn:
            self._require_locked_object(conn, "frame")
            self._require_locked_object(conn, object_id)
            self._require_grant(conn, object_id, grant_user_id, authorize)
            row = conn.execute(
                f"SELECT 1 {_OBJECT_FROM} WHERE object.object_id = ? AND {_EMPTY_TAB}",
                (object_id,),
            ).fetchone()
            if row is None:
                raise DesignTabInUse(object_id)
            conn.execute("DELETE FROM amoeba_design_grants WHERE object_id = ?", (object_id,))
            conn.execute("DELETE FROM amoeba_design_objects WHERE object_id = ?", (object_id,))
            self._audit(conn, actor, "delete_tab", object_id)

    def reorder_tabs(
        self,
        ids: Sequence[str],
        *,
        actor: str,
        expected_ids: Sequence[str] | None = None,
        grant_user_id: int | None = None,
        authorize: DesignAuthorization | None = None,
    ) -> list[DesignObject]:
        with self._db.transaction() as conn:
            self._require_locked_object(conn, "frame")
            self._require_grant(conn, "frame", grant_user_id, authorize)
            rows = conn.execute(
                _OBJECT_QUERY
                + " WHERE object.object_id <> 'frame' ORDER BY object.position, object.object_id"
            )
            before = {row["object_id"]: DesignObject.from_row(row) for row in rows}
            if expected_ids is not None and list(expected_ids) != list(before):
                raise DesignConflict("order")
            if len(ids) != len(before) or before.keys() != set(ids):
                raise DesignConflict("order")
            positions = [
                (position, object_id)
                for position, object_id in enumerate(ids)
                if before[object_id].position != position
            ]
            if positions:
                conn.executemany(
                    "UPDATE amoeba_design_objects SET position = ? WHERE object_id = ?",
                    positions,
                )
                self._audit(conn, actor, "reorder", "frame", previous=list(before), order=list(ids))
            rows = conn.execute(
                _OBJECT_QUERY
                + " WHERE object.object_id <> 'frame' ORDER BY object.position, object.object_id"
            )
            return [DesignObject.from_row(row) for row in rows]

    @staticmethod
    def _list_grants(conn: Any, object_id: str, access: GrantAccess) -> list[DesignGrant]:
        rows = conn.execute(
            "SELECT role_id, user_id, department_id FROM amoeba_design_grants "
            "WHERE object_id = ? AND access = ? ORDER BY id",
            (object_id, access),
        )
        return [
            DesignGrant(row["role_id"], row["user_id"], row["department_id"], access)
            for row in rows
        ]

    def list_grants(self, object_id: str, *, access: GrantAccess = "edit") -> list[DesignGrant]:
        with self._db.connect() as conn:
            return self._list_grants(conn, object_id, access)

    def replace_grants(
        self,
        object_id: str,
        *,
        role_ids: Sequence[str],
        user_ids: Sequence[int],
        actor: str,
        department_ids: Sequence[int] = (),
        access: GrantAccess = "edit",
        expected: ExpectedGrants | None = None,
        grant_user_id: int | None = None,
        authorize: DesignAuthorization | None = None,
    ) -> list[DesignGrant]:
        if object_id == "frame":
            raise DesignNotFound(object_id)
        with self._db.transaction() as conn:
            self._require_locked_object(conn, object_id)
            self._require_grant(conn, object_id, grant_user_id, authorize)
            before = self._list_grants(conn, object_id, access)
            roles = list(dict.fromkeys(role_ids))
            users = list(dict.fromkeys(user_ids))
            departments = list(dict.fromkeys(department_ids))
            old_roles = [grant.role_id for grant in before if grant.role_id is not None]
            old_users = [grant.user_id for grant in before if grant.user_id is not None]
            old_departments = [
                grant.department_id for grant in before if grant.department_id is not None
            ]
            current = set(old_roles), set(old_users), set(old_departments)
            if expected is not None:
                expected_departments = set(expected[2]) if len(expected) == 3 else set()
                if (set(expected[0]), set(expected[1]), expected_departments) != current:
                    raise DesignConflict(object_id)
            if (set(roles), set(users), set(departments)) == current:
                return before
            for values, table, key in (
                (roles, "user_role", "user_role_id"),
                (users, "users", "id"),
                (departments, "departments", "id"),
            ):
                for principal in values:
                    sql = f"SELECT 1 FROM {table} WHERE {key} = ?"
                    if self._db.dialect == "postgresql":
                        sql += " FOR KEY SHARE"
                    if conn.execute(sql, (principal,)).fetchone() is None:
                        raise DesignNotFound(str(principal))
            conn.execute(
                "DELETE FROM amoeba_design_grants WHERE object_id = ? AND access = ?",
                (object_id, access),
            )
            conn.executemany(
                "INSERT INTO amoeba_design_grants "
                "(object_id, access, role_id, user_id, department_id) VALUES (?, ?, ?, ?, ?)",
                [(object_id, access, role_id, None, None) for role_id in roles]
                + [(object_id, access, None, user_id, None) for user_id in users]
                + [(object_id, access, None, None, department_id) for department_id in departments],
            )
            self._audit(
                conn,
                actor,
                "grants",
                object_id,
                access=access,
                role_ids=roles,
                user_ids=users,
                department_ids=departments,
                previous={
                    "role_ids": old_roles,
                    "user_ids": old_users,
                    "department_ids": old_departments,
                },
            )
            return self._list_grants(conn, object_id, access)

    def hidden_static_ids(self) -> set[str]:
        with self._db.connect() as conn:
            return {
                row["board_id"]
                for row in conn.execute("SELECT board_id FROM amoeba_design_hidden_static")
            }

    def set_static_enabled(self, board_id: str, *, enabled: bool, actor: str) -> None:
        with self._db.transaction() as conn:
            if enabled:
                cursor = conn.execute(
                    "DELETE FROM amoeba_design_hidden_static WHERE board_id = ?", (board_id,)
                )
            else:
                cursor = conn.execute(
                    "INSERT INTO amoeba_design_hidden_static (board_id) VALUES (?) "
                    "ON CONFLICT (board_id) DO NOTHING",
                    (board_id,),
                )
            if cursor.rowcount:
                self._audit(conn, actor, "static_entry", board_id, enabled=enabled)
