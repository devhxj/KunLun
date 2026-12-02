"""Compatibility and atomicity checks for the saved MCP source connection."""

from __future__ import annotations

import sqlite3
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event
from typing import Any

import pytest

from octop.infra.amoeba.settings_store import AmoebaSourceSettingsStore
from octop.infra.crypto.fernet import PURPOSE_SETTINGS, seal_secret_bytes
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.amoeba_source import AmoebaSourceRepo
from octop.infra.db.repos.secrets import SecretRepo
from octop.infra.db.repos.settings import SettingsRepo
from octop.infra.errors import ErrorCode, OctopError


def test_existing_source_and_failed_update_preserve_saved_connection(tmp_path: Path) -> None:
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    secrets = SecretRepo(db)
    settings = SettingsRepo(db)
    original = "https://source.example/mcp"
    settings.set("amoeba_source_enabled", "yes")
    settings.set("amoeba_source_url", original)
    secrets.put(
        "amoeba_source_token", seal_secret_bytes(secrets, PURPOSE_SETTINGS, b"original-token")
    )
    store = AmoebaSourceSettingsStore(source_repo=AmoebaSourceRepo(db), secret_repo=secrets)

    assert store.load().configured
    assert store.probe_connection(None, None) == (original, "original-token")
    assert store.board_connection() == (original, "original-token")

    with db.connect() as conn:
        conn.execute(
            "CREATE TRIGGER reject_source_update BEFORE UPDATE ON secrets"
            " WHEN OLD.k = 'amoeba_source_token'"
            " BEGIN SELECT RAISE(ABORT, 'credential update rejected'); END"
        )
    with pytest.raises(sqlite3.IntegrityError, match="credential update rejected"):
        store.save(enabled=False, url="https://source.example/new", token="replacement-token")

    assert store.load().configured
    assert store.board_connection() == (original, "original-token")

    store.save(enabled=False, url="")
    assert secrets.get("amoeba_source_token") is None
    assert store.board_connection() is None


def test_readers_keep_source_pairs_during_concurrent_save(tmp_path: Path, monkeypatch) -> None:
    path = tmp_path / "octop.db"
    primary = SqlitePool(path)
    run_migrations(primary)
    secondary = SqlitePool(path)
    repo = AmoebaSourceRepo(primary)
    writer = AmoebaSourceSettingsStore(source_repo=repo, secret_repo=SecretRepo(primary))
    reader = AmoebaSourceSettingsStore(
        source_repo=AmoebaSourceRepo(secondary), secret_repo=SecretRepo(secondary)
    )
    original = "https://source.example/mcp"
    replacement = "https://source.example/new"
    writer.save(enabled=True, url=original, token="original-token")
    written = Event()
    release = Event()
    write = repo.write

    def write_before_commit(conn: Any, *, enabled: bool, url: str, token: bytes | None) -> None:
        write(conn, enabled=enabled, url=url, token=token)
        written.set()
        assert release.wait(timeout=5)

    monkeypatch.setattr(repo, "write", write_before_commit)
    with ThreadPoolExecutor(max_workers=1) as worker:
        save = worker.submit(writer.save, enabled=True, url=replacement, token="replacement-token")
        try:
            assert written.wait(timeout=5)
            assert reader.board_connection() == (original, "original-token")
            assert reader.probe_connection(None, None) == (original, "original-token")
        finally:
            release.set()
        assert save.result(timeout=5).url == replacement

    assert reader.board_connection() == (replacement, "replacement-token")
    with pytest.raises(OctopError) as error:
        reader.save(enabled=True, url=original)
    assert error.value.code == ErrorCode.AMOEBA_SOURCE_TOKEN_REQUIRED
    assert reader.board_connection() == (replacement, "replacement-token")
