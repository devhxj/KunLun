"""Version management for the three-level dashboard."""

from __future__ import annotations

import asyncio
from functools import partial

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, ConfigDict, Field

from octop.api.deps import get_server, require_permission
from octop.infra.agents.experts.amoeba_maintainer import ensure_amoeba_board_maintainer
from octop.infra.amoeba.board_versions import AmoebaBoardVersions
from octop.infra.server import OctopServer
from octop.infra.users.identity import User

router = APIRouter(prefix="/board-versions")


class BoardVersionMeta(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str = Field(description="Public version ID")
    name: str = Field(description="Display name")
    note: str = Field(description="Change description")
    sdk_version: int = Field(description="Board SDK version required by the source")
    source_sha256: str = Field(description="SHA-256 of the UTF-8 source")
    created_by: int | None = Field(description="Submitter's user ID, if the account still exists")
    created_at: int = Field(description="Creation time in Unix seconds")
    archived: bool = Field(description="Whether the version is archived")


class BoardVersion(BoardVersionMeta):
    source: str = Field(description="Immutable React TSX source")


class ActiveBoardVersion(BaseModel):
    version: BoardVersion | None = Field(
        description="Published version, or null for the built-in board"
    )


class BoardVersionList(BaseModel):
    versions: list[BoardVersionMeta] = Field(
        description="Version history, including archived entries"
    )
    active_id: str | None = Field(
        description="Published version ID, or null for the built-in board"
    )


class MaintenanceExpert(BaseModel):
    agent_id: str = Field(description="Public ID of the caller's private maintenance expert")


class CreateBoardVersion(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(description="Display name, up to 80 characters")
    note: str = Field(default="", description="Change description, up to 500 characters")
    source: str = Field(description="React TSX source, up to 2 MiB in UTF-8")
    sdk_version: int = Field(strict=True, description="Required board SDK version (currently 1)")


class UpdateBoardVersion(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, description="New display name, up to 80 characters")
    note: str | None = Field(
        default=None, description="New change description, up to 500 characters"
    )
    archived: bool | None = Field(default=None, strict=True, description="New archive state")


class PublishBoardVersion(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version_id: str | None = Field(
        description="Version ID to publish, or null to restore the built-in board"
    )


def _service(server: OctopServer) -> AmoebaBoardVersions:
    assert server.services is not None
    return AmoebaBoardVersions(server.services.repos.amoeba_board_version_repo)


@router.get("/active", summary="Read the published dashboard version")
async def get_active_version(
    response: Response,
    _: User = Depends(require_permission("amoeba")),
    server: OctopServer = Depends(get_server),
) -> ActiveBoardVersion:
    response.headers["Cache-Control"] = "private, no-cache"
    version = await asyncio.get_running_loop().run_in_executor(None, _service(server).get_active)
    return ActiveBoardVersion(version=BoardVersion.model_validate(version) if version else None)


@router.put("/active", summary="Publish a dashboard version or restore the built-in board")
async def set_active_version(
    body: PublishBoardVersion,
    user: User = Depends(require_permission("amoeba_edit")),
    server: OctopServer = Depends(get_server),
) -> ActiveBoardVersion:
    """Requires amoeba_edit. The selected version becomes the default for all board viewers."""
    version = await asyncio.get_running_loop().run_in_executor(
        None, partial(_service(server).set_active, body.version_id, actor=user.username)
    )
    return ActiveBoardVersion(version=BoardVersion.model_validate(version) if version else None)


@router.post("/maintenance-expert", summary="Ensure the caller's dashboard maintenance expert")
async def maintenance_expert(
    start: bool = True,
    user: User = Depends(require_permission("amoeba_edit")),
    server: OctopServer = Depends(get_server),
) -> MaintenanceExpert:
    """Use start=false to provision the expert without starting the chat runtime."""
    assert server.app_runtime is not None
    row = await ensure_amoeba_board_maintainer(
        registry=server.app_runtime.agent_registry,
        catalog=server.expert_catalog,
        user=user,
        start=start,
    )
    return MaintenanceExpert(agent_id=row.agent_id)


@router.get("", summary="List dashboard version metadata and current publication")
async def list_versions(
    _: User = Depends(require_permission("amoeba_edit")),
    server: OctopServer = Depends(get_server),
) -> BoardVersionList:
    versions, active_id = await asyncio.get_running_loop().run_in_executor(
        None, _service(server).list_versions
    )
    return BoardVersionList(
        versions=[BoardVersionMeta.model_validate(version) for version in versions],
        active_id=active_id,
    )


@router.post("", status_code=201, summary="Create an unpublished dashboard version")
async def create_version(
    body: CreateBoardVersion,
    user: User = Depends(require_permission("amoeba_edit")),
    server: OctopServer = Depends(get_server),
) -> BoardVersion:
    version = await asyncio.get_running_loop().run_in_executor(
        None,
        partial(
            _service(server).create,
            name=body.name,
            note=body.note,
            source=body.source,
            sdk_version=body.sdk_version,
            created_by=user.id,
            actor=user.username,
        ),
    )
    return BoardVersion.model_validate(version)


@router.get("/{version_id}", summary="Read dashboard version metadata and source")
async def get_version(
    version_id: str,
    _: User = Depends(require_permission("amoeba_edit")),
    server: OctopServer = Depends(get_server),
) -> BoardVersion:
    version = await asyncio.get_running_loop().run_in_executor(
        None, _service(server).get, version_id
    )
    return BoardVersion.model_validate(version)


@router.patch(
    "/{version_id}", summary="Rename, describe, archive, or unarchive a dashboard version"
)
async def update_version(
    version_id: str,
    body: UpdateBoardVersion,
    user: User = Depends(require_permission("amoeba_edit")),
    server: OctopServer = Depends(get_server),
) -> BoardVersionMeta:
    version = await asyncio.get_running_loop().run_in_executor(
        None,
        partial(
            _service(server).update,
            version_id,
            actor=user.username,
            name=body.name,
            note=body.note,
            archived=body.archived,
        ),
    )
    return BoardVersionMeta.model_validate(version)
