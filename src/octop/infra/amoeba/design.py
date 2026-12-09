"""Authorization and business rules for independently designed dashboard objects."""

from __future__ import annotations

import asyncio
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import replace
from hashlib import sha256
from typing import Any, Literal
from uuid import UUID

from octop.infra.amoeba.design_config import (
    FrameConfig,
    TabConfig,
    apply_page_edits,
    clean_text,
    normalize_page,
    validate_config,
)
from octop.infra.amoeba.design_edits import (
    apply_frame_edits,
    bound_metric_keys,
    data_bindings,
    request_hash,
)
from octop.infra.amoeba.design_presets import upgrade_preset_config
from octop.infra.amoeba.live import require_source_catalog
from octop.infra.amoeba.settings_store import AmoebaSourceSettingsStore
from octop.infra.amoeba.shared_boards import SharedBoardAccess, SharedBoardStore
from octop.infra.db.repos.amoeba_design import (
    DesignAuthorization,
    DesignConflict,
    DesignForbidden,
    DesignGrant,
    DesignNotFound,
    DesignObject,
    DesignTabInUse,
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


def _config_defaults(target_id: str) -> dict[str, Any]:
    model = FrameConfig if target_id == FRAME_ID else TabConfig
    return {
        name: field.get_default(call_default_factory=True)
        for name, field in model.model_fields.items()
        if not field.is_required()
    }


def _with_preset_config(version: DesignVersion) -> DesignVersion:
    if not version.published:
        return version
    config = upgrade_preset_config(version.object_id, version.id, version.config)
    return version if config is version.config else replace(version, config=config)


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
        raise OctopError(
            ErrorCode.AMOEBA_DESIGN_CONFLICT, "dashboard design changed", details=exc.details
        ) from exc
    except DesignNotFound as exc:
        raise OctopError(ErrorCode.NOT_FOUND, "dashboard design resource not found") from exc
    except DesignTabInUse as exc:
        raise OctopError(
            ErrorCode.AMOEBA_DESIGN_TAB_IN_USE, "dashboard tab has drafts or publication history"
        ) from exc
    except DesignForbidden as exc:
        raise OctopError(
            ErrorCode.FORBIDDEN, "dashboard target editing permission required"
        ) from exc


class AmoebaDesign:
    def __init__(self, services: SharedServices) -> None:
        self._source = AmoebaSourceSettingsStore.from_services(services)
        self._repos = services.repos
        self._repo = self._repos.amoeba_design_repo
        self._boards = SharedBoardStore(services.paths.root / "amoeba-shared-boards")
        self._board_access = SharedBoardAccess(self._repos)

    @staticmethod
    def require_viewer(user: User) -> None:
        if not user_has_permission(user, "amoeba"):
            raise OctopError(ErrorCode.FORBIDDEN, "dashboard permission required")

    def authorization_scope(self, user: User) -> str:
        amoeba = self._repos.amoeba_repo
        departments = (
            [row.department_id for row in self._repos.department_repo.list_all()]
            if user.is_admin
            else amoeba.subtree_ids(amoeba.user_department_ids(user.id))
        )
        units = self._repos.department_repo.amoeba_unit_keys(departments)
        scope = (
            user.id,
            user.role,
            sorted(user.permissions),
            sorted(departments),
            sorted(units.items()),
        )
        return sha256(repr(scope).encode()).hexdigest()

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
        return _with_preset_config(self._get_version(target_id, version_id, user))

    def _get_version(self, target_id: str, version_id: str, user: User) -> DesignVersion:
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

    def _expert_draft_target(self, draft_id: str, expected_target: str | None = None) -> str:
        target_id = self._repo.version_target(draft_id)
        if target_id is None or (
            expected_target is not None
            and (expected_target != "tabs" or target_id == FRAME_ID)
            and expected_target != target_id
        ):
            raise OctopError(ErrorCode.NOT_FOUND, "design draft not found")
        return target_id

    def bind_expert_thread(
        self, draft_id: str, thread_id: str, user: User, *, expected_target: str | None = None
    ) -> None:
        target_id = self._expert_draft_target(draft_id, expected_target)
        with _map_repo_errors():
            self._repo.bind_expert_thread(
                target_id,
                draft_id,
                thread_id,
                grant_user_id=user.id,
                authorize=self._editor_check(target_id, user),
            )

    def require_bound_expert_draft(
        self,
        thread_id: str,
        user: User,
        *,
        expected_id: str | None = None,
        expected_target: str | None = None,
    ) -> DesignVersion:
        draft_id = self._repo.expert_thread_draft_id(thread_id)
        if draft_id is None or (expected_id is not None and expected_id != draft_id):
            raise OctopError(
                ErrorCode.AMOEBA_DESIGN_CONFLICT,
                "conversation is bound to a different design draft",
            )
        draft = self.get_version(
            self._expert_draft_target(draft_id, expected_target), draft_id, user
        )
        if draft.published:
            raise OctopError(ErrorCode.AMOEBA_DESIGN_CONFLICT, "design draft is published")
        return draft

    def require_expert_history(self, thread_id: str, user: User) -> None:
        draft_id = self._repo.expert_thread_draft_id(thread_id)
        if draft_id is not None:
            self.get_version(self._expert_draft_target(draft_id), draft_id, user)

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
            result.append(
                (target, _with_preset_config(version) if version else None, can_edit, can_view)
            )
        return result

    def history(self, target_id: str, user: User) -> tuple[str | None, list[DesignVersion]]:
        active, _, versions = self.history_with_generation(target_id, user)
        return active, versions

    def history_with_generation(
        self, target_id: str, user: User
    ) -> tuple[str | None, int, list[DesignVersion]]:
        with _map_repo_errors():
            versions, target = self._repo.list_history(
                target_id, grant_user_id=user.id, authorize=self._editor_check(target_id, user)
            )
        return (
            target.published_version_id,
            target.publication_generation,
            [_with_preset_config(version) for version in versions],
        )

    async def _validated_config(
        self, target_id: str, config: dict[str, Any], *, expert: bool = False
    ) -> dict[str, Any]:
        frame = target_id == FRAME_ID
        metric_keys = set[str]()
        chapters = config.get("chapters") or []
        if not frame and (
            (not chapters and config.get("sections")) or (chapters and bound_metric_keys(config))
        ):
            _, catalog = await require_source_catalog(self._source)
            metric_keys = set(catalog)
        elif not frame and expert and not chapters:
            raise OctopError(
                ErrorCode.AMOEBA_DESIGN_INVALID,
                "tab expert output requires MCP-bound sections",
                details={"fields": ["sections"]},
            )
        elif not frame and config.get("metrics"):
            # Historical preset layouts predate MCP-bound sections.
            rows = await asyncio.to_thread(
                self._repos.amoeba_repo.list_metrics, include_disabled=True
            )
            metric_keys = {row.metric_key for row in rows}
        return validate_config(config, frame=frame, metric_keys=metric_keys).model_dump(
            exclude_none=True
        )

    async def save_draft(
        self,
        target_id: str,
        user: User,
        *,
        name: str,
        base_version_id: str | None,
        config: dict[str, Any],
        expert: bool = False,
        expected_generation: int | None = None,
    ) -> DesignVersion:
        target = await asyncio.to_thread(self.require_editor, target_id, user)
        config = upgrade_preset_config(target.id, base_version_id, config)
        validated = await self._validated_config(target.id, config, expert=expert)
        with _map_repo_errors():
            version = await asyncio.to_thread(
                self._repo.save_draft,
                target.id,
                name=_name(name),
                base_version_id=base_version_id,
                config=validated,
                created_by=user.id,
                actor=user.username,
                grant_user_id=user.id,
                authorize=self._editor_check(target_id, user),
                expected_generation=expected_generation,
            )
        return version

    async def update_draft(
        self,
        target_id: str,
        version_id: str,
        user: User,
        *,
        base_version_id: str | None,
        config: dict[str, Any],
        expected_config: dict[str, Any],
        expert: bool = False,
    ) -> DesignVersion:
        target = await asyncio.to_thread(self.require_editor, target_id, user)
        current = await asyncio.to_thread(self.get_version, target_id, version_id, user)
        if (
            current.config.get("schemaVersion") is not None
            or config.get("schemaVersion") is not None
        ):
            raise OctopError(
                ErrorCode.AMOEBA_DESIGN_CONFLICT,
                "draft requires structured edits",
                details={
                    "reason": "structured_edits_required",
                    "current_revision": current.revision,
                },
            )
        validated = await self._validated_config(target.id, config, expert=expert)
        with _map_repo_errors():
            return await asyncio.to_thread(
                self._repo.update_draft,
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

    async def publish(
        self,
        target_id: str,
        user: User,
        *,
        version_id: str,
        expected_active_id: str | None,
        rollback: bool,
        expected_config: dict[str, Any] | None = None,
        expected_revision: int | None = None,
        expected_generation: int | None = None,
        operation_id: str | None = None,
    ) -> DesignVersion:
        target = await asyncio.to_thread(self.require_editor, target_id, user)
        digest = ""
        if operation_id is not None:
            digest = request_hash(
                "rollback" if rollback else "publish",
                operation_id,
                {
                    "expected_active_id": expected_active_id,
                    "expected_revision": expected_revision,
                    "expected_generation": expected_generation,
                    "expected_config": expected_config,
                },
            )
            with _map_repo_errors():
                replay = await asyncio.to_thread(
                    self._repo.operation_receipt,
                    target_id,
                    version_id,
                    user_id=user.id,
                    operation_id=operation_id,
                    request_hash=digest,
                    authorize=self._editor_check(target_id, user),
                )
            if replay is not None:
                return _with_preset_config(replay)
        version = await asyncio.to_thread(self._get_version, target_id, version_id, user)
        if not rollback and (version.config.get("sections") or version.config.get("chapters")):
            await self._validated_config(target_id, version.config)
        defaults = _config_defaults(target.id)
        if expected_config is None:
            expected_config = version.config
        elif rollback and (defaults | expected_config) == (
            defaults | _with_preset_config(version).config
        ):
            # Keep the repository comparison against the stored config under its lock.
            expected_config = version.config
        with _map_repo_errors():
            version = await asyncio.to_thread(
                self._repo.publish,
                target.id,
                version_id,
                actor=user.username,
                expected_version_id=expected_active_id,
                expected_config=expected_config,
                config_defaults=defaults,
                rollback=rollback,
                grant_user_id=user.id,
                authorize=self._editor_check(target_id, user),
                expected_revision=expected_revision,
                expected_generation=expected_generation,
                operation_id=operation_id,
                request_hash=digest,
            )
        return _with_preset_config(version)

    async def apply_edits(
        self,
        target_id: str,
        draft_id: str,
        user: User,
        *,
        expected_revision: int,
        operation_id: str,
        operations: list[dict[str, Any]],
        thread_id: str | None = None,
    ) -> DesignVersion:
        if not 1 <= len(operations) <= 50:
            raise OctopError(ErrorCode.AMOEBA_DESIGN_INVALID, "expected 1 to 50 operations")
        digest = request_hash(
            "edit", operation_id, {"expected_revision": expected_revision, "operations": operations}
        )
        authorize = self._editor_check(target_id, user)
        with _map_repo_errors():
            replay = await asyncio.to_thread(
                self._repo.operation_receipt,
                target_id,
                draft_id,
                user_id=user.id,
                operation_id=operation_id,
                request_hash=digest,
                authorize=authorize,
                thread_id=thread_id,
            )
        if replay is not None:
            return replay
        draft = await asyncio.to_thread(self.get_version, target_id, draft_id, user)
        frame = target_id == FRAME_ID
        config = draft.config
        if not draft.published and draft.revision == expected_revision:
            config = (
                apply_frame_edits(draft.config, operations)
                if frame
                else apply_page_edits(draft.config, operations)
            )
            prior = draft.config if frame else normalize_page(draft.config)
            if config == prior:
                config = draft.config
            elif frame or data_bindings(config).items() <= data_bindings(prior).items():
                config = validate_config(
                    config, frame=frame, metric_keys=bound_metric_keys(prior)
                ).model_dump(exclude_none=True)
            else:
                config = await self._validated_config(target_id, config)
        with _map_repo_errors():
            return await asyncio.to_thread(
                self._repo.apply_edits,
                target_id,
                draft_id,
                config=config,
                expected_revision=expected_revision,
                operation_id=operation_id,
                request_hash=digest,
                actor=user.username,
                user_id=user.id,
                authorize=authorize,
                thread_id=thread_id,
            )

    async def undo_edit(
        self,
        target_id: str,
        draft_id: str,
        user: User,
        *,
        expected_revision: int,
        operation_id: str,
        edit_operation_id: str,
        thread_id: str | None = None,
    ) -> DesignVersion:
        digest = request_hash(
            "undo",
            operation_id,
            {"expected_revision": expected_revision, "edit_operation_id": edit_operation_id},
        )
        with _map_repo_errors():
            return await asyncio.to_thread(
                self._repo.undo_edit,
                target_id,
                draft_id,
                expected_revision=expected_revision,
                operation_id=operation_id,
                edit_operation_id=edit_operation_id,
                request_hash=digest,
                actor=user.username,
                user_id=user.id,
                authorize=self._editor_check(target_id, user),
                thread_id=thread_id,
            )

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

    def create_tab(self, name: str, user: User, *, icon: str | None = None) -> DesignObject:
        self.require_manager(user)
        with _map_repo_errors():
            target = self._repo.create_tab(
                new_ulid(),
                name=_name(name),
                icon=icon,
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
        icon: str | None = None,
        view_scope: ViewScope | None = None,
    ) -> None:
        self.require_manager(user)
        with _map_repo_errors():
            self._repo.update_tab(
                target_id,
                name=None if name is None else _name(name),
                icon=icon,
                enabled=enabled,
                view_scope=view_scope,
                actor=user.username,
                grant_user_id=user.id,
                authorize=self._manager_check,
            )

    def empty_tab_ids(self, user: User) -> set[str]:
        self.require_manager(user)
        return self._repo.empty_tab_ids()

    def delete_tab(self, target_id: str, user: User) -> None:
        self.require_manager(user)
        with _map_repo_errors():
            self._repo.delete_tab(
                target_id,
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
