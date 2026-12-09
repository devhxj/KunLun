"""Execute saved declarative bindings against the configured Amoeba MCP source."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from datetime import date, datetime
from datetime import date as CalendarDate
from math import isfinite
from typing import Any, Literal
from zoneinfo import ZoneInfo

from pydantic import BaseModel

from octop.infra.amoeba import source
from octop.infra.amoeba.design import FRAME_ID, AmoebaDesign
from octop.infra.amoeba.design_page import Dimension, PageComponent, PageLayout
from octop.infra.amoeba.live import require_source_catalog
from octop.infra.amoeba.settings_store import AmoebaSourceSettingsStore
from octop.infra.db.repos.departments import DepartmentRow
from octop.infra.db.services import SharedServices
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.identity import User

BindingMode = Literal["draft", "published", "history"]


class BindingRow(BaseModel):
    date: CalendarDate | None = None
    department_id: int | None = None
    name: str | None = None
    values: dict[str, float]


class BindingMetric(BaseModel):
    name: str
    unit: str
    aggregation: str
    definition: str


class BindingResult(BaseModel):
    status: Literal["ready", "partial", "empty", "unavailable"]
    reason: str | None = None
    date_from: date
    date_to: date
    as_of: datetime
    component_id: str
    dimension: Dimension
    rows: list[BindingRow]
    metrics: dict[str, BindingMetric]
    reporting_sites: int = 0
    expected_sites: int = 0


def _deny(code: ErrorCode, reason: str) -> OctopError:
    return OctopError.localized(code, details={"reason": reason})


@dataclass
class BindingScope:
    units: dict[str, int]
    groups: dict[int, int]
    names: dict[int, str]
    ungrouped: bool


def _department_groups(
    departments: dict[int, DepartmentRow],
    visible: set[int],
    host: int | None,
    units: dict[str, int],
) -> dict[int, int]:
    groups = {}
    for station in set(units.values()):
        child = departments.get(station)
        while (
            child is not None
            and child.parent_id is not None
            and child.parent_id in visible
            and child.parent_id != host
        ):
            child = departments.get(child.parent_id)
        if (
            child is not None
            and child.department_id != host
            and child.department_id != station
            and child.data_level != "station"
            and (host is None or child.parent_id == host)
        ):
            groups[station] = child.department_id
    return groups


class BoundTabData:
    def __init__(self, services: SharedServices) -> None:
        self._services = services
        self._design = AmoebaDesign(services)
        self._source = AmoebaSourceSettingsStore.from_services(services)

    def _authorize(
        self,
        user_id: int,
        target: str,
        version_id: str,
        mode: BindingMode,
        revision: int,
        department_id: int | None,
        site: int | None,
        department: int | None = None,
        dimension: Dimension | None = None,
    ) -> tuple[dict[str, Any], BindingScope, int | None]:
        repos = self._services.repos
        account = repos.user_repo.get(user_id)
        if account is None or account.disabled:
            raise _deny(ErrorCode.FORBIDDEN, "tab_access_revoked")
        user = User(
            account.id,
            account.username,
            account.role,
            account.display_name,
            permissions=account.permissions,
        )
        self._design.require_viewer(user)
        if target == FRAME_ID:
            raise _deny(ErrorCode.NOT_FOUND, "business_tab_required")
        generation = None
        if mode in {"draft", "history"}:
            version = self._design.get_version(target, version_id, user)
            if mode == "draft" and version.published:
                raise _deny(ErrorCode.AMOEBA_DESIGN_CONFLICT, "draft_already_published")
            if mode == "history" and not version.published:
                raise _deny(ErrorCode.NOT_FOUND, "publication_not_found")
        else:
            item = next(
                (entry for entry in self._design.published_objects(user) if entry[0].id == target),
                None,
            )
            if item is None or not item[0].enabled or not item[3]:
                raise _deny(ErrorCode.FORBIDDEN, "tab_access_revoked")
            published = item[1]
            if published is None or published.id != version_id:
                raise _deny(ErrorCode.AMOEBA_DESIGN_CONFLICT, "publication_changed")
            generation = item[0].publication_generation
            version = published
        if version.revision != revision:
            raise _deny(ErrorCode.AMOEBA_DESIGN_CONFLICT, "revision_changed")
        amoeba = repos.amoeba_repo
        department_repo = repos.department_repo
        departments = {row.department_id: row for row in department_repo.list_all()}
        visible = (
            set(departments)
            if user.is_admin
            else set(amoeba.subtree_ids(amoeba.user_department_ids(user.id)))
        )
        scope = visible
        for selected in (department_id, site, department):
            if selected is not None:
                if selected not in scope:
                    raise _deny(ErrorCode.FORBIDDEN, "department_outside_scope")
                scope = scope.intersection(amoeba.subtree_ids([selected]))
        units = department_repo.amoeba_unit_keys(sorted(scope))
        groups = {}
        if dimension == "department" or department is not None:
            groups = _department_groups(departments, visible, department_id, units)
        if department is not None and department not in groups.values():
            raise _deny(ErrorCode.FORBIDDEN, "department_not_in_current_grouping")
        ungrouped = dimension == "department" and len(groups) < len(set(units.values()))
        if dimension == "department":
            units = {key: station for key, station in units.items() if station in groups}
        names = {id_: departments[id_].name for id_ in set(groups.values()) | set(units.values())}
        return version.config, BindingScope(units, groups, names, ungrouped), generation

    async def query(
        self,
        *,
        user_id: int,
        target: str,
        version_id: str,
        binding_id: str,
        mode: BindingMode,
        revision: int,
        department_id: int | None,
        date_from: date,
        date_to: date,
        date_filter: date | None,
        site_filter: int | None,
        department_filter: int | None = None,
    ) -> BindingResult:
        now = datetime.now(ZoneInfo(self._services.config.default_timezone))
        if date_from > date_to or date_to > now.date() or (date_to - date_from).days > 365:
            raise _deny(ErrorCode.AMOEBA_DESIGN_INVALID, "invalid_or_oversized_date_window")

        args = (user_id, target, version_id, mode, revision, department_id)
        config, _, generation = await asyncio.to_thread(self._authorize, *args, None)
        if config.get("schemaVersion") != 1:
            raise _deny(ErrorCode.NOT_FOUND, "binding_not_found")
        page = PageLayout.model_validate(
            {key: config.get(key) for key in ("schemaVersion", "chapters")}
        )
        component = next(
            (
                component
                for chapter in page.chapters
                for component in chapter.components
                if component.binding and component.binding.id == binding_id
            ),
            None,
        )
        if component is None or component.binding is None:
            raise _deny(ErrorCode.NOT_FOUND, "binding_not_found")
        binding = component.binding
        if date_filter is not None and (binding.filters is None or not binding.filters.date):
            raise _deny(ErrorCode.AMOEBA_DESIGN_INVALID, "undeclared_date_filter")
        if site_filter is not None and (binding.filters is None or not binding.filters.site):
            raise _deny(ErrorCode.AMOEBA_DESIGN_INVALID, "undeclared_site_filter")
        if department_filter is not None and (
            binding.filters is None or not binding.filters.department
        ):
            raise _deny(ErrorCode.AMOEBA_DESIGN_INVALID, "undeclared_department_filter")
        start = date_to.replace(day=1) if binding.period == "monthToDate" else date_from
        if date_filter is not None and not start <= date_filter <= date_to:
            raise _deny(ErrorCode.AMOEBA_DESIGN_INVALID, "filter_outside_date_window")
        end = date_to
        if date_filter is not None:
            start = end = date_filter
        query_args = (*args, site_filter, department_filter, binding.dimension)
        _, scope, query_generation = await asyncio.to_thread(self._authorize, *query_args)
        if query_generation != generation:
            raise _deny(ErrorCode.AMOEBA_DESIGN_CONFLICT, "publication_changed")
        units = scope.units
        result = BindingResult(
            status="empty",
            reason="no_visible_stations" if not units else "no_actuals",
            date_from=start,
            date_to=end,
            as_of=now,
            component_id=component.id,
            dimension=binding.dimension,
            rows=[],
            metrics={},
            expected_sites=len(units),
        )
        if not units:
            if binding.dimension == "department" and scope.ungrouped:
                result.status = "unavailable"
                result.reason = "no_visible_child_organizations"
            return result
        if len(units) * len(component.metrics) * ((end - start).days + 1) > 500_000:
            return result.model_copy(
                update={"status": "unavailable", "reason": "query_budget_exceeded"}
            )
        try:
            async with asyncio.timeout(20):
                connection, catalog = await require_source_catalog(self._source)
                result.metrics = {
                    key: BindingMetric.model_validate(catalog[key])
                    for key in component.metrics
                    if key in catalog
                }
                unsupported = next(
                    (
                        key
                        for key in component.metrics
                        if key not in catalog or catalog[key]["aggregation"] not in {"sum", "last"}
                    ),
                    None,
                )
                if unsupported is not None:
                    result.status = "unavailable"
                    result.reason = (
                        "metric_not_in_catalog"
                        if unsupported not in catalog
                        else "metric_aggregation_unsupported"
                    )
                else:
                    data = await source.fetch_board_data(
                        *connection,
                        unit_keys=sorted(units),
                        metric_keys=component.metrics,
                        date_from=start.isoformat(),
                        date_to=end.isoformat(),
                    )
                    _aggregate(result, data["rows"], scope, component)
        except TimeoutError:
            result.status = "unavailable"
            result.reason = "source_timeout"
        except OctopError as exc:
            result.status = "unavailable"
            result.reason = str(exc.details.get("reason", exc.code.value.lower()))
        _, current_scope, current_generation = await asyncio.to_thread(self._authorize, *query_args)
        if current_generation != generation:
            raise _deny(ErrorCode.AMOEBA_DESIGN_CONFLICT, "publication_changed")
        if current_scope != scope:
            raise _deny(ErrorCode.FORBIDDEN, "department_scope_changed")
        return result


def _aggregate(
    result: BindingResult,
    rows: list[object],
    scope: BindingScope,
    component: PageComponent,
) -> None:
    units = scope.units
    snapshots: dict[tuple[int, date, str], float] = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        unit, metric, day, value = (
            row.get(key) for key in ("unit_key", "metric_key", "date", "value")
        )
        if (
            not isinstance(unit, str)
            or unit not in units
            or not isinstance(metric, str)
            or metric not in result.metrics
            or not isinstance(day, str)
            or isinstance(value, bool)
            or not isinstance(value, (int, float))
            or not isfinite(value)
        ):
            continue
        try:
            day_value = date.fromisoformat(day)
        except ValueError:
            continue
        if day == day_value.isoformat() and result.date_from <= day_value <= result.date_to:
            snapshots[units[unit], day_value, metric] = float(value)

    grouped: dict[date | int, dict[str, float]] = {}
    station_groups = scope.groups if result.dimension == "department" else {}
    latest: dict[tuple[int, str], float] = {}
    for (dept, day_value, metric), value in sorted(snapshots.items()):
        if result.dimension != "date" and result.metrics[metric].aggregation == "last":
            latest[dept, metric] = value
        else:
            group = day_value if result.dimension == "date" else station_groups.get(dept, dept)
            values = grouped.setdefault(group, {})
            values[metric] = values.get(metric, 0) + value
    for (dept, metric), value in latest.items():
        values = grouped.setdefault(station_groups.get(dept, dept), {})
        values[metric] = values.get(metric, 0) + value
    result.rows = [
        BindingRow(date=group, values=values)
        if isinstance(group, date)
        else BindingRow(department_id=group, name=scope.names.get(group), values=values)
        for group, values in sorted(grouped.items(), key=lambda item: item[0])
    ]
    result.reporting_sites = len({dept for dept, _, _ in snapshots})
    if result.rows:
        dates = (result.date_to - result.date_from).days + 1
        complete = len(snapshots) == result.expected_sites * dates * len(component.metrics)
        result.status = "ready" if complete and not scope.ungrouped else "partial"
        result.reason = (
            "some_stations_lack_child_organization"
            if scope.ungrouped
            else None
            if complete
            else "some_actuals_missing"
        )
