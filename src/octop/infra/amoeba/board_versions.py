"""Rules for versioning the three-level dashboard."""

from __future__ import annotations

from hashlib import sha256
from pathlib import Path

from octop.infra.db.repos.amoeba_board_versions import (
    ActiveBoardVersionArchive,
    AmoebaBoardVersionRepo,
    ArchivedBoardVersionPublish,
    BoardVersionMetaRow,
    BoardVersionNotFound,
    BoardVersionRow,
    UnsupportedBoardSdkVersion,
)
from octop.infra.errors import ErrorCode, OctopError

BOARD_SDK_VERSION = 1
MAX_BOARD_SOURCE_BYTES = 2 * 1024 * 1024
MAX_BOARD_NAME_LENGTH = 80
MAX_BOARD_NOTE_LENGTH = 500


def seed_bundled_boards(repo: AmoebaBoardVersionRepo) -> None:
    for family, name in (("v2", "V2 · 四级经营看板（日期区间版）"), ("v3", "V3 · 经营驾驶舱")):
        filename = f"Board{family.upper()}.tsx"
        source_path = Path(__file__).with_name(filename)
        if not source_path.is_file():  # Editable checkout uses the dashboard source.
            source_path = (
                Path(__file__).resolve().parents[4]
                / "dashboard/src/pages/Amoeba/versions"
                / filename
            )
        source = source_path.read_text(encoding="utf-8")
        repo.sync_bundled(
            family=family,
            name=name,
            source=source,
            source_sha256=sha256(source.encode("utf-8")).hexdigest(),
            sdk_version=BOARD_SDK_VERSION,
            # The split design now evolves independently from legacy V3 publications.
            preserve_existing=family == "v3",
        )


def _encode_text(value: str, field: str) -> bytes:
    try:
        encoded = value.encode("utf-8")
    except UnicodeEncodeError as exc:
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, f"{field} must be valid UTF-8") from exc
    if "\x00" in value:
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, f"{field} cannot contain NUL")
    return encoded


def _validate_name(name: str) -> str:
    name = name.strip()
    if not name or len(name) > MAX_BOARD_NAME_LENGTH:
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, "invalid board version name")
    _encode_text(name, "name")
    return name


def _validate_note(note: str | None) -> None:
    if note is not None:
        if len(note) > MAX_BOARD_NOTE_LENGTH:
            raise OctopError(ErrorCode.SLASH_BAD_ARGS, "board version note is too long")
        _encode_text(note, "note")


class AmoebaBoardVersions:
    def __init__(self, repo: AmoebaBoardVersionRepo) -> None:
        self._repo = repo

    def list_versions(self) -> tuple[list[BoardVersionMetaRow], str | None]:
        return self._repo.list_with_active()

    def get(self, version_id: str) -> BoardVersionRow:
        version = self._repo.get(version_id)
        if version is None:
            raise OctopError(ErrorCode.NOT_FOUND, "board version does not exist")
        return version

    def get_active(self) -> BoardVersionRow | None:
        return self._repo.get_active()

    def create(
        self,
        *,
        name: str,
        note: str,
        source: str,
        sdk_version: int,
        created_by: int,
        actor: str,
    ) -> BoardVersionRow:
        name = _validate_name(name)
        _validate_note(note)
        if sdk_version != BOARD_SDK_VERSION:
            raise OctopError(ErrorCode.AMOEBA_BOARD_SDK_UNSUPPORTED, "unsupported board SDK")
        encoded = _encode_text(source, "source")
        if len(encoded) > MAX_BOARD_SOURCE_BYTES or not source.strip():
            raise OctopError(
                ErrorCode.SLASH_BAD_ARGS,
                "board source must contain non-whitespace text and fit the UTF-8 byte limit",
                details={"max_bytes": MAX_BOARD_SOURCE_BYTES},
            )
        return self._repo.create(
            name=name,
            note=note,
            source=source,
            source_sha256=sha256(encoded).hexdigest(),
            sdk_version=sdk_version,
            created_by=created_by,
            actor=actor,
        )

    def update(
        self,
        version_id: str,
        *,
        actor: str,
        name: str | None,
        note: str | None,
        archived: bool | None,
    ) -> BoardVersionRow:
        if name is not None:
            name = _validate_name(name)
        _validate_note(note)
        try:
            return self._repo.update_meta(
                version_id, actor=actor, name=name, note=note, archived=archived
            )
        except BoardVersionNotFound as exc:
            raise OctopError(ErrorCode.NOT_FOUND, "board version does not exist") from exc
        except ActiveBoardVersionArchive as exc:
            raise OctopError(
                ErrorCode.AMOEBA_BOARD_ACTIVE_ARCHIVE, "published board version cannot be archived"
            ) from exc

    def set_active(self, version_id: str | None, *, actor: str) -> BoardVersionRow | None:
        try:
            return self._repo.set_active(
                version_id, actor=actor, supported_sdk_version=BOARD_SDK_VERSION
            )
        except BoardVersionNotFound as exc:
            raise OctopError(ErrorCode.NOT_FOUND, "board version does not exist") from exc
        except ArchivedBoardVersionPublish as exc:
            raise OctopError(
                ErrorCode.AMOEBA_BOARD_ARCHIVED_PUBLISH,
                "archived board version cannot be published",
            ) from exc
        except UnsupportedBoardSdkVersion as exc:
            raise OctopError(
                ErrorCode.AMOEBA_BOARD_SDK_UNSUPPORTED, "unsupported board SDK"
            ) from exc
