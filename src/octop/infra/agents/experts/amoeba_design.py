"""Private, per-target dashboard design experts."""

from __future__ import annotations

import re
from typing import TYPE_CHECKING

from octop.infra.agents.settings.tool_catalog import BUILTIN_TOOL_CATALOG
from octop.infra.errors import ErrorCode, OctopError

if TYPE_CHECKING:
    from octop.infra.agents.experts.catalog import ExpertCatalog
    from octop.infra.agents.manager import AgentManager
    from octop.infra.db.repos.agents import AgentRow
    from octop.infra.users.identity import User

DESIGN_EXPERT_PREFIX = "amdesign-"
FRAME_TEMPLATE = "amoeba-frame-designer"
TAB_TEMPLATE = "amoeba-tab-designer"
DESIGN_TEMPLATES = frozenset({FRAME_TEMPLATE, TAB_TEMPLATE})
DESIGN_TOOLS_DISABLED = frozenset(entry.name for entry in BUILTIN_TOOL_CATALOG) - {
    "ls",
    "read_file",
    "glob",
    "grep",
    "write_todos",
    "write_file",
    "edit_file",
    "ask_user_question",
}
_AGENT_ID = re.compile(r"amdesign-([0-9]+)-([a-zA-Z0-9_-]+)")
DRAFT_PATH = re.compile(r"/?design-drafts/([a-zA-Z0-9_-]+)/draft\.json")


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


async def ensure_design_expert(
    registry: AgentManager,
    catalog: ExpertCatalog | None,
    user: User,
    target: str,
) -> AgentRow:
    from octop.infra.agents.experts.catalog import (  # noqa: PLC0415
        build_create_spec_from_expert,
        resolve_expert_agent_name,
    )

    template = FRAME_TEMPLATE if target == "frame" else TAB_TEMPLATE
    agent_id = f"{DESIGN_EXPERT_PREFIX}{user.id}-{target}"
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
    if row.user_id != user.id or design_expert_target(row) != target:
        raise OctopError(ErrorCode.AGENT_ID_TAKEN, "dashboard design expert ID is occupied")
    if not row.enabled:
        raise OctopError(ErrorCode.FORBIDDEN, "dashboard design expert is disabled")
    await registry.start(agent_id)
    registry.get_agent(agent_id)
    return row
