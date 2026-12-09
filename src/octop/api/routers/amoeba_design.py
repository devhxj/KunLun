"""V3 dashboard design, publication, and management endpoints."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from datetime import date as CalendarDate
from functools import partial
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, ConfigDict, Field, field_serializer

from octop.api.deps import get_server, require_permission
from octop.infra.amoeba.bound_tab_data import BindingMode, BindingResult, BoundTabData
from octop.infra.amoeba.design import FRAME_ID, AmoebaDesign, TabAccess, ViewScope
from octop.infra.amoeba.design_config import FrameConfig, TabConfig
from octop.infra.amoeba.design_page import component_catalog
from octop.infra.server import OctopServer
from octop.infra.users.identity import User

router = APIRouter(prefix="/design")
Viewer = Annotated[User, Depends(require_permission("amoeba"))]
Server = Annotated[OctopServer, Depends(get_server)]


async def _design(server: Server) -> AmoebaDesign:
    assert server.services is not None
    return AmoebaDesign(server.services)


Design = Annotated[AmoebaDesign, Depends(_design)]


def _config_json(config: FrameConfig | TabConfig | None) -> dict[str, Any] | None:
    return config.model_dump(exclude_none=True) if config is not None else None


async def _run[**P, T](fn: Callable[P, T], /, *args: P.args, **kwargs: P.kwargs) -> T:
    return await asyncio.get_running_loop().run_in_executor(None, partial(fn, *args, **kwargs))


class DesignTabResponse(BaseModel):
    id: str
    name: str
    icon: str | None = Field(description="Tab icon, or null to use the default for this tab")
    enabled: bool
    can_view: bool
    view_scope: ViewScope
    can_edit: bool = Field(description="Whether the current caller can edit this tab")
    active_version_id: str | None = Field(description="Published version of this tab")
    active_revision: int | None
    publication_generation: int
    config: TabConfig | None = Field(description="Published configuration of this tab")

    serialize_config = field_serializer("config")(_config_json)


class DesignManifestResponse(BaseModel):
    authorization_scope: str
    frame: FrameConfig
    frame_version_id: str
    frame_publication_generation: int
    can_design_frame: bool
    can_manage_tabs: bool
    tabs: list[DesignTabResponse] = Field(
        description="Enabled tabs and disabled tabs the caller can edit"
    )


class DesignGrants(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    role_ids: list[str]
    user_ids: list[int]
    department_ids: list[int] = Field(default_factory=list)


class ReplaceDesignGrants(DesignGrants):
    access: TabAccess = "edit"
    expected: DesignGrants | None = Field(
        default=None, description="Previously read grants. A mismatch returns HTTP 409."
    )


class ManagedDesignTab(DesignTabResponse):
    can_delete: bool = Field(description="Whether the tab has no drafts or publication history")
    grants: DesignGrants
    view_grants: DesignGrants


class DesignRoleCandidate(BaseModel):
    id: str
    name: str


class DesignUserCandidate(BaseModel):
    id: int
    name: str
    role_id: str
    can_view: bool = Field(description="Whether the account can currently open the dashboard")
    department_ids: list[int]


class DesignDepartmentCandidate(BaseModel):
    id: int
    name: str
    parent_id: int | None


class DesignCatalogResponse(BaseModel):
    tabs: list[ManagedDesignTab]
    roles: list[DesignRoleCandidate]
    users: list[DesignUserCandidate]
    departments: list[DesignDepartmentCandidate]


class DesignVersionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    target: str = Field(validation_alias="object_id", description="Owning frame or tab ID")
    name: str
    config: FrameConfig | TabConfig
    base_version_id: str | None = Field(description="Published version used as the draft's base")
    base_active_id: str | None
    base_generation: int | None
    revision: int
    created_by: int | None
    created_at: int = Field(description="Creation time in Unix seconds")
    published: bool = Field(description="Whether this version has been published at least once")

    serialize_config = field_serializer("config")(_config_json)


class DesignHistoryResponse(BaseModel):
    active_id: str | None
    publication_generation: int
    versions: list[DesignVersionResponse]


class _DesignRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


TabIcon = Annotated[str, Field(min_length=1, max_length=16, description="Tab icon as an emoji")]


class CreateDesignTab(_DesignRequest):
    name: str = Field(description="Tab label, 1 to 80 characters after trimming")
    icon: TabIcon | None = None


class CreatedDesignTab(BaseModel):
    id: str


class UpdateDesignTab(_DesignRequest):
    name: str | None = None
    icon: TabIcon | None = None
    enabled: bool | None = None
    view_scope: ViewScope | None = None


class DesignTabOrder(_DesignRequest):
    ids: list[str] = Field(description="All business tabs, in their desired order")
    expected_ids: list[str] | None = Field(
        default=None, description="Previously read tab order. A mismatch returns HTTP 409."
    )


class CreateDesignDraft(_DesignRequest):
    name: str = Field(description="Version label, 1 to 80 characters after trimming")
    config: dict[str, Any] = Field(
        description="Declarative FrameConfig or TabConfig for the target"
    )
    base_version_id: str | None = Field(description="Published version when design began")
    expected_generation: int | None = Field(default=None, ge=0)


class ApplyDesignEdits(_DesignRequest):
    expected_revision: int = Field(ge=0)
    operation_id: str = Field(min_length=1, max_length=128)
    operations: list[dict[str, Any]] = Field(min_length=1, max_length=48)


class BindingFilters(_DesignRequest):
    date: CalendarDate | None = Field(default=None, strict=False)
    site: int | None = Field(default=None, gt=0)
    department: int | None = Field(default=None, gt=0)


class QueryBinding(_DesignRequest):
    mode: BindingMode
    revision: int = Field(ge=0)
    department_id: int | None = Field(default=None, gt=0)
    date_from: CalendarDate = Field(strict=False)
    date_to: CalendarDate = Field(strict=False)
    filters: BindingFilters = Field(default_factory=BindingFilters)


class UpdateDesignDraft(_DesignRequest):
    config: dict[str, Any]
    expected_config: dict[str, Any] = Field(
        description="Draft configuration last seen by the caller"
    )
    base_version_id: str | None = Field(description="Published version when design began")


class PublishDesignVersion(_DesignRequest):
    version_id: str
    expected_active_id: str | None = Field(description="Published version the caller has seen")
    expected_config: dict[str, Any] | None = Field(
        default=None, description="Version configuration last seen by the caller"
    )
    rollback: bool = Field(default=False, description="Restore a previously published version")
    expected_revision: int | None = Field(default=None, ge=0)
    expected_generation: int | None = Field(default=None, ge=0)
    operation_id: str | None = Field(default=None, min_length=1, max_length=128)


def _manifest(design: AmoebaDesign, user: User) -> DesignManifestResponse:
    tabs = []
    frame = None
    frame_generation = 0
    can_edit_frame = False
    for target, version, can_edit, can_view in design.published_objects(user):
        if target.id == FRAME_ID:
            frame = version
            frame_generation = target.publication_generation
            can_edit_frame = can_edit
        elif (target.enabled and can_view) or can_edit:
            tabs.append(
                DesignTabResponse(
                    id=target.id,
                    name=target.name,
                    icon=target.icon,
                    enabled=target.enabled,
                    can_view=can_view,
                    view_scope=target.view_scope,
                    can_edit=can_edit,
                    active_version_id=target.published_version_id,
                    active_revision=version.revision if version else None,
                    publication_generation=target.publication_generation,
                    config=TabConfig.model_validate(version.config) if version else None,
                )
            )
    assert frame is not None  # Seeded and published by the database migration.
    return DesignManifestResponse(
        authorization_scope=design.authorization_scope(user),
        frame=FrameConfig.model_validate(frame.config),
        frame_version_id=frame.id,
        frame_publication_generation=frame_generation,
        can_design_frame=can_edit_frame,
        can_manage_tabs=design.can_manage(user),
        tabs=tabs,
    )


def _catalog(design: AmoebaDesign, user: User) -> DesignCatalogResponse:
    role_candidates, user_candidates, departments = design.candidates(user)
    empty_tab_ids = design.empty_tab_ids(user)
    tabs = []
    for target, version, can_edit, can_view in design.published_objects(user):
        if target.id == FRAME_ID:
            continue
        grants_by_access = {}
        for access in ("edit", "view"):
            grants = design.grants(target.id, user, access=access)
            grants_by_access[access] = DesignGrants(
                role_ids=[grant.role_id for grant in grants if grant.role_id is not None],
                user_ids=[grant.user_id for grant in grants if grant.user_id is not None],
                department_ids=[
                    grant.department_id for grant in grants if grant.department_id is not None
                ],
            )
        tabs.append(
            ManagedDesignTab(
                id=target.id,
                can_delete=target.id in empty_tab_ids and version is None,
                name=target.name,
                icon=target.icon,
                enabled=target.enabled,
                can_view=can_view,
                view_scope=target.view_scope,
                can_edit=can_edit,
                active_version_id=target.published_version_id,
                active_revision=version.revision if version and can_view else None,
                publication_generation=target.publication_generation,
                config=TabConfig.model_validate(version.config) if version and can_view else None,
                grants=grants_by_access["edit"],
                view_grants=grants_by_access["view"],
            )
        )
    return DesignCatalogResponse(
        tabs=tabs,
        roles=[
            DesignRoleCandidate(id=row.user_role_id, name=row.user_role_name)
            for row in role_candidates
        ],
        users=[
            DesignUserCandidate(
                id=row.id,
                name=row.display_name or row.username,
                role_id=row.role,
                can_view=can_view,
                department_ids=department_ids,
            )
            for row, can_view, department_ids in user_candidates
        ],
        departments=[
            DesignDepartmentCandidate(id=row.department_id, name=row.name, parent_id=row.parent_id)
            for row in departments
        ],
    )


@router.get("/manifest", summary="Read the published V3 design and caller capabilities")
async def get_manifest(design: Design, user: Viewer, response: Response) -> DesignManifestResponse:
    response.headers["Cache-Control"] = "private, no-store"
    return await _run(_manifest, design, user)


@router.get("/catalog", summary="Read tab management and grant options")
async def get_catalog(design: Design, user: Viewer, response: Response) -> DesignCatalogResponse:
    response.headers["Cache-Control"] = "private, no-store"
    return await _run(_catalog, design, user)


@router.post("/tabs", status_code=201, summary="Create a disabled business tab")
async def create_tab(body: CreateDesignTab, design: Design, user: Viewer) -> CreatedDesignTab:
    return CreatedDesignTab(id=(await _run(design.create_tab, body.name, user, icon=body.icon)).id)


@router.patch(
    "/tabs/{target_id}", status_code=204, summary="Update a business tab's name, icon or visibility"
)
async def update_tab(target_id: str, body: UpdateDesignTab, design: Design, user: Viewer) -> None:
    await _run(
        design.update_tab,
        target_id,
        user,
        name=body.name,
        icon=body.icon,
        enabled=body.enabled,
        view_scope=body.view_scope,
    )


@router.delete("/tabs/{target_id}", status_code=204, summary="Delete an empty business tab")
async def delete_tab(target_id: str, design: Design, user: Viewer) -> None:
    await _run(design.delete_tab, target_id, user)


@router.put("/order", status_code=204, summary="Reorder all business tabs")
async def reorder_tabs(body: DesignTabOrder, design: Design, user: Viewer) -> None:
    await _run(design.reorder_tabs, body.ids, user, expected_ids=body.expected_ids)


@router.put(
    "/tabs/{target_id}/grants", status_code=204, summary="Replace a tab's viewing or editing grants"
)
async def set_grants(
    target_id: str, body: ReplaceDesignGrants, design: Design, user: Viewer
) -> None:
    expected = (
        (body.expected.role_ids, body.expected.user_ids, body.expected.department_ids)
        if body.expected
        else None
    )
    await _run(
        design.replace_grants,
        target_id,
        user,
        role_ids=body.role_ids,
        user_ids=body.user_ids,
        department_ids=body.department_ids,
        access=body.access,
        expected=expected,
    )


@router.get(
    "/static-boards/{board_id}/content",
    summary="Read a shared dashboard snapshot",
    response_class=Response,
    responses={200: {"content": {"application/octet-stream": {}}}},
)
async def read_static(board_id: UUID, design: Design, user: Viewer) -> Response:
    return Response(
        content=await _run(design.read_static, board_id, user),
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": 'attachment; filename="dashboard.html"',
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
        },
    )


@router.get(
    "/targets/{target_id}/versions", summary="Read the target's draft and publication history"
)
async def get_history(
    target_id: str, design: Design, user: Viewer, response: Response
) -> DesignHistoryResponse:
    response.headers["Cache-Control"] = "private, no-store"
    active, generation, versions = await _run(design.history_with_generation, target_id, user)
    return DesignHistoryResponse(
        active_id=active,
        publication_generation=generation,
        versions=[DesignVersionResponse.model_validate(version) for version in versions],
    )


@router.get(
    "/targets/{target_id}/versions/{version_id}",
    summary="Read a specific design draft or version",
    response_model=DesignVersionResponse,
    responses={204: {"description": "The draft revision has not changed"}},
)
async def get_version(
    target_id: str,
    version_id: str,
    design: Design,
    user: Viewer,
    response: Response,
    after_revision: Annotated[int | None, Query(ge=0)] = None,
) -> DesignVersionResponse | Response:
    response.headers["Cache-Control"] = "private, no-store"
    version = await _run(design.get_version, target_id, version_id, user)
    if not version.published and after_revision == version.revision:
        return Response(status_code=204, headers={"Cache-Control": "private, no-store"})
    return DesignVersionResponse.model_validate(version)


@router.post(
    "/targets/{target_id}/versions", status_code=201, summary="Save a declarative design draft"
)
async def save_draft(
    target_id: str, body: CreateDesignDraft, design: Design, user: Viewer
) -> DesignVersionResponse:
    version = await design.save_draft(
        target_id,
        user,
        name=body.name,
        base_version_id=body.base_version_id,
        config=body.config,
        expected_generation=body.expected_generation,
    )
    return DesignVersionResponse.model_validate(version)


@router.patch(
    "/targets/{target_id}/versions/{version_id}", summary="Update an unpublished design draft"
)
async def update_draft(
    target_id: str, version_id: str, body: UpdateDesignDraft, design: Design, user: Viewer
) -> DesignVersionResponse:
    version = await design.update_draft(
        target_id,
        version_id,
        user,
        base_version_id=body.base_version_id,
        config=body.config,
        expected_config=body.expected_config,
    )
    return DesignVersionResponse.model_validate(version)


@router.put(
    "/targets/{target_id}/publish", summary="Publish a draft or restore a published version"
)
async def publish(
    target_id: str, body: PublishDesignVersion, design: Design, user: Viewer
) -> DesignVersionResponse:
    version = await design.publish(
        target_id,
        user,
        version_id=body.version_id,
        expected_active_id=body.expected_active_id,
        expected_config=body.expected_config,
        rollback=body.rollback,
        expected_revision=body.expected_revision,
        expected_generation=body.expected_generation,
        operation_id=body.operation_id,
    )
    return DesignVersionResponse.model_validate(version)


@router.post(
    "/targets/{target_id}/versions/{version_id}/edits",
    summary="Apply an atomic batch of draft edits",
)
async def apply_edits(
    target_id: str, version_id: str, body: ApplyDesignEdits, design: Design, user: Viewer
) -> DesignVersionResponse:
    version = await design.apply_edits(
        target_id,
        version_id,
        user,
        expected_revision=body.expected_revision,
        operation_id=body.operation_id,
        operations=body.operations,
    )
    return DesignVersionResponse.model_validate(version)


@router.post(
    "/targets/{target_id}/versions/{version_id}/bindings/{binding_id}/query",
    summary="Query a saved tab binding through the Amoeba MCP source",
)
async def query_binding(
    target_id: str,
    version_id: str,
    binding_id: str,
    body: QueryBinding,
    server: Server,
    user: Viewer,
    response: Response,
) -> BindingResult:
    assert server.services is not None
    response.headers["Cache-Control"] = "private, no-store"
    return await BoundTabData(server.services).query(
        user_id=user.id,
        target=target_id,
        version_id=version_id,
        binding_id=binding_id,
        mode=body.mode,
        revision=body.revision,
        department_id=body.department_id,
        date_from=body.date_from,
        date_to=body.date_to,
        date_filter=body.filters.date,
        site_filter=body.filters.site,
        department_filter=body.filters.department,
    )


class DesignBindingCapabilities(BaseModel):
    dimensions: list[str]
    unavailable_dimensions: dict[str, str]
    components: dict[str, Any]


@router.get("/binding-capabilities", summary="Read supported complex-tab data dimensions")
async def binding_capabilities(_: Viewer) -> DesignBindingCapabilities:
    return DesignBindingCapabilities(
        dimensions=["date", "site", "department"],
        unavailable_dimensions={
            "channel": "source_has_no_channel_dimension",
            "product": "source_has_no_product_dimension",
            "category": "source_has_no_category_dimension",
        },
        components=component_catalog(),
    )
