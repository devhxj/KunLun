"""Atomic persistence for the MCP source settings and encrypted credential."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

from octop.infra.db.pool import DatabasePool
from octop.infra.db.repos._base import now_ts

_KEY_ENABLED = "amoeba_source_enabled"
_KEY_URL = "amoeba_source_url"
_SECRET_TOKEN = "amoeba_source_token"


class AmoebaSourceRepo:
    def __init__(self, db: DatabasePool) -> None:
        self._db = db

    def read(self) -> tuple[bool, str, bytes | None]:
        with self._db.connect() as conn:
            return self._read(conn)

    def _read(self, conn: Any) -> tuple[bool, str, bytes | None]:
        row = conn.execute(
            "SELECT (SELECT value FROM settings WHERE key = ?) AS enabled,"
            " (SELECT value FROM settings WHERE key = ?) AS url,"
            " (SELECT v FROM secrets WHERE k = ?) AS token",
            (_KEY_ENABLED, _KEY_URL, _SECRET_TOKEN),
        ).fetchone()
        return (
            (row["enabled"] or "").lower() in {"1", "true", "yes"},
            (row["url"] or "").strip(),
            bytes(row["token"]) if row["token"] is not None else None,
        )

    @contextmanager
    def update(self) -> Iterator[tuple[Any, str, bytes | None]]:
        with self._db.transaction() as conn:
            # Lock the URL row before reading so token reuse and updates serialize on PostgreSQL.
            conn.execute(
                "INSERT INTO settings(key, value) VALUES(?, '')"
                " ON CONFLICT(key) DO UPDATE SET value = settings.value",
                (_KEY_URL,),
            )
            _, url, token = self._read(conn)
            yield conn, url, token

    def write(self, conn: Any, *, enabled: bool, url: str, token: bytes | None) -> None:
        conn.execute("UPDATE settings SET value = ? WHERE key = ?", (url, _KEY_URL))
        conn.execute(
            "INSERT INTO settings(key, value) VALUES(?, ?)"
            " ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (_KEY_ENABLED, "true" if enabled else "false"),
        )
        if token is not None:
            now = now_ts()
            conn.execute(
                "INSERT INTO secrets(k, v, created_at) VALUES (?, ?, ?)"
                " ON CONFLICT(k) DO UPDATE SET v = excluded.v, rotated_at = ?",
                (_SECRET_TOKEN, token, now, now),
            )
        elif not url:
            conn.execute("DELETE FROM secrets WHERE k = ?", (_SECRET_TOKEN,))
