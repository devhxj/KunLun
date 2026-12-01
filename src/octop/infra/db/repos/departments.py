"""Persistence for the department tree."""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal

from psycopg.errors import ForeignKeyViolation

from octop.infra.db.pool import DatabasePool
from octop.infra.db.repos._base import DbRow, map_rows

DEPARTMENT_BUSINESS_FIELDS = (
    "city_company_code",
    "city_company_name",
    "area_code",
    "area_name",
    "site_code",
    "site_name",
)


@dataclass(frozen=True)
class DepartmentRow:
    department_id: int
    parent_id: int | None
    name: str
    data_level: str | None
    is_jiaguan: bool

    @classmethod
    def from_row(cls, row: DbRow) -> DepartmentRow:
        return cls(
            row["id"], row["parent_id"], row["name"], row["data_level"], bool(row["is_jiaguan"])
        )


@dataclass(frozen=True)
class DepartmentProfileRow:
    sort_order: int | None
    details_json: str
    updated_at: str | None
    data_level: str | None
    id_path: str
    name_path: str


def _is_foreign_key_violation(exc: Exception) -> bool:
    return isinstance(exc, ForeignKeyViolation) or (
        isinstance(exc, sqlite3.IntegrityError)
        and exc.sqlite_errorcode == sqlite3.SQLITE_CONSTRAINT_FOREIGNKEY
    )


class DepartmentAccountTargetMissing(Exception):
    """The department or user for a new membership no longer exists."""


def insert_department_accounts(conn: Any, user_id: int, department_ids: Sequence[int]) -> None:
    try:
        conn.executemany(
            "INSERT INTO user_departments (department_id, user_id) VALUES (?, ?) "
            "ON CONFLICT (user_id, department_id) DO NOTHING",
            [(department_id, user_id) for department_id in department_ids],
        )
    except (sqlite3.IntegrityError, ForeignKeyViolation) as exc:
        if _is_foreign_key_violation(exc):
            raise DepartmentAccountTargetMissing from exc
        raise


class DepartmentRepo:
    def __init__(self, db: DatabasePool) -> None:
        self._db = db

    def list_accounts(self, department_id: int) -> list[dict[str, Any]] | None:
        with self._db.connect() as conn:
            if not conn.execute(
                "SELECT 1 FROM departments WHERE id = ?", (department_id,)
            ).fetchone():
                return None
            rows = conn.execute(
                "SELECT u.id, u.username, u.display_name, u.disabled, "
                "ud.user_id IS NOT NULL AS assigned FROM users u "
                "LEFT JOIN user_departments ud ON ud.user_id = u.id AND ud.department_id = ? "
                "ORDER BY u.username, u.id",
                (department_id,),
            ).fetchall()
        return [dict(row) for row in rows]

    def add_account(self, department_id: int, user_id: int) -> bool:
        try:
            with self._db.transaction() as conn:
                insert_department_accounts(conn, user_id, (department_id,))
        except DepartmentAccountTargetMissing:
            return False
        return True

    def remove_account(self, department_id: int, user_id: int) -> None:
        with self._db.transaction() as conn:
            conn.execute(
                "DELETE FROM user_departments WHERE department_id = ? AND user_id = ?",
                (department_id, user_id),
            )

    def set_data_level(self, department_id: int, level: str | None) -> bool:
        with self._db.transaction() as conn:
            cursor = conn.execute(
                "UPDATE departments SET data_level = ? WHERE id = ?", (level, department_id)
            )
            return int(cursor.rowcount) == 1

    def set_jiaguan(self, department_id: int, is_jiaguan: bool) -> bool:
        with self._db.transaction() as conn:
            cursor = conn.execute(
                "UPDATE departments SET is_jiaguan = ? WHERE id = ?", (is_jiaguan, department_id)
            )
            return int(cursor.rowcount) == 1

    def list_all(self) -> list[DepartmentRow]:
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT d.id, d.parent_id, d.name, d.data_level, d.is_jiaguan FROM departments d "
                "LEFT JOIN department_profiles p ON p.department_id = d.id "
                "ORDER BY p.sort_order NULLS LAST, d.id"
            ).fetchall()
        return map_rows(rows, DepartmentRow)

    def amoeba_unit_keys(self, scope: list[int]) -> dict[str, int]:
        """Return unique source keys owned by departments in the requested scope."""
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT d.id, d.site_code, p.details_json FROM departments d "
                "LEFT JOIN department_profiles p ON p.department_id = d.id "
                "WHERE d.site_code IS NOT NULL OR p.details_json IS NOT NULL"
            ).fetchall()
        matches: dict[str, list[int]] = {}
        for row in rows:
            details = json.loads(row["details_json"] or "{}")
            key = row["site_code"] or details.get("amoeba_unit_key")
            if isinstance(key, str) and key:
                matches.setdefault(key, []).append(row["id"])
        allowed = set(scope)
        return {key: ids[0] for key, ids in matches.items() if len(ids) == 1 and ids[0] in allowed}

    def _lock_tree(self, conn: Any) -> None:
        # SQLite's write transaction already serializes creates and renames.
        if self._db.dialect == "postgresql":
            conn.execute("LOCK TABLE departments IN SHARE ROW EXCLUSIVE MODE")

    def create(self, name: str, parent_id: int | None) -> DepartmentRow | None:
        try:
            with self._db.transaction() as conn:
                self._lock_tree(conn)
                row = self.insert_department(conn, name, parent_id)
        except (sqlite3.IntegrityError, ForeignKeyViolation) as exc:
            if _is_foreign_key_violation(exc):
                return None
            raise
        return row

    @staticmethod
    def insert_department(conn: Any, name: str, parent_id: int | None) -> DepartmentRow:
        """Insert a department and build its paths inside the caller's write transaction."""
        row = conn.execute(
            "INSERT INTO departments(parent_id, name) VALUES (?, ?) "
            "RETURNING id, parent_id, name, data_level, is_jiaguan",
            (parent_id, name),
        ).fetchone()
        conn.execute(
            "UPDATE departments SET "
            "id_path = COALESCE((SELECT p.id_path FROM departments p WHERE p.id = ?), '') "
            "|| '[' || id || ']/', "
            "name_path = COALESCE((SELECT p.name_path FROM departments p WHERE p.id = ?), '') "
            "|| '[' || name || ']/' WHERE id = ?",
            (parent_id, parent_id, row["id"]),
        )
        return DepartmentRow.from_row(row)

    @staticmethod
    def _refresh_paths(conn: Any, department_id: int) -> None:
        conn.execute(
            "WITH RECURSIVE paths(id, id_path, name_path) AS ("
            "SELECT d.id, COALESCE(p.id_path, '') || '[' || d.id || ']/', "
            "COALESCE(p.name_path, '') || '[' || d.name || ']/' "
            "FROM departments d LEFT JOIN departments p ON p.id = d.parent_id WHERE d.id = ? "
            "UNION ALL SELECT d.id, paths.id_path || '[' || d.id || ']/', "
            "paths.name_path || '[' || d.name || ']/' "
            "FROM departments d JOIN paths ON d.parent_id = paths.id) "
            "UPDATE departments SET id_path = paths.id_path, name_path = paths.name_path FROM paths "
            "WHERE departments.id = paths.id",
            (department_id,),
        )

    def rename(self, department_id: int, name: str) -> DepartmentRow | None:
        with self._db.transaction() as conn:
            self._lock_tree(conn)
            row = conn.execute(
                "UPDATE departments SET name = ? WHERE id = ? "
                "RETURNING id, parent_id, name, data_level, is_jiaguan",
                (name, department_id),
            ).fetchone()
            if row is not None:
                self._refresh_paths(conn, department_id)
        return DepartmentRow.from_row(row) if row else None

    def move(
        self,
        department_id: int,
        source_parent_id: int | None,
        parent_id: int | None,
        target_id: int,
        position: Literal["before", "after", "inside"],
    ) -> Literal["ok", "missing", "conflict"]:
        with self._db.transaction() as conn:
            self._lock_tree(conn)
            nodes = {
                row["id"]: row
                for row in conn.execute(
                    "SELECT id, parent_id, id_path FROM departments WHERE id IN (?, ?)",
                    (department_id, target_id),
                ).fetchall()
            }
            if department_id not in nodes or target_id not in nodes:
                return "missing"
            source, target = nodes[department_id], nodes[target_id]
            actual_parent = target_id if position == "inside" else target["parent_id"]
            if (
                source["parent_id"] != source_parent_id
                or actual_parent != parent_id
                or target["id_path"].startswith(source["id_path"])
            ):
                return "conflict"

            siblings = conn.execute(
                "SELECT d.id, p.sort_order FROM departments d "
                "LEFT JOIN department_profiles p ON p.department_id = d.id "
                "WHERE d.parent_id IS NOT DISTINCT FROM ? ORDER BY p.sort_order NULLS LAST, d.id",
                (parent_id,),
            ).fetchall()
            current = {row["id"]: row["sort_order"] for row in siblings}
            ordered = [key for key in current if key != department_id]
            index = (
                len(ordered)
                if position == "inside"
                else ordered.index(target_id) + (position == "after")
            )
            ordered.insert(index, department_id)
            if source_parent_id == parent_id and ordered == list(current):
                return "ok"
            if source_parent_id != parent_id:
                conn.execute(
                    "UPDATE departments SET parent_id = ? WHERE id = ?", (parent_id, department_id)
                )
                self._refresh_paths(conn, department_id)
            now = datetime.now(UTC).isoformat()
            conn.executemany(
                "INSERT INTO department_profiles(department_id, sort_order, details_json, updated_at) "
                "VALUES (?, ?, '{}', ?) ON CONFLICT(department_id) DO UPDATE SET "
                "sort_order = EXCLUDED.sort_order, updated_at = EXCLUDED.updated_at",
                [
                    (key, order, now)
                    for order, key in enumerate(ordered, 1)
                    if current.get(key) != order
                ],
            )
        return "ok"

    def get_profile(self, department_id: int) -> tuple[DepartmentRow, DepartmentProfileRow] | None:
        with self._db.connect() as conn:
            return self._get_profile(conn, department_id)

    @staticmethod
    def _get_profile(
        conn: Any, department_id: int
    ) -> tuple[DepartmentRow, DepartmentProfileRow] | None:
        row = conn.execute(
            "SELECT d.*, p.sort_order, p.details_json, p.updated_at FROM departments d "
            "LEFT JOIN department_profiles p ON p.department_id = d.id WHERE d.id = ?",
            (department_id,),
        ).fetchone()
        if row is None:
            return None
        details = json.loads(row["details_json"] or "{}")
        details.update(
            {field: row[field] for field in DEPARTMENT_BUSINESS_FIELDS if row[field] is not None}
        )
        return DepartmentRow.from_row(row), DepartmentProfileRow(
            row["sort_order"],
            json.dumps(details, ensure_ascii=False),
            row["updated_at"],
            row["data_level"],
            row["id_path"],
            row["name_path"],
        )

    def save_profile(
        self,
        department_id: int,
        name: str,
        sort_order: int | None,
        details_json: str,
        *,
        data_level: str | None = None,
        update_data_level: bool = False,
    ) -> tuple[DepartmentRow, DepartmentProfileRow] | None:
        updated_at = datetime.now(UTC).isoformat()
        with self._db.transaction() as conn:
            self._lock_tree(conn)
            current = conn.execute(
                "SELECT name FROM departments WHERE id = ?", (department_id,)
            ).fetchone()
            if current is None:
                return None
            changes = json.loads(details_json)
            assignments = ["name = ?"]
            values: list[Any] = [name]
            if update_data_level:
                assignments.append("data_level = ?")
                values.append(data_level)
            for field in DEPARTMENT_BUSINESS_FIELDS:
                if field in changes:
                    assignments.append(f"{field} = ?")
                    values.append(changes.pop(field))
            conn.execute(
                f"UPDATE departments SET {', '.join(assignments)} WHERE id = ?",
                [*values, department_id],
            )
            if current["name"] != name:
                self._refresh_paths(conn, department_id)
            existing = conn.execute(
                "SELECT details_json FROM department_profiles WHERE department_id = ?",
                (department_id,),
            ).fetchone()
            # Keep metadata owned by other writers, such as the Amoeba source binding.
            details = json.loads(existing["details_json"]) if existing else {}
            details.update(changes)
            details_json = json.dumps(
                {key: value for key, value in details.items() if value is not None},
                ensure_ascii=False,
            )
            conn.execute(
                "INSERT INTO department_profiles(department_id, sort_order, details_json, updated_at) "
                "VALUES (?, ?, ?, ?) ON CONFLICT(department_id) DO UPDATE SET "
                "sort_order = EXCLUDED.sort_order, details_json = EXCLUDED.details_json, "
                "updated_at = EXCLUDED.updated_at",
                (department_id, sort_order, details_json, updated_at),
            )
            return self._get_profile(conn, department_id)

    def delete(self, department_id: int) -> Literal["deleted", "missing", "has_children"]:
        try:
            with self._db.transaction() as conn:
                cursor = conn.execute("DELETE FROM departments WHERE id = ?", (department_id,))
                return "deleted" if cursor.rowcount else "missing"
        except (sqlite3.IntegrityError, ForeignKeyViolation) as exc:
            if _is_foreign_key_violation(exc):
                return "has_children"
            raise
