"""Authorization and business rules for independently designed dashboard objects."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any, Literal
from uuid import UUID

from octop.infra.amoeba.design_config import FrameConfig, TabConfig, clean_text, validate_config
from octop.infra.amoeba.shared_boards import SharedBoardAccess, SharedBoardStore
from octop.infra.db.repos.amoeba_design import (
    DesignAuthorization,
    DesignConflict,
    DesignForbidden,
    DesignGrant,
    DesignNotFound,
    DesignObject,
    DesignVersion,
)
from octop.infra.db.repos.departments import DepartmentRow
from octop.infra.db.repos.user_roles import UserRoleRow
from octop.infra.db.repos.users import UserRow
from octop.infra.db.services import SharedServices
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.identity import User
from octop.infra.users.permissions import user_has_permission
from octop.infra.utils.ulid import new_ulid

FRAME_ID = "frame"
TabAccess = Literal["view", "edit"]
ViewScope = Literal["all", "selected"]


def _config_defaults(target_id: str) -> dict[str, str]:
    model = FrameConfig if target_id == FRAME_ID else TabConfig
    return {
        name: field.default
        for name, field in model.model_fields.items()
        if isinstance(field.default, str)
    }


def _name(value: str) -> str:
    try:
        name = clean_text(value)
        if 1 <= len(name) <= 80:
            return name
    except ValueError as exc:
        raise OctopError(ErrorCode.AMOEBA_DESIGN_INVALID, "invalid dashboard name") from exc
    raise OctopError(ErrorCode.AMOEBA_DESIGN_INVALID, "invalid dashboard name")


@contextmanager
def _map_repo_errors() -> Iterator[None]:
    try:
        yield
    except DesignConflict as exc:
        raise OctopError(ErrorCode.AMOEBA_DESIGN_CONFLICT, "dashboard design changed") from exc
    except DesignNotFound as exc:
        raise OctopError(ErrorCode.NOT_FOUND, "dashboard design resource not found") from exc
    except DesignForbidden as exc:
        raise OctopError(
            ErrorCode.FORBIDDEN, "dashboard target editing permission required"
        ) from exc


class AmoebaDesign:
    def __init__(self, services: SharedServices) -> None:
        self._repos = services.repos
        self._repo = self._repos.amoeba_design_repo
        self._boards = SharedBoardStore(services.paths.root / "amoeba-shared-boards")
        self._board_access = SharedBoardAccess(self._repos)

    @staticmethod
    def require_viewer(user: User) -> None:
        if not user_has_permission(user, "amoeba"):
            raise OctopError(ErrorCode.FORBIDDEN, "dashboard permission required")

    @classmethod
    def require_manager(cls, user: User) -> None:
        cls.require_viewer(user)
        if not cls.can_manage(user):
            raise OctopError(ErrorCode.FORBIDDEN, "dashboard tab management permission required")

    @staticmethod
    def can_manage(user: User) -> bool:
        return user_has_permission(user, "amoeba_tab_manage")

    def get_target(self, target_id: str) -> DesignObject:
        target = self._repo.get_object(target_id)
        if target is None:
            raise OctopError(ErrorCode.NOT_FOUND, "dashboard design target not found")
        return target

    @staticmethod
    def _editor_check(target_id: str, user: User) -> DesignAuthorization:
        def authorize(role: str, permissions: list[str], has_grant: bool) -> bool:
            current = User(user.id, user.username, role, user.display_name, permissions=permissions)
            return user_has_permission(current, "amoeba") and (
                user_has_permission(current, "amoeba_frame_design")
                if target_id == FRAME_ID
                else current.is_admin or has_grant
            )

        return authorize

    def can_edit(self, target_id: str, user: User) -> bool:
        has_grant = (
            target_id != FRAME_ID
            and not user.is_admin
            and "edit" in self._repo.matching_grant_access(target_id, user.id)
        )
        return self._editor_check(target_id, user)(user.role, user.permissions, has_grant)

    def require_editor(self, target_id: str, user: User) -> DesignObject:
        self.require_viewer(user)
        target = self.get_target(target_id)
        if not self.can_edit(target_id, user):
            raise OctopError(ErrorCode.FORBIDDEN, "dashboard target editing permission required")
        return target

    def get_version(self, target_id: str, version_id: str, user: User) -> DesignVersion:
        with _map_repo_errors():
            version = self._repo.get_version(
                target_id,
                version_id,
                grant_user_id=user.id,
                authorize=self._editor_check(target_id, user),
            )
            if version is None:
                raise OctopError(ErrorCode.NOT_FOUND, "dashboard design version not found")
        return version

    def bind_expert_thread(self, target_id: str, draft_id: str, thread_id: str, user: User) -> None:
        with _map_repo_errors():
            self._repo.bind_expert_thread(
                target_id,
                draft_id,
                thread_id,
                grant_user_id=user.id,
                authorize=self._editor_check(target_id, user),
            )

    def published_objects(
        self, user: User
    ) -> list[tuple[DesignObject, DesignVersion | None, bool, bool]]:
        self.require_viewer(user)
        result = []
        for target, version in self._repo.list_published():
            grants = (
                self._repo.matching_grant_access(target.id, user.id)
                if target.id != FRAME_ID and not user.is_admin
                else set()
            )
            can_edit = self._editor_check(target.id, user)(
                user.role, user.permissions, "edit" in grants
            )
            can_view = can_edit or target.view_scope == "all" or "view" in grants
            result.append((target, version, can_edit, can_view))
        return result

    def history(self, target_id: str, user: User) -> tuple[str | None, list[DesignVersion]]:
        with _map_repo_errors():
            versions, active = self._repo.list_history(
                target_id, grant_user_id=user.id, authorize=self._editor_check(target_id, user)
            )
        return active, versions

    def selectable_metrics(self, target_id: str, user: User) -> dict[str, str]:
        target = self.require_editor(target_id, user)
        if target.id == FRAME_ID:
            return {}
        return {
            metric.metric_key: (metric.name_en if user.locale == "en" else metric.name_zh)
            for metric in self._repos.amoeba_repo.list_metrics()
        }

    def _validated_config(self, target_id: str, config: dict[str, Any]) -> dict[str, Any]:
        frame = target_id == FRAME_ID
        metric_keys = (
            set()
            if frame
            else {
                row.metric_key
                for row in self._repos.amoeba_repo.list_metrics(include_disabled=True)
            }
        )
        return validate_config(config, frame=frame, metric_keys=metric_keys).model_dump(
            exclude_unset=True
        )

    def save_draft(
        self,
        target_id: str,
        user: User,
        *,
        name: str,
        base_version_id: str | None,
        config: dict[str, Any],
    ) -> DesignVersion:
        target = self.require_editor(target_id, user)
        validated = self._validated_config(target.id, config)
        with _map_repo_errors():
            version = self._repo.save_draft(
                target.id,
                name=_name(name),
                base_version_id=base_version_id,
                config=validated,
                created_by=user.id,
                actor=user.username,
                grant_user_id=user.id,
                authorize=self._editor_check(target_id, user),
            )
        return version

    def update_draft(
        self,
        target_id: str,
        version_id: str,
        user: User,
        *,
        base_version_id: str | None,
        config: dict[str, Any],
        expected_config: dict[str, Any],
    ) -> DesignVersion:
        target = self.require_editor(target_id, user)
        validated = self._validated_config(target.id, config)
        with _map_repo_errors():
            return self._repo.update_draft(
                target.id,
                version_id,
                base_version_id=base_version_id,
                config=validated,
                expected_config=expected_config,
                config_defaults=_config_defaults(target.id),
                actor=user.username,
                grant_user_id=user.id,
                authorize=self._editor_check(target_id, user),
            )

    def publish(
        self,
        target_id: str,
        user: User,
        *,
        version_id: str,
        expected_active_id: str | None,
        rollback: bool,
        expected_config: dict[str, Any] | None = None,
    ) -> DesignVersion:
        target = self.require_editor(target_id, user)
        with _map_repo_errors():
            version = self._repo.publish(
                target.id,
                version_id,
                actor=user.username,
                expected_version_id=expected_active_id,
                expected_config=expected_config,
                config_defaults=_config_defaults(target.id),
                rollback=rollback,
                grant_user_id=user.id,
                authorize=self._editor_check(target_id, user),
            )
        return version

    def candidates(
        self, user: User
    ) -> tuple[list[UserRoleRow], list[tuple[UserRow, bool, list[int]]], list[DepartmentRow]]:
        self.require_manager(user)
        users = []
        for row in self._repos.user_repo.list(include_disabled=True):
            candidate = User(
                row.id, row.username, row.role, row.display_name, permissions=row.permissions
            )
            users.append(
                (
                    row,
                    not row.disabled and user_has_permission(candidate, "amoeba"),
                    self._repos.amoeba_repo.user_department_ids(row.id),
                )
            )
        return self._board_access.shareable_roles(), users, self._repos.department_repo.list_all()

    def create_tab(self, name: str, user: User) -> DesignObject:
        self.require_manager(user)
        with _map_repo_errors():
            target = self._repo.create_tab(
                new_ulid(),
                name=_name(name),
                actor=user.username,
                grant_user_id=user.id,
                authorize=self._manager_check,
            )
        return target

    def update_tab(
        self,
        target_id: str,
        user: User,
        *,
        name: str | None,
        enabled: bool | None,
        view_scope: ViewScope | None = None,
    ) -> None:
        self.require_manager(user)
        with _map_repo_errors():
            self._repo.update_tab(
                target_id,
                name=None if name is None else _name(name),
                enabled=enabled,
                view_scope=view_scope,
                actor=user.username,
                grant_user_id=user.id,
                authorize=self._manager_check,
            )

    @classmethod
    def _manager_check(cls, role: str, permissions: list[str], _grant: bool) -> bool:
        current = User(0, "", role, None, permissions=permissions)
        return user_has_permission(current, "amoeba") and cls.can_manage(current)

    def reorder_tabs(self, ids: list[str], user: User, *, expected_ids: list[str] | None) -> None:
        self.require_manager(user)
        with _map_repo_errors():
            self._repo.reorder_tabs(
                ids,
                actor=user.username,
                expected_ids=expected_ids,
                grant_user_id=user.id,
                authorize=self._manager_check,
            )

    def grants(
        self, target_id: str, user: User, *, access: TabAccess = "edit"
    ) -> list[DesignGrant]:
        self.require_manager(user)
        return self._repo.list_grants(target_id, access=access)

    def replace_grants(
        self,
        target_id: str,
        user: User,
        *,
        role_ids: list[str],
        user_ids: list[int],
        department_ids: list[int],
        access: TabAccess,
        expected: tuple[list[str], list[int], list[int]] | None = None,
    ) -> None:
        self.require_manager(user)
        with _map_repo_errors():
            self._repo.replace_grants(
                target_id,
                role_ids=role_ids,
                user_ids=user_ids,
                department_ids=department_ids,
                access=access,
                actor=user.username,
                expected=expected,
                grant_user_id=user.id,
                authorize=self._manager_check,
            )

    def read_static(self, board_id: UUID, user: User) -> bytes:
        self.require_viewer(user)
        return self._boards.read(board_id, self._board_access.viewer(user))
