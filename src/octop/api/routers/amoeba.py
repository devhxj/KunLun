"""Three-level dashboard API: board reads, AI summary, source configuration and admin."""

from __future__ import annotations

import asyncio
from datetime import date
from typing import Annotated, Any, Literal, cast
from uuid import UUID

from fastapi import APIRouter, Depends, Form, HTTPException, Query, Request, Response, UploadFile
from pydantic import BaseModel, Field

from octop.api.deps import current_user, get_server, require_admin, require_permission
from octop.api.routers.departments import DepartmentId
from octop.infra.amoeba import source as amoeba_source
from octop.infra.amoeba.aggregate import (
    build_leaf_wall,
    build_metric_detail,
    build_overview,
    build_unit_comparison,
    build_unit_values,
    supported_metric_keys,
)
from octop.infra.amoeba.builtin_metrics import ensure_missing_metrics
from octop.infra.amoeba.formula import FormulaError, formula_dependencies
from octop.infra.amoeba.hierarchy import BoardHierarchy, BusinessLevel
from octop.infra.amoeba.insights import build_insights
from octop.infra.amoeba.live import (
    employee_top_five,
    load_business_board_metrics,
    query_board_data,
    require_source_catalog,
    source_board_metrics,
)
from octop.infra.amoeba.settings_store import AmoebaSourceSettingsStore
from octop.infra.amoeba.shared_boards import (
    MAX_HTML_BYTES,
    BoardAudience,
    BoardViewer,
    BoardVisibility,
    SharedBoard,
    SharedBoardAccess,
    SharedBoardStore,
)
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.identity import User
from octop.infra.utils.locale import resolve_request_locale

router = APIRouter()

ReportingDate = Annotated[
    date | None,
    Query(
        alias="asof",
        description="Keep the reporting date of the parent dashboard when drilling into a unit.",
    ),
]


ReportingPeriod = tuple[str, date | None, date | None]
MetricSource = Annotated[
    Literal["mcp", "business"] | None,
    Query(
        description=(
            "Use the live MCP catalog ('mcp') or combine live metrics with the configured "
            "business metrics and formulas ('business')."
        )
    ),
]


def _reporting_period(
    dim: Literal["d", "m", "y", "range"] = "d",
    reporting_date: ReportingDate = None,
    range_start: Annotated[
        date | None, Query(description="Inclusive start of a custom reporting period")
    ] = None,
) -> ReportingPeriod:
    if dim == "range":
        if range_start is None or reporting_date is None or range_start > reporting_date:
            raise HTTPException(422, "Custom periods require range_start <= asof")
    elif range_start is not None:
        raise HTTPException(422, "range_start requires dim=range")
    return dim, reporting_date, range_start


def _run(fn: Any, /, *args: Any, **kwargs: Any) -> Any:
    loop = asyncio.get_running_loop()
    if kwargs:
        return loop.run_in_executor(None, lambda: fn(*args, **kwargs))
    return loop.run_in_executor(None, fn, *args)


def _store(server: Any) -> AmoebaSourceSettingsStore:
    return AmoebaSourceSettingsStore.from_services(server.services)


def _repo(server: Any) -> Any:
    return server.services.repos.amoeba_repo


def _dept_repo(server: Any) -> Any:
    return server.services.repos.department_repo


def _ensure_catalog(server: Any) -> None:
    ensure_missing_metrics(_repo(server))


def _visible_ids(user: Any, repo: Any) -> list[int] | None:
    """Departments the user may see; None means unrestricted (admin)."""
    if user.is_admin:
        return None
    bound = repo.user_department_ids(int(user.id))
    if not bound:
        return []
    ids: list[int] = repo.subtree_ids(bound)
    return ids


def _scope_ids(*, user: Any, repo: Any, dept: int | None, departments: list[Any]) -> list[int]:
    """Resolve the board scope: a department subtree clamped to the user's visibility."""
    visible = _visible_ids(user, repo)
    if dept:
        known = {d.department_id for d in departments}
        if dept not in known:
            raise OctopError(ErrorCode.NOT_FOUND, "department not found")
        if visible is not None and dept not in visible:
            raise OctopError(ErrorCode.FORBIDDEN, "department out of scope")
        scope = repo.subtree_ids([dept])
        return scope if visible is None else [d for d in scope if d in set(visible)]
    return visible if visible is not None else [d.department_id for d in departments]


def _soft_host_models(server: Any) -> Any:
    runtime = getattr(server, "app_runtime", None)
    registry = getattr(runtime, "agent_registry", None)
    return getattr(registry, "host_models", None)


# ---- board reads ---------------------------------------------------------


class SharedBoardAudience(BaseModel):
    visibility: BoardVisibility
    group_ids: tuple[str, ...] = ()
    role_ids: tuple[str, ...] = Field(
        default=(), description="Allowed account role IDs when visibility is targeted."
    )
    department_ids: tuple[DepartmentId, ...] = Field(
        default=(), description="Allowed direct department memberships when visibility is targeted."
    )


class SharedBoardResponse(SharedBoardAudience):
    id: str
    filename: str
    name: str = Field(description="Display name of the dashboard.")
    created_at: int
    can_withdraw: bool


class SharedBoardRename(BaseModel):
    name: str = Field(description="New display name, 1 to 180 characters after trimming.")


class SharedBoardNamedOption(BaseModel):
    id: str
    name: str


class SharedBoardDepartmentOption(BaseModel):
    department_id: int
    parent_id: int | None
    name: str


class SharedBoardAudienceOptions(BaseModel):
    roles: list[SharedBoardNamedOption]
    departments: list[SharedBoardDepartmentOption]


def _shared_board_store(server: Any) -> SharedBoardStore:
    return SharedBoardStore(server.services.paths.root / "amoeba-shared-boards")


def _shared_board_response(board: SharedBoard, user: User) -> SharedBoardResponse:
    owned = board.owner_id == user.id
    return SharedBoardResponse(
        id=board.id,
        filename=board.filename,
        name=board.name,
        created_at=board.created_at,
        can_withdraw=user.is_admin or owned,
        visibility=board.visibility,
        group_ids=board.group_ids if owned else (),
        role_ids=board.role_ids if owned else (),
        department_ids=board.department_ids if owned else (),
    )


@router.get("/shared-boards/groups", summary="List shareable user groups")
async def list_shared_board_groups(
    _: Any = Depends(require_permission("amoeba")),
    server: Any = Depends(get_server),
) -> list[SharedBoardNamedOption]:
    groups = await _run(server.services.repos.user_group_repo.list_all)
    return [
        SharedBoardNamedOption(id=group.user_group_id, name=group.name)
        for group in groups
        if group.enabled
    ]


@router.get("/shared-boards/audience-options", summary="List shareable roles and departments")
async def shared_board_audience_options(
    user: User = Depends(require_permission("amoeba")),
    server: Any = Depends(get_server),
) -> SharedBoardAudienceOptions:
    """Return role labels and the department tree visible to this dashboard author."""
    access = SharedBoardAccess(server.services.repos)
    roles = await _run(access.shareable_roles)
    departments = await _run(access.shareable_departments, user)
    ids = {row.department_id for row in departments}
    return SharedBoardAudienceOptions(
        roles=[
            SharedBoardNamedOption(id=row.user_role_id, name=row.user_role_name) for row in roles
        ],
        departments=[
            SharedBoardDepartmentOption(
                department_id=row.department_id,
                parent_id=row.parent_id if row.parent_id in ids else None,
                name=row.name,
            )
            for row in departments
        ],
    )


@router.get("/shared-boards", summary="List static dashboards visible to the caller")
async def list_shared_boards(
    mine: bool = Query(
        False, description="Include only the caller's dashboards, including private ones"
    ),
    user: User = Depends(require_permission("amoeba")),
    server: Any = Depends(get_server),
) -> list[SharedBoardResponse]:
    boards = await _run(_shared_board_store(server).list)
    if mine:
        return [
            _shared_board_response(board, user) for board in boards if board.owner_id == user.id
        ]
    viewer = await _run(SharedBoardAccess(server.services.repos).viewer, user)
    return [_shared_board_response(board, user) for board in boards if board.visible_to(viewer)]


@router.post("/shared-boards", status_code=201, summary="Share a static HTML dashboard")
async def publish_shared_board(
    file: UploadFile,
    visibility: Annotated[BoardVisibility, Form()] = "all",
    name: Annotated[str | None, Form(description="Display name. Defaults to the filename.")] = None,
    group_ids: Annotated[list[str] | None, Form()] = None,
    role_ids: Annotated[list[str] | None, Form(description="Repeated account role IDs")] = None,
    department_ids: Annotated[
        list[DepartmentId] | None, Form(description="Repeated direct department IDs")
    ] = None,
    user: User = Depends(require_permission("amoeba")),
    server: Any = Depends(get_server),
) -> SharedBoardResponse:
    """Save a UTF-8 HTML snapshot. Omitted visibility preserves the legacy shared default."""
    access = SharedBoardAccess(server.services.repos)
    audience = await _run(
        access.validate,
        BoardAudience(
            visibility=visibility,
            group_ids=tuple(group_ids or ()),
            role_ids=tuple(role_ids or ()),
            department_ids=tuple(department_ids or ()),
        ),
        user,
    )
    content = await file.read(MAX_HTML_BYTES + 1)
    board = await _run(
        _shared_board_store(server).create,
        file.filename or "",
        content,
        user.id,
        audience,
        name,
    )
    return _shared_board_response(board, user)


@router.get(
    "/shared-boards/{board_id}",
    summary="Read a shared dashboard snapshot",
    response_class=Response,
    responses={200: {"content": {"application/octet-stream": {}}}},
)
async def read_shared_board(
    board_id: UUID,
    user: User = Depends(require_permission("amoeba")),
    server: Any = Depends(get_server),
) -> Response:
    viewer = await _run(SharedBoardAccess(server.services.repos).viewer, user)
    content = await _run(_shared_board_store(server).read, board_id, viewer)
    return Response(
        content=content,
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": 'attachment; filename="dashboard.html"',
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
        },
    )


@router.put("/shared-boards/{board_id}/file", summary="Replace a dashboard's HTML")
async def replace_shared_board_file(
    board_id: UUID,
    file: UploadFile,
    user: User = Depends(require_permission("amoeba")),
    server: Any = Depends(get_server),
) -> SharedBoardResponse:
    """Replace an owned dashboard's file while keeping its identity and audience."""
    content = await file.read(MAX_HTML_BYTES + 1)
    store = _shared_board_store(server)
    await _run(store.replace_html, board_id, user.id, file.filename or "", content)
    board = await _run(store.get, board_id)
    return _shared_board_response(board, user)


@router.put("/shared-boards/{board_id}/name", summary="Rename a static dashboard")
async def rename_shared_board(
    board_id: UUID,
    body: SharedBoardRename,
    user: User = Depends(require_permission("amoeba")),
    server: Any = Depends(get_server),
) -> SharedBoardResponse:
    """Update the display name of a dashboard owned by the caller."""
    board = await _run(_shared_board_store(server).set_name, board_id, user.id, body.name)
    return _shared_board_response(board, user)


@router.patch("/shared-boards/{board_id}", summary="Change a dashboard's sharing audience")
async def update_shared_board_audience(
    board_id: UUID,
    body: SharedBoardAudience,
    user: User = Depends(require_permission("amoeba")),
    server: Any = Depends(get_server),
) -> SharedBoardResponse:
    access = SharedBoardAccess(server.services.repos)
    audience = await _run(access.validate, BoardAudience(**body.model_dump()), user)
    board = await _run(
        _shared_board_store(server).set_visibility,
        board_id,
        user.id,
        audience,
    )
    return _shared_board_response(board, user)


@router.delete("/shared-boards/{board_id}", status_code=204, summary="Withdraw a shared dashboard")
async def withdraw_shared_board(
    board_id: UUID,
    user: User = Depends(require_permission("amoeba")),
    server: Any = Depends(get_server),
) -> Response:
    viewer = (
        await _run(SharedBoardAccess(server.services.repos).viewer, user)
        if user.is_admin
        else BoardViewer(user)
    )
    await _run(_shared_board_store(server).remove, board_id, viewer)
    return Response(status_code=204)


@router.get("/tree", summary="List marked Jiaguan departments visible to the caller")
async def get_tree(
    user: Any = Depends(current_user),
    _: Any = Depends(require_permission("amoeba")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    repo = _repo(server)
    departments = await _run(_dept_repo(server).list_all)
    visible: list[int] | None = await _run(_visible_ids, user, repo)
    allowed_ids = set(visible or [])
    allowed = {
        d.department_id: d for d in departments if visible is None or d.department_id in allowed_ids
    }
    nodes = []
    for department in allowed.values():
        if not department.is_jiaguan:
            continue
        parent = allowed.get(department.parent_id)
        while parent is not None and not parent.is_jiaguan:
            parent = allowed.get(parent.parent_id)
        nodes.append(
            {
                "department_id": department.department_id,
                "parent_id": parent.department_id if parent is not None else None,
                "name": department.name,
            }
        )
    return {"departments": nodes, "restricted": visible is not None}


class BusinessUnit(BaseModel):
    department_id: int
    parent_id: int | None = Field(description="Nearest visible business-level ancestor")
    name: str
    level: BusinessLevel


class EmployeePayRow(BaseModel):
    name: str
    department_id: int = Field(
        description="Visible station with the largest share of this employee's payout"
    )
    amount: float = Field(description="Monthly payout across visible stations, in yuan")


@router.get(
    "/employee-ranking", summary="Monthly top five employees by payout in the visible scope"
)
async def get_employee_ranking(
    period: str = Query(
        pattern=r"^\d{4}-(0[1-9]|1[0-2])$", description="Reporting month (YYYY-MM)"
    ),
    dept: DepartmentId | None = None,
    user: Any = Depends(current_user),
    _: Any = Depends(require_permission("amoeba")),
    server: Any = Depends(get_server),
) -> list[EmployeePayRow] | None:
    """Null means the MCP source does not provide employee pay data."""
    departments = await _run(_dept_repo(server).list_all)
    scope = await _run(
        _scope_ids, user=user, repo=_repo(server), dept=dept, departments=departments
    )
    rows = await employee_top_five(server.services, _store(server), scope, period)
    return None if rows is None else [EmployeePayRow(**row) for row in rows]


@router.get("/hierarchy", summary="List the viewer's four-level business organization")
async def get_hierarchy(
    user: Any = Depends(current_user),
    _: Any = Depends(require_permission("amoeba")),
    server: Any = Depends(get_server),
) -> list[BusinessUnit]:
    departments = await _run(_dept_repo(server).list_all)
    visible = await _run(_visible_ids, user, _repo(server))
    hierarchy = BoardHierarchy(departments, None if visible is None else set(visible))
    return [BusinessUnit(**node) for node in hierarchy.nodes()]


@router.get(
    "/overview",
    summary="Board payload for one department scope",
    description=(
        "Rolled-up KPI cards for the visible department scope, with an optional core-metric "
        "comparison of reporting units. `latest_reported_date` is the most recent day with "
        "a scoped actual in the source query window through `asof`. In business mode, "
        "`supported_metric_keys` lists source and derivable metric keys regardless of reporting."
    ),
)
async def get_overview(
    period: Annotated[ReportingPeriod, Depends(_reporting_period)],
    dept: DepartmentId | None = Query(default=None, description="Department id to drill into"),
    include_comparison: bool = Query(default=False, description="Include core metrics by unit"),
    include_unit_values: bool = Query(
        default=False, description="Include period values by business-level descendant for ranking"
    ),
    source: MetricSource = None,
    user: Any = Depends(current_user),
    _: Any = Depends(require_permission("amoeba")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    dim, reporting_date, range_start = period
    repo = _repo(server)
    departments = await _run(_dept_repo(server).list_all)
    scope = await _run(_scope_ids, user=user, repo=repo, dept=dept, departments=departments)
    store = _store(server)
    connection = None
    actual_keys = None
    empty: dict[str, Any] = {
        "asof": None,
        "dim": dim,
        "period_days": 0,
        "groups": [],
        "metrics": {},
    }
    if source == "mcp":
        connection, catalog = await require_source_catalog(store)
        metrics = source_board_metrics(catalog)
    elif source == "business":
        if not scope:
            return {**empty, "supported_metric_keys": []}
        connection, metrics, actual_keys = await load_business_board_metrics(store, repo)
        empty["supported_metric_keys"] = supported_metric_keys(metrics, actual_keys)
    else:
        await _run(_ensure_catalog, server)
        metrics = await _run(repo.list_metrics) if scope else []
    if not scope:
        return empty
    data, asof = await query_board_data(
        server.services,
        store,
        scope,
        metrics,
        reporting_date,
        range_start,
        connection=connection,
        actual_keys=actual_keys,
    )
    if asof is None:
        return empty
    overview = await _run(
        build_overview,
        data,
        department_ids=scope,
        metrics=metrics,
        asof=asof,
        dim=dim,
        range_start=range_start,
        include_groups=source != "mcp",
        actual_keys=actual_keys,
    )
    overview["latest_reported_date"] = data.latest_reported_date
    if source == "business":
        overview["supported_metric_keys"] = empty["supported_metric_keys"]
    if include_comparison:
        overview["comparison"] = await _run(
            build_unit_comparison,
            data,
            department_ids=scope,
            departments=departments,
            department_id=dept,
            metrics=metrics,
            asof=asof,
            dim=dim,
            range_start=range_start,
            all_metrics=source == "mcp",
            actual_keys=actual_keys,
        )
    if include_unit_values:
        overview["unit_values"] = await _run(
            build_unit_values,
            data,
            department_ids=scope,
            departments=departments,
            department_id=dept,
            metrics=metrics,
            asof=asof,
            dim=dim,
            range_start=range_start,
            actual_keys=actual_keys,
        )
    return cast(dict[str, Any], overview)


@router.get(
    "/metrics/{metric_key}",
    summary="Metric drawer payload",
    description="Per-metric dims, comparisons, 30-day trend and per-leaf ranking inside the scope.",
)
async def get_metric_detail(
    metric_key: str,
    period: Annotated[ReportingPeriod, Depends(_reporting_period)],
    dept: DepartmentId | None = Query(default=None),
    source: MetricSource = None,
    user: Any = Depends(current_user),
    _: Any = Depends(require_permission("amoeba")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    dim, reporting_date, range_start = period
    repo = _repo(server)
    departments = await _run(_dept_repo(server).list_all)
    scope = await _run(_scope_ids, user=user, repo=repo, dept=dept, departments=departments)
    if not scope:
        raise OctopError(ErrorCode.NOT_FOUND, "no data in scope")
    store = _store(server)
    connection = None
    actual_keys = None
    if source == "mcp":
        connection, catalog = await require_source_catalog(store)
        if metric_key not in catalog:
            raise OctopError(ErrorCode.NOT_FOUND, "metric not found")
        metrics = source_board_metrics(catalog)
    elif source == "business":
        connection, metrics, actual_keys = await load_business_board_metrics(store, repo)
        if not any(row.metric_key == metric_key for row in metrics):
            raise OctopError(ErrorCode.NOT_FOUND, "metric not found")
    else:
        metrics = await _run(repo.list_metrics)
    data, asof = await query_board_data(
        server.services,
        store,
        scope,
        metrics,
        reporting_date,
        range_start,
        connection=connection,
        actual_keys=actual_keys,
    )
    if asof is None:
        raise OctopError(ErrorCode.NOT_FOUND, "no data in scope")
    detail = await _run(
        build_metric_detail,
        data,
        department_ids=scope,
        departments=departments,
        metrics=metrics,
        metric_key=metric_key,
        asof=asof,
        dim=dim,
        range_start=range_start,
        actual_keys=actual_keys,
    )
    if detail is None:
        raise OctopError(ErrorCode.NOT_FOUND, "metric not found")
    return cast(dict[str, Any], detail)


@router.get("/summary", summary="AI summary lines for the board (rule fallback)")
async def get_summary(
    request: Request,
    period: Annotated[ReportingPeriod, Depends(_reporting_period)],
    dept: DepartmentId | None = Query(default=None),
    user: Any = Depends(current_user),
    _: Any = Depends(require_permission("amoeba")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    dim, reporting_date, range_start = period
    repo = _repo(server)
    departments = await _run(_dept_repo(server).list_all)
    scope = await _run(_scope_ids, user=user, repo=repo, dept=dept, departments=departments)
    if not scope:
        return {"lead": "", "items": []}
    metrics = await _run(repo.list_metrics)
    data, asof = await query_board_data(
        server.services, _store(server), scope, metrics, reporting_date, range_start
    )
    if asof is None:
        return {"lead": "", "items": []}
    overview = await _run(
        build_overview,
        data,
        department_ids=scope,
        metrics=metrics,
        asof=asof,
        dim=dim,
        range_start=range_start,
    )
    names = {d.department_id: d.name for d in departments if d.department_id in set(scope)}
    org_name = names.get(dept, "") if dept is not None else next(iter(names.values()), "")
    locale = resolve_request_locale(request)
    narrative = await build_insights(
        overview=overview,
        locale=locale,
        org_name=org_name,
        models=_soft_host_models(server),
    )
    return narrative


@router.get(
    "/leaves",
    summary="Leaf-unit comparison wall for one metric",
    description="Value, delta and share per leaf department in scope — the peer-comparison view.",
)
async def get_leaves(
    period: Annotated[ReportingPeriod, Depends(_reporting_period)],
    metric: str = Query(default="oil"),
    dept: DepartmentId | None = Query(default=None),
    source: MetricSource = None,
    user: Any = Depends(current_user),
    _: Any = Depends(require_permission("amoeba")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    dim, reporting_date, range_start = period
    repo = _repo(server)
    departments = await _run(_dept_repo(server).list_all)
    scope = await _run(_scope_ids, user=user, repo=repo, dept=dept, departments=departments)
    store = _store(server)
    connection = None
    actual_keys = None
    if source == "mcp":
        connection, catalog = await require_source_catalog(store)
        metrics = source_board_metrics(catalog)
    elif source == "business":
        if not scope:
            return {"rows": []}
        connection, metrics, actual_keys = await load_business_board_metrics(store, repo)
    else:
        await _run(_ensure_catalog, server)
        metrics = await _run(repo.list_metrics)
    if not any(m.metric_key == metric for m in metrics):
        raise OctopError(ErrorCode.NOT_FOUND, "metric not found")
    if not scope:
        return {"rows": []}
    data, asof = await query_board_data(
        server.services,
        store,
        scope,
        metrics,
        reporting_date,
        range_start,
        connection=connection,
        actual_keys=actual_keys,
    )
    if asof is None:
        return {"rows": []}
    rows = await _run(
        build_leaf_wall,
        data,
        department_ids=scope,
        departments=departments,
        metrics=metrics,
        metric_key=metric,
        asof=asof,
        dim=dim,
        range_start=range_start,
        actual_keys=actual_keys,
    )
    if rows is None:
        raise OctopError(ErrorCode.NOT_FOUND, "metric not found")
    return {"rows": rows}


# ---- source configuration (admin) ---------------------------------------


class AmoebaSourceResponse(BaseModel):
    enabled: bool
    url: str
    token_set: bool
    configured: bool


class AmoebaSourceBody(BaseModel):
    enabled: bool = False
    url: str = Field(default="", description="MCP source base URL (streamable HTTP)")
    token: str | None = Field(default=None, description="Bearer token for the exact source URL")


def _source_response(cfg: Any) -> AmoebaSourceResponse:
    return AmoebaSourceResponse(
        enabled=cfg.enabled,
        url=cfg.url,
        token_set=cfg.token_set,
        configured=cfg.configured,
    )


@router.get("/source", summary="Get the three-level dashboard MCP source config")
async def get_source(
    _: Any = Depends(require_admin()), server: Any = Depends(get_server)
) -> AmoebaSourceResponse:
    return _source_response(await _run(_store(server).load))


@router.put("/source", summary="Update the three-level dashboard MCP source config")
async def put_source(
    body: AmoebaSourceBody,
    _: Any = Depends(require_admin()),
    server: Any = Depends(get_server),
) -> AmoebaSourceResponse:
    cfg = await _run(
        lambda: _store(server).save(
            enabled=body.enabled,
            url=body.url,
            token=body.token,
        )
    )
    return _source_response(cfg)


class AmoebaSourceTestBody(BaseModel):
    url: str | None = None
    token: str | None = Field(default=None, description="Bearer token for the exact source URL")


@router.post("/source/test", summary="Probe the MCP source and its tools")
async def test_source(
    body: AmoebaSourceTestBody,
    _: Any = Depends(require_admin()),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    url, token = await _run(_store(server).probe_connection, body.url, body.token)
    return await amoeba_source.probe_source(url, token)


# ---- metric catalog admin ------------------------------------------------


class AmoebaMetricBody(BaseModel):
    metric_key: str | None = Field(default=None, description="Immutable key (create only)")
    name_zh: str
    name_en: str
    unit: str = ""
    category: str = Field(default="ops", description="Board group, e.g. core/ops/custom")
    formula: str = Field(default="", description="Arithmetic over metric keys; empty = raw metric")
    note_zh: str = ""
    note_en: str = ""
    format: Literal["number", "percent", "money"] = "number"
    agg: Literal["sum", "last"] = Field(
        default="sum", description="sum = flow metric, last = point-in-time metric"
    )
    color: str = ""
    sort: int = 0
    enabled: bool = True


class AmoebaMetricPatch(BaseModel):
    name_zh: str | None = None
    name_en: str | None = None
    unit: str | None = None
    category: str | None = None
    formula: str | None = None
    note_zh: str | None = None
    note_en: str | None = None
    format: Literal["number", "percent", "money"] | None = None
    agg: Literal["sum", "last"] | None = None
    color: str | None = None
    sort: int | None = None
    enabled: bool | None = None


@router.get("/metrics", summary="List all board metrics (admin)")
async def list_metrics_admin(
    _: Any = Depends(require_admin()), server: Any = Depends(get_server)
) -> dict[str, Any]:
    await _run(_ensure_catalog, server)
    rows = await _run(lambda: _repo(server).list_metrics(include_disabled=True))
    return {
        "metrics": [
            {
                "metric_key": m.metric_key,
                "name_zh": m.name_zh,
                "name_en": m.name_en,
                "unit": m.unit,
                "category": m.category,
                "formula": m.formula,
                "note_zh": m.note_zh,
                "note_en": m.note_en,
                "format": m.format,
                "agg": m.agg,
                "color": m.color,
                "sort": m.sort,
                "enabled": m.enabled,
                "builtin": m.builtin,
            }
            for m in rows
        ]
    }


def _validate_formula(formula: str) -> None:
    if not formula.strip():
        return
    try:
        formula_dependencies(formula)
    except FormulaError as exc:
        raise OctopError(ErrorCode.AMOEBA_METRIC_BAD_FORMULA, str(exc)) from None


@router.post("/metrics", status_code=201, summary="Create a custom metric")
async def create_metric(
    body: AmoebaMetricBody,
    _: Any = Depends(require_admin()),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    if not body.metric_key or not body.metric_key.replace("_", "").isalnum():
        raise OctopError(
            ErrorCode.AMOEBA_METRIC_BAD_FORMULA,
            "metric_key must be alphanumeric/underscore",
        )
    _validate_formula(body.formula)
    row = await _run(
        lambda: _repo(server).create_metric(
            metric_key=body.metric_key,
            name_zh=body.name_zh,
            name_en=body.name_en,
            unit=body.unit,
            category=body.category,
            formula=body.formula,
            note_zh=body.note_zh,
            note_en=body.note_en,
            format=body.format,
            agg=body.agg,
            color=body.color,
            sort=body.sort,
        )
    )
    if row is None:
        raise OctopError(ErrorCode.AMOEBA_METRIC_TAKEN, "metric key already exists")
    return {"metric_key": row.metric_key}


@router.patch("/metrics/{metric_key}", summary="Update or disable a metric")
async def patch_metric(
    metric_key: str,
    body: AmoebaMetricPatch,
    _: Any = Depends(require_admin()),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    updates = {k: v for k, v in body.model_dump().items() if v is not None}
    if "formula" in updates:
        _validate_formula(updates["formula"])
    if "metric_key" in updates:
        updates.pop("metric_key")
    row = await _run(lambda: _repo(server).update_metric(metric_key, updates))
    if row is None:
        raise OctopError(ErrorCode.NOT_FOUND, "metric not found")
    return {"metric_key": row.metric_key}


@router.delete(
    "/metrics/{metric_key}",
    summary="Delete a custom metric (builtin metrics get disabled)",
)
async def delete_metric(
    metric_key: str,
    _: Any = Depends(require_admin()),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    repo = _repo(server)
    deleted = await _run(repo.delete_metric, metric_key)
    if not deleted:
        row = await _run(lambda: repo.update_metric(metric_key, {"enabled": False}))
        if row is None:
            raise OctopError(ErrorCode.NOT_FOUND, "metric not found")
        return {"metric_key": metric_key, "disabled": True}
    return {"metric_key": metric_key, "deleted": True}


# ---- user↔department bindings (data scope, admin) ------------------------


@router.get("/bindings", summary="List a user's department bindings")
async def get_bindings(
    user_id: int = Query(description="Octop user id"),
    _: Any = Depends(require_admin()),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    repo = _repo(server)
    return {"user_id": user_id, "department_ids": await _run(repo.user_department_ids, user_id)}


class AmoebaBindingsBody(BaseModel):
    user_id: int
    department_ids: list[DepartmentId] = Field(default_factory=list)


@router.put("/bindings", summary="Replace a user's department bindings")
async def put_bindings(
    body: AmoebaBindingsBody,
    _: Any = Depends(require_admin()),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    repo = _repo(server)
    result = await _run(repo.set_user_departments, body.user_id, body.department_ids)
    if result is None:
        raise OctopError(ErrorCode.NOT_FOUND, "unknown department in bindings")
    return {"user_id": body.user_id, "department_ids": result}
