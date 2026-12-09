"""Target-bound expert conversations and draft file submission."""

from __future__ import annotations

import asyncio
import json
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field, model_validator

from octop.api.common.workspace import require_agent_workspace
from octop.api.deps import current_user, get_server
from octop.api.routers.amoeba_design import DesignVersionResponse
from octop.infra.agents.experts.amoeba_design import (
    DRAFT_PATH,
    TAB_EXPERT_TARGET,
    design_expert_target,
    ensure_design_expert,
)
from octop.infra.amoeba.design import AmoebaDesign
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.server import OctopServer
from octop.infra.users.identity import User

router = APIRouter(prefix="/design")


class DesignExpertResponse(BaseModel):
    agent_id: str = Field(description="Private expert agent for this user and design target")
    metrics: dict[str, str] = Field(
        description="Legacy field. Experts read metrics from Amoeba MCP."
    )


class DesignExpertFileRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    agent_id: str
    path: str = Field(max_length=240, description="Design draft path in the expert workspace")
    draft_id: str | None = None
    expected_config: dict[str, Any] | None = None

    @model_validator(mode="after")
    def require_update_fields_together(self) -> DesignExpertFileRequest:
        if (self.draft_id is None) != (self.expected_config is None):
            raise ValueError("draft_id and expected_config must be supplied together")
        return self


class DesignExpertDraftFile(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    name: str = Field(min_length=1, max_length=80)
    base_version_id: str | None
    config: dict[str, Any]


@router.post("/targets/{target}/expert", summary="Open the private design expert for a target")
async def open_expert(
    target: str,
    user: User = Depends(current_user),
    server: OctopServer = Depends(get_server),
) -> DesignExpertResponse:
    assert server.services is not None
    assert server.app_runtime is not None
    service = AmoebaDesign(server.services)
    await asyncio.to_thread(service.require_editor, target, user)
    row = await ensure_design_expert(
        server.app_runtime.agent_registry, server.expert_catalog, user, target
    )
    return DesignExpertResponse(agent_id=row.agent_id, metrics={})


def _draft_file(source: str) -> DesignExpertDraftFile:
    try:
        if len(source.encode()) > 64 * 1024:
            raise OctopError(
                ErrorCode.AMOEBA_DESIGN_INVALID, "dashboard design JSON exceeds 64 KiB"
            )
        return DesignExpertDraftFile.model_validate(json.loads(source))
    except (ValueError, RecursionError) as exc:
        raise OctopError(ErrorCode.AMOEBA_DESIGN_INVALID, "invalid dashboard design JSON") from exc


@router.post(
    "/expert-drafts",
    status_code=201,
    summary="Submit an expert workspace file as a new or existing design draft",
)
async def submit_expert_file(
    body: DesignExpertFileRequest,
    user: User = Depends(current_user),
    server: OctopServer = Depends(get_server),
) -> DesignVersionResponse:
    """The expert agent and owning conversation determine the draft's target."""
    assert server.services is not None
    assert server.app_runtime is not None
    row = server.app_runtime.agent_registry.get_row(body.agent_id)
    target = design_expert_target(row) if row is not None and row.user_id == user.id else None
    if row is None or target is None:
        raise OctopError(ErrorCode.FORBIDDEN, "dashboard design expert is not owned by user")
    if target not in {"frame", TAB_EXPERT_TARGET}:
        raise OctopError(ErrorCode.FORBIDDEN, "legacy tab conversations are read-only")
    service = AmoebaDesign(server.services)
    match = DRAFT_PATH.fullmatch(body.path.replace("\\", "/"))
    if match is None:
        raise OctopError(ErrorCode.AMOEBA_DESIGN_INVALID, "invalid dashboard design draft path")
    thread = await asyncio.to_thread(server.services.repos.thread_repo.get, match[1])
    if (
        thread is None
        or thread.agent_id != row.agent_id
        or thread.user_id != user.id
        or thread.channel_type != "dashboard"
    ):
        raise OctopError(ErrorCode.NOT_FOUND, "dashboard design conversation not found")
    if target == TAB_EXPERT_TARGET:
        if body.draft_id is None:
            raise OctopError(ErrorCode.AMOEBA_DESIGN_INVALID, "tab expert requires a bound draft")
        bound = await asyncio.to_thread(
            service.require_bound_expert_draft, thread.thread_id, user, expected_id=body.draft_id
        )
        target = bound.object_id
    else:
        await asyncio.to_thread(service.require_editor, target, user)
    workspace = await require_agent_workspace(body.agent_id, user=user, server=server)
    source = await workspace.aread_text(match[0].lstrip("/"))
    if source is None:
        raise OctopError(ErrorCode.NOT_FOUND, "dashboard design draft file not found")
    draft = _draft_file(source)
    if body.draft_id is not None and body.expected_config is not None:
        version = await service.update_draft(
            target,
            body.draft_id,
            user,
            base_version_id=draft.base_version_id,
            config=draft.config,
            expected_config=body.expected_config,
            expert=True,
        )
        return DesignVersionResponse.model_validate(version)
    version = await service.save_draft(
        target,
        user,
        name=draft.name,
        base_version_id=draft.base_version_id,
        config=draft.config,
        expert=True,
    )
    return DesignVersionResponse.model_validate(version)
