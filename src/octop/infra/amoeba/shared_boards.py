"""Persistent HTML dashboards and their sharing settings."""

from __future__ import annotations

import json
import re
import tempfile
import time
from collections.abc import Callable
from dataclasses import asdict, dataclass, replace
from pathlib import Path
from threading import Lock
from typing import TYPE_CHECKING, Literal
from uuid import UUID, uuid4

from octop.infra.db.repos.user_roles import UserRoleRepo, UserRoleRow
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.groups import GroupAccess
from octop.infra.users.identity import User

if TYPE_CHECKING:
    from octop.infra.db.repos.departments import DepartmentRow
    from octop.infra.db.services import RepoBundle

MAX_HTML_BYTES = 12 * 1024 * 1024
MAX_BOARD_NAME_LENGTH = 180
BoardVisibility = Literal["owner", "groups", "targeted", "all"]
# Each request creates a store. Serialize metadata updates across those instances.
_metadata_lock = Lock()


@dataclass(frozen=True)
class BoardViewer:
    user: User
    groups: frozenset[str] = frozenset()
    departments: frozenset[int] = frozenset()


@dataclass(frozen=True, kw_only=True)
class BoardAudience:
    visibility: BoardVisibility
    group_ids: tuple[str, ...] = ()
    role_ids: tuple[str, ...] = ()
    department_ids: tuple[int, ...] = ()


@dataclass(frozen=True)
class SharedBoard(BoardAudience):
    id: str
    filename: str
    name: str
    owner_id: int
    created_at: int

    def visible_to(self, viewer: BoardViewer) -> bool:
        if self.owner_id == viewer.user.id or self.visibility == "all":
            return True
        if self.visibility == "groups":
            return not viewer.groups.isdisjoint(self.group_ids)
        return bool(
            self.visibility == "targeted"
            and (self.role_ids or self.department_ids)
            and (not self.role_ids or viewer.user.role in self.role_ids)
            and (not self.department_ids or not viewer.departments.isdisjoint(self.department_ids))
        )


class SharedBoardAccess:
    def __init__(self, repos: RepoBundle) -> None:
        self._repos = repos

    def shareable_roles(self) -> list[UserRoleRow]:
        return UserRoleRepo(self._repos.db).list_all()

    def shareable_departments(self, user: User) -> list[DepartmentRow]:
        departments = self._repos.department_repo.list_all()
        if user.is_admin:
            return departments
        amoeba = self._repos.amoeba_repo
        scope = set(amoeba.subtree_ids(amoeba.user_department_ids(user.id)))
        return [row for row in departments if row.department_id in scope]

    def viewer(self, user: User) -> BoardViewer:
        memberships = self._repos.user_group_member_repo.group_ids_for_user(user.id)
        groups = frozenset(
            group.user_group_id
            for group in self._repos.user_group_repo.list_all()
            if group.enabled and group.user_group_id in memberships
        )
        departments = frozenset(self._repos.amoeba_repo.user_department_ids(user.id))
        return BoardViewer(user, groups, departments)

    def validate(self, audience: BoardAudience, user: User) -> BoardAudience:
        if audience.visibility != "targeted":
            groups = GroupAccess(self._repos).validate_visibility(
                audience.visibility, audience.group_ids
            )
            return BoardAudience(visibility=audience.visibility, group_ids=tuple(groups))
        roles = tuple(dict.fromkeys(audience.role_ids))
        departments = tuple(dict.fromkeys(audience.department_ids))
        if not roles and not departments:
            raise OctopError(ErrorCode.AMOEBA_BOARD_AUDIENCE_INVALID, "empty board audience")
        if roles and not set(roles).issubset(row.user_role_id for row in self.shareable_roles()):
            raise OctopError(ErrorCode.AMOEBA_BOARD_AUDIENCE_INVALID, "unknown board audience role")
        if departments and not set(departments).issubset(
            row.department_id for row in self.shareable_departments(user)
        ):
            raise OctopError(
                ErrorCode.AMOEBA_BOARD_AUDIENCE_INVALID, "department outside board sharing scope"
            )
        return BoardAudience(visibility="targeted", role_ids=roles, department_ids=departments)


def _validate_html(filename: str, content: bytes) -> str:
    filename = filename.replace("\\", "/").rsplit("/", 1)[-1].strip()
    if len(filename) > 180 or not filename.lower().endswith((".html", ".htm")):
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, "expected an HTML filename")
    if len(content) > MAX_HTML_BYTES:
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, "HTML file exceeds 12 MiB")
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, "HTML file must use UTF-8") from exc
    if not re.search(r"<!doctype\s+html\b|<html[\s>]", text, re.IGNORECASE):
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, "expected a complete HTML document")
    return filename


def _validate_name(name: str) -> str:
    name = name.strip()
    if not name or len(name) > MAX_BOARD_NAME_LENGTH:
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, "invalid dashboard name")
    return name


class SharedBoardStore:
    def __init__(self, root: Path) -> None:
        self._root = root

    def create(
        self,
        filename: str,
        content: bytes,
        owner_id: int,
        audience: BoardAudience,
        name: str | None = None,
    ) -> SharedBoard:
        filename = _validate_html(filename, content)
        board = SharedBoard(
            id=uuid4().hex,
            filename=filename,
            name=filename if name is None else _validate_name(name),
            owner_id=owner_id,
            created_at=int(time.time()),
            **asdict(audience),
        )
        self._root.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=self._root, prefix=".pending-") as work:
            staged = Path(work) / "board"
            staged.mkdir()
            (staged / "board.html").write_bytes(content)
            (staged / "board.json").write_text(
                json.dumps(asdict(board), ensure_ascii=False), encoding="utf-8"
            )
            staged.rename(self._root / board.id)
        return board

    @staticmethod
    def _load(path: Path) -> SharedBoard:
        data = json.loads(path.read_text(encoding="utf-8"))
        data.setdefault("name", data["filename"])
        data.setdefault("visibility", "all")
        data["group_ids"] = tuple(data.get("group_ids", ()))
        data["role_ids"] = tuple(data.get("role_ids", ()))
        data["department_ids"] = tuple(data.get("department_ids", ()))
        return SharedBoard(**data)

    def get(self, board_id: UUID) -> SharedBoard:
        try:
            return self._load(self._root / board_id.hex / "board.json")
        except FileNotFoundError as exc:
            raise OctopError(ErrorCode.NOT_FOUND, "shared board not found") from exc

    def list(self) -> list[SharedBoard]:
        boards = []
        for path in self._root.glob("*/board.json"):
            try:
                boards.append(self._load(path))
            except FileNotFoundError:
                continue  # Concurrent withdrawal.
        return sorted(boards, key=lambda board: (board.created_at, board.id), reverse=True)

    def read(self, board_id: UUID, viewer: BoardViewer) -> bytes:
        board = self.get(board_id)
        if not board.visible_to(viewer):
            raise OctopError(ErrorCode.NOT_FOUND, "shared board not found")
        try:
            content = (self._root / board_id.hex / "board.html").read_bytes()
        except FileNotFoundError as exc:
            raise OctopError(ErrorCode.NOT_FOUND, "shared board not found") from exc
        # An owner can make a board private and then replace its content.
        # Recheck visibility after reading the replacement.
        if board.owner_id != viewer.user.id:
            board = self.get(board_id)
            if not board.visible_to(viewer):
                raise OctopError(ErrorCode.NOT_FOUND, "shared board not found")
        return content

    def _replace_file(self, board_id: UUID, name: str, content: bytes) -> None:
        try:
            with tempfile.TemporaryDirectory(dir=self._root, prefix=".pending-") as work:
                staged = Path(work) / name
                staged.write_bytes(content)
                # A concurrent removal cannot recreate the board directory.
                staged.replace(self._root / board_id.hex / name)
        except FileNotFoundError as exc:
            raise OctopError(ErrorCode.NOT_FOUND, "shared board not found") from exc

    def _require_owner(self, board_id: UUID, user_id: int) -> SharedBoard:
        board = self.get(board_id)
        if board.owner_id != user_id:
            raise OctopError(ErrorCode.FORBIDDEN, "only the owner can edit this board")
        return board

    def replace_html(self, board_id: UUID, user_id: int, filename: str, content: bytes) -> None:
        self._require_owner(board_id, user_id)
        _validate_html(filename, content)
        self._replace_file(board_id, "board.html", content)

    def set_visibility(
        self,
        board_id: UUID,
        user_id: int,
        audience: BoardAudience,
    ) -> SharedBoard:
        return self._update_metadata(
            board_id, user_id, lambda board: replace(board, **asdict(audience))
        )

    def set_name(self, board_id: UUID, user_id: int, name: str) -> SharedBoard:
        name = _validate_name(name)
        return self._update_metadata(board_id, user_id, lambda board: replace(board, name=name))

    def _update_metadata(
        self, board_id: UUID, user_id: int, update: Callable[[SharedBoard], SharedBoard]
    ) -> SharedBoard:
        with _metadata_lock:
            board = update(self._require_owner(board_id, user_id))
            payload = json.dumps(asdict(board), ensure_ascii=False).encode("utf-8")
            self._replace_file(board_id, "board.json", payload)
            return board

    def remove(self, board_id: UUID, viewer: BoardViewer) -> None:
        path = self._root / board_id.hex
        board = self.get(board_id)
        if board.owner_id != viewer.user.id and not (
            viewer.user.is_admin and board.visible_to(viewer)
        ):
            raise OctopError(ErrorCode.FORBIDDEN, "only the owner can withdraw this board")
        try:
            with tempfile.TemporaryDirectory(dir=self._root, prefix=".removed-") as work:
                path.rename(Path(work) / "board")
        except FileNotFoundError as exc:
            raise OctopError(ErrorCode.NOT_FOUND, "shared board not found") from exc
