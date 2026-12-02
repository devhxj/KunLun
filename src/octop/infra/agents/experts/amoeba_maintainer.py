"""Provision the private three-level dashboard maintainer for an authorized board editor."""

from __future__ import annotations

import asyncio
import json
from hashlib import sha256
from pathlib import Path
from typing import TYPE_CHECKING

from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.permissions import user_has_permission

if TYPE_CHECKING:
    from octop_harness.backends.workspace import BackendWorkspace

    from octop.infra.agents.experts.catalog import ExpertCatalog
    from octop.infra.agents.manager import AgentManager
    from octop.infra.db.repos.agents import AgentRow
    from octop.infra.users.identity import User

AMOEBA_BOARD_MAINTAINER_TEMPLATE = "amoeba-board-maintainer"
AMOEBA_BOARD_MAINTAINER_PREFIX = f"{AMOEBA_BOARD_MAINTAINER_TEMPLATE}-"


async def upgrade_maintainer_conversation(workspace: BackendWorkspace) -> None:
    """Retire the former manual-create instructions in already provisioned experts."""
    from octop.infra.agents.experts.catalog import (  # noqa: PLC0415
        read_workspace_manifest_text,
        workspace_manifest_rel,
    )

    template = Path(__file__).with_name("library") / AMOEBA_BOARD_MAINTAINER_TEMPLATE
    soul = await workspace.aread_text("SOUL.md")
    if soul and sha256(soul.replace("\r\n", "\n").encode()).hexdigest() in {
        "2e5b676e332be80d97f69f7d78c4844341c6b55b26f7764b81fd527a454edf1b",
        "3ebf0cb964c36e1e2265ce97cf23a5a032ff1e1ed871ce1f587076701ac6c7d0",
    }:
        await workspace.aupload_bytes(
            "SOUL.md", await asyncio.to_thread((template / "SOUL.md").read_bytes)
        )

    raw = await read_workspace_manifest_text(workspace)
    if not raw:
        return
    data = json.loads(raw)
    greetings = data.get("welcome_message")
    if not isinstance(greetings, dict):
        return
    legacy = {
        "zh": "可以先讨论当前看板。准备动手时，点「创建新版本」，选择历史版本或全新创建，我会继续编辑这份草稿。",
        "en": "Discuss the displayed board, then choose Create new version and select a starting point. I will work on that draft.",
    }
    languages = [lang for lang, text in legacy.items() if greetings.get(lang) == text]
    if languages:
        latest = json.loads(await asyncio.to_thread((template / "manifest.json").read_bytes))
        for lang in languages:
            greetings[lang] = latest["welcome_message"][lang]
        await workspace.aupload_bytes(
            workspace_manifest_rel(workspace),
            json.dumps(data, ensure_ascii=False, indent=2).encode(),
        )


def amoeba_board_maintainer_id(user_id: int) -> str:
    return f"{AMOEBA_BOARD_MAINTAINER_PREFIX}{user_id}"


def is_amoeba_board_maintainer(row: AgentRow) -> bool:
    return (
        row.user_id is not None
        and row.agent_id == amoeba_board_maintainer_id(row.user_id)
        and row.template_name == AMOEBA_BOARD_MAINTAINER_TEMPLATE
        and row.kind == "expert"
        and not row.is_shared
    )


async def ensure_amoeba_board_maintainer(
    *,
    registry: AgentManager,
    catalog: ExpertCatalog | None,
    user: User,
    start: bool = False,
) -> AgentRow:
    from octop.infra.agents.experts.catalog import (  # noqa: PLC0415
        build_create_spec_from_expert,
        resolve_expert_agent_name,
    )

    if not user_has_permission(user, "amoeba_edit"):
        raise OctopError(
            ErrorCode.FORBIDDEN, "permission required", details={"permission": "amoeba_edit"}
        )
    agent_id = amoeba_board_maintainer_id(user.id)
    row = registry.get_row(agent_id)
    if row is None:
        template = AMOEBA_BOARD_MAINTAINER_TEMPLATE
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
                config_extra={"backend": {"type": "filesystem", "virtual_mode": True}},
            )
            try:
                row = await registry.create(
                    spec, start_agent=False, allow_amoeba_maintainer_id=True
                )
            except OctopError as exc:
                if exc.code not in {ErrorCode.AGENT_ID_TAKEN, ErrorCode.AGENT_NAME_TAKEN}:
                    raise
                row = registry.get_row(agent_id)
                if row is None and exc.code == ErrorCode.AGENT_ID_TAKEN:
                    raise

    if row.user_id != user.id or not is_amoeba_board_maintainer(row):
        raise OctopError(ErrorCode.AGENT_ID_TAKEN, "dashboard maintenance expert ID is occupied")
    if start:
        if not row.enabled:
            raise OctopError(ErrorCode.FORBIDDEN, "dashboard maintenance expert is disabled")
        await registry.start(agent_id)
        registry.get_agent(agent_id)
    return row
