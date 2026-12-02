"""Amoeba MCP source configuration in settings + secrets tables."""

from __future__ import annotations

from dataclasses import dataclass

from octop.infra.crypto.fernet import PURPOSE_SETTINGS, open_secret_bytes, seal_secret_bytes
from octop.infra.db.repos.amoeba_source import AmoebaSourceRepo
from octop.infra.db.repos.secrets import SecretRepo
from octop.infra.db.services import SharedServices
from octop.infra.errors import ErrorCode, OctopError


@dataclass(frozen=True)
class AmoebaSourceSettings:
    """Admin-visible source configuration (token value never leaves the store)."""

    enabled: bool
    url: str
    token_set: bool

    @property
    def configured(self) -> bool:
        return bool(self.enabled and self.url and self.token_set)


class AmoebaSourceSettingsStore:
    """Read/write the amoeba MCP source settings."""

    def __init__(self, *, source_repo: AmoebaSourceRepo, secret_repo: SecretRepo) -> None:
        self._source = source_repo
        self._secrets = secret_repo

    @classmethod
    def from_services(cls, services: SharedServices) -> AmoebaSourceSettingsStore:
        return cls(source_repo=services.repos.amoeba_source_repo, secret_repo=services.secret_repo)

    def load(self) -> AmoebaSourceSettings:
        enabled, url, raw = self._source.read()
        return AmoebaSourceSettings(enabled, url, bool(url and raw is not None))

    def save(
        self,
        *,
        enabled: bool,
        url: str,
        token: str | None = None,
    ) -> AmoebaSourceSettings:
        url = url.strip()
        token = token.strip() if token else None
        if (enabled or token) and not url:
            raise OctopError(ErrorCode.SLASH_BAD_ARGS, "url is required when the source is enabled")
        encoded = (
            seal_secret_bytes(self._secrets, PURPOSE_SETTINGS, token.encode("utf-8"))
            if token
            else None
        )
        with self._source.update() as (conn, current_url, current_token):
            retained = bool(url and url == current_url and current_token is not None)
            if encoded is None and not retained and (enabled or (url and url != current_url)):
                raise OctopError.localized(ErrorCode.AMOEBA_SOURCE_TOKEN_REQUIRED)
            self._source.write(conn, enabled=enabled, url=url, token=encoded)
        return AmoebaSourceSettings(enabled, url, encoded is not None or retained)

    def board_connection(self) -> tuple[str, str] | None:
        enabled, url, raw = self._source.read()
        if enabled and url and raw is not None:
            return url, self._open_token(raw)
        return None

    def probe_connection(self, url: str | None, token: str | None) -> tuple[str, str]:
        _, current_url, raw = self._source.read()
        url = (url or "").strip() or current_url
        if not url:
            raise OctopError(ErrorCode.SLASH_BAD_ARGS, "url is required")
        if token and token.strip():
            return url, token.strip()
        if current_url and url != current_url:
            raise OctopError.localized(ErrorCode.AMOEBA_SOURCE_TOKEN_REQUIRED)
        return url, self._open_token(raw) if current_url and raw is not None else ""

    def _open_token(self, raw: bytes) -> str:
        return open_secret_bytes(self._secrets, PURPOSE_SETTINGS, raw).decode("utf-8")


__all__ = ["AmoebaSourceSettings", "AmoebaSourceSettingsStore"]
