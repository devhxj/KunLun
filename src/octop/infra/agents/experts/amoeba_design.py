"""Private dashboard design experts."""

from __future__ import annotations

import asyncio
import logging
import re
from pathlib import Path
from typing import TYPE_CHECKING

from octop.infra.agents.settings.tool_catalog import BUILTIN_TOOL_CATALOG
from octop.infra.errors import ErrorCode, OctopError

if TYPE_CHECKING:
    from octop.infra.agents.experts.catalog import ExpertCatalog
    from octop.infra.agents.manager import AgentManager
    from octop.infra.db.repos.agents import AgentRow
    from octop.infra.db.services import SharedServices
    from octop.infra.users.identity import User

DESIGN_EXPERT_PREFIX = "amdesign-"
FRAME_TEMPLATE = "amoeba-frame-designer"
TAB_TEMPLATE = "amoeba-tab-designer"
TAB_EXPERT_TARGET = "tabs"
FRAME_DESIGN_SKILL = "amoeba-frame-design"
TAB_DESIGN_SKILL = "amoeba-tab-design"
DESIGN_TEMPLATES = frozenset({FRAME_TEMPLATE, TAB_TEMPLATE})
DESIGN_TOOLS_DISABLED = frozenset(entry.name for entry in BUILTIN_TOOL_CATALOG) - {
    "ls",
    "read_file",
    "glob",
    "grep",
    "write_todos",
    "ask_user_question",
    "task",
}
_AGENT_ID = re.compile(r"amdesign-([0-9]+)-([a-zA-Z0-9_-]+)")
DRAFT_PATH = re.compile(r"/?design-drafts/([a-zA-Z0-9_-]+)/draft\.json")


def design_reviewer_for_target(target: str | None) -> str | None:
    if target == "frame":
        return "amoeba-frame-reviewer"
    if target == TAB_EXPERT_TARGET:
        return "amoeba-tab-reviewer"
    return None


def design_tools_disabled(target: str | None, disabled: set[str]) -> set[str]:
    disabled = disabled | DESIGN_TOOLS_DISABLED
    if design_reviewer_for_target(target) is not None:
        disabled.discard("task")
    else:
        disabled.add("task")
    return disabled


def design_skill_for_target(target: str | None) -> str | None:
    if target == "frame":
        return FRAME_DESIGN_SKILL
    if target == TAB_EXPERT_TARGET:
        return TAB_DESIGN_SKILL
    return None


def design_expert_target(row: AgentRow) -> str | None:
    agent_id = getattr(row, "agent_id", None)
    match = _AGENT_ID.fullmatch(agent_id) if isinstance(agent_id, str) else None
    if match is None or row.user_id is None or match[1] != str(row.user_id):
        return None
    target = match[2]
    template = FRAME_TEMPLATE if target == "frame" else TAB_TEMPLATE
    if row.template_name != template or row.kind != "expert" or row.is_shared:
        return None
    return target


def is_retired_design_expert(row: AgentRow) -> bool:
    from octop.infra.agents.experts.amoeba_maintainer import is_amoeba_board_maintainer

    return is_amoeba_board_maintainer(row) or design_expert_target(row) not in (
        None,
        "frame",
        TAB_EXPERT_TARGET,
    )


async def ensure_design_expert(
    registry: AgentManager,
    catalog: ExpertCatalog | None,
    user: User,
    target: str,
    *,
    start: bool = True,
) -> AgentRow:
    from octop.infra.agents.experts.catalog import (  # noqa: PLC0415
        build_create_spec_from_expert,
        resolve_expert_agent_name,
    )

    expert_target = "frame" if target == "frame" else TAB_EXPERT_TARGET
    template = FRAME_TEMPLATE if expert_target == "frame" else TAB_TEMPLATE
    agent_id = f"{DESIGN_EXPERT_PREFIX}{user.id}-{expert_target}"
    row = registry.get_row(agent_id)
    if row is None:
        expert = catalog.get(template) if catalog is not None else None
        if expert is None:
            raise OctopError(ErrorCode.EXPERT_TEMPLATE_NOT_FOUND, f"expert {template!r} not found")
        label = resolve_expert_agent_name(expert, template, locale=user.locale)
        while row is None:
            names = {
                existing.name for existing in registry.list_agents(user.id, include_disabled=True)
            }
            name = label
            suffix = 2
            while name in names:
                name = f"{label} ({suffix})"
                suffix += 1
            spec = build_create_spec_from_expert(
                expert_id=template,
                expert=expert,
                user_id=user.id,
                name=name,
                locale=user.locale,
                agent_id=agent_id,
                mcp_servers=[],
                config_extra={
                    "backend": {"type": "filesystem", "virtual_mode": True},
                    "tools_disabled": sorted(DESIGN_TOOLS_DISABLED),
                    "memory": {"memory_enabled": False},
                },
            )
            try:
                row = await registry.create(spec, start_agent=False, allow_amoeba_design_id=True)
            except OctopError as exc:
                if exc.code not in {ErrorCode.AGENT_ID_TAKEN, ErrorCode.AGENT_NAME_TAKEN}:
                    raise
                row = registry.get_row(agent_id)
                if row is None and exc.code == ErrorCode.AGENT_ID_TAKEN:
                    raise
    if row.user_id != user.id or design_expert_target(row) != expert_target:
        raise OctopError(ErrorCode.AGENT_ID_TAKEN, "dashboard design expert ID is occupied")
    if not row.enabled:
        raise OctopError(ErrorCode.FORBIDDEN, "dashboard design expert is disabled")
    if start:
        await registry.start(agent_id)
        registry.get_agent(agent_id)
    return row


async def remove_retired_design_experts(
    services: SharedServices, registry: AgentManager, catalog: ExpertCatalog | None
) -> None:
    """Remove retired experts and provision the account designer for former tab owners."""
    from octop.infra.agents.workspace.dir import agent_host_data_dirs, workspace_dir_from_config
    from octop.infra.users.identity import User  # noqa: PLC0415

    repo = services.repos.agent_repo
    rows = await asyncio.to_thread(repo.list_all)
    retired = []
    owners: set[int] = set()
    for row in rows:
        if is_retired_design_expert(row):
            if (
                design_expert_target(row) is not None
                and row.user_id is not None
                and (row.enabled or row.last_state == "archived")
            ):
                owners.add(row.user_id)
            retired.append(row)
    if not retired:
        return

    paths = services.paths
    retired_ids = {row.agent_id for row in retired}

    def managed_dirs(agent_id: str) -> set[Path]:
        cfg = registry.get_config(agent_id)
        return set(agent_host_data_dirs(cfg, paths=paths, agent_id=agent_id))

    def workspace_dir(agent_id: str) -> Path:
        cfg = registry.get_config(agent_id)
        return workspace_dir_from_config(
            cfg, paths=paths, agent_id=agent_id, ensure=False
        ).resolve()

    protected = {
        directory
        for row in rows
        if row.agent_id not in retired_ids
        for directory in (workspace_dir(row.agent_id), *managed_dirs(row.agent_id))
    }
    for row in retired:
        agent_id = row.agent_id
        approved = {
            directory
            for directory in managed_dirs(agent_id)
            if directory.name == agent_id
            and not any(
                directory.is_relative_to(keep) or keep.is_relative_to(directory)
                for keep in protected
            )
        }
        try:
            await registry.delete(agent_id, retired_workspace_dirs=approved)
        except (OSError, OctopError):
            logging.getLogger(__name__).exception("Could not remove retired expert %s", agent_id)
    for owner_id in sorted(owners):
        owner = await asyncio.to_thread(services.user_repo.get, owner_id)
        if owner is None or owner.disabled:
            continue
        if registry.get_row(f"{DESIGN_EXPERT_PREFIX}{owner_id}-{TAB_EXPERT_TARGET}") is None:
            user = User(
                owner.id,
                owner.username,
                owner.role,
                owner.display_name,
                owner.locale,
                owner.permissions,
            )
            try:
                await ensure_design_expert(registry, catalog, user, TAB_EXPERT_TARGET, start=False)
            except OctopError as exc:
                # Opening a draft retries if account policy prevented the upgrade.
                logging.getLogger(__name__).warning(
                    "Tab designer provisioning deferred for user %s: %s", owner_id, exc.code.value
                )
