"""Amoeba MCP source configuration in settings + secrets tables."""

from __future__ import annotations

from dataclasses import dataclass

from octop.infra.crypto.fernet import PURPOSE_SETTINGS, open_secret_bytes, seal_secret_bytes
from octop.infra.db.repos.secrets import SecretRepo
from octop.infra.db.repos.settings import SettingsRepo
from octop.infra.errors import ErrorCode, OctopError

_KEY_ENABLED = "amoeba_source_enabled"
_KEY_URL = "amoeba_source_url"
_SECRET_TOKEN = "amoeba_source_token"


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

    def __init__(self, *, settings_repo: SettingsRepo, secret_repo: SecretRepo) -> None:
        self._settings = settings_repo
        self._secrets = secret_repo

    def load(self) -> AmoebaSourceSettings:
        return AmoebaSourceSettings(
            enabled=(self._settings.get(_KEY_ENABLED) or "").lower() in {"1", "true", "yes"},
            url=(self._settings.get(_KEY_URL) or "").strip(),
            token_set=self._secrets.get(_SECRET_TOKEN) is not None,
        )

    def save(
        self,
        *,
        enabled: bool,
        url: str,
        token: str | None = None,
    ) -> AmoebaSourceSettings:
        url = url.strip()
        if enabled and not url:
            raise OctopError(ErrorCode.SLASH_BAD_ARGS, "url is required when the source is enabled")
        if enabled and not (token or self._secrets.get(_SECRET_TOKEN) is not None):
            raise OctopError(
                ErrorCode.SLASH_BAD_ARGS, "token is required when the source is enabled"
            )
        self._settings.set(_KEY_ENABLED, "true" if enabled else "false")
        self._settings.set(_KEY_URL, url)
        if token:
            encoded = seal_secret_bytes(self._secrets, PURPOSE_SETTINGS, token.encode("utf-8"))
            existing = self._secrets.get(_SECRET_TOKEN)
            if existing is not None:
                self._secrets.rotate(_SECRET_TOKEN, encoded)
            else:
                self._secrets.get_or_create(_SECRET_TOKEN, lambda: encoded)
        return self.load()

    def read_token(self) -> str | None:
        raw = self._secrets.get(_SECRET_TOKEN)
        if raw is None:
            return None
        return open_secret_bytes(self._secrets, PURPOSE_SETTINGS, raw).decode("utf-8")


__all__ = ["AmoebaSourceSettings", "AmoebaSourceSettingsStore"]
