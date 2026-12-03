"""Resolve authorized station keys and query board data through MCP per request."""

from __future__ import annotations

import asyncio
from collections.abc import Iterator, Sequence
from datetime import date, datetime
from math import isfinite
from typing import Protocol, TypedDict
from zoneinfo import ZoneInfo

from octop.infra.amoeba import source
from octop.infra.amoeba.settings_store import AmoebaSourceSettingsStore
from octop.infra.db.repos.amoeba import AmoebaMetricRow, BudgetRow, SnapshotRow
from octop.infra.db.services import SharedServices


class EmployeePay(TypedDict):
    name: str
    department_id: int
    amount: float


async def employee_top_five(
    services: SharedServices, store: AmoebaSourceSettingsStore, scope: list[int], period: str
) -> list[EmployeePay] | None:
    """Monthly employee totals within visible stations; drill to the largest contributing station."""
    if not scope:
        return []
    loop = asyncio.get_running_loop()
    keys = await loop.run_in_executor(None, services.repos.department_repo.amoeba_unit_keys, scope)
    connection = await loop.run_in_executor(None, store.board_connection)
    if not connection or not keys:
        return None
    rows = await source.fetch_employee_pay(*connection, list(keys), period)
    if rows is None:
        return None
    pay: dict[str, dict[int, float]] = {}
    names: dict[str, str] = {}
    for row in rows:
        station = keys.get(str(row.get("unit_key", "")))
        person, name, amount = row.get("employee_id"), row.get("name"), row.get("amount")
        if (
            station is None
            or row.get("period") != period
            or not isinstance(person, str)
            or not person
            or not isinstance(name, str)
            or not name
            or not isinstance(amount, (int, float))
            or isinstance(amount, bool)
            or not isfinite(amount)
        ):
            continue
        names[person] = name
        stations = pay.setdefault(person, {})
        stations[station] = stations.get(station, 0.0) + amount
    top = sorted(pay, key=lambda person: (-sum(pay[person].values()), person))[:5]
    return [
        EmployeePay(
            name=names[p],
            amount=sum(pay[p].values()),
            department_id=min(pay[p], key=lambda s: (-pay[p][s], s)),
        )
        for p in top
    ]


class BoardData(Protocol):
    def sum_snapshots(
        self,
        department_ids: Sequence[int],
        metric_keys: Sequence[str],
        date_from: str,
        date_to: str,
    ) -> dict[str, float]: ...

    def last_snapshots(
        self,
        department_ids: Sequence[int],
        metric_keys: Sequence[str],
        date_from: str,
        date_to: str,
    ) -> dict[str, float]: ...

    def daily_series(
        self,
        department_ids: Sequence[int],
        metric_keys: Sequence[str],
        date_from: str,
        date_to: str,
    ) -> dict[str, dict[str, float]]: ...

    def sum_budgets(
        self, department_ids: Sequence[int], metric_keys: Sequence[str], period: str
    ) -> dict[str, float]: ...


class LiveBoardData:
    def __init__(
        self,
        snapshots: list[SnapshotRow],
        budgets: list[BudgetRow],
        latest_reported_date: str | None = None,
    ) -> None:
        self.latest_reported_date = latest_reported_date
        self._snapshots: dict[int, dict[tuple[str, str], float]] = {}
        self._budgets: dict[int, dict[tuple[str, str], float]] = {}
        for dept, day, key, value in snapshots:
            self._snapshots.setdefault(dept, {})[day, key] = value
        for dept, period, key, value in budgets:
            self._budgets.setdefault(dept, {})[period, key] = value

    def _rows(
        self,
        department_ids: Sequence[int],
        metric_keys: Sequence[str],
        date_from: str,
        date_to: str,
    ) -> Iterator[SnapshotRow]:
        wanted = set(metric_keys)
        for dept in department_ids:
            for (day, key), value in self._snapshots.get(dept, {}).items():
                if key in wanted and date_from <= day <= date_to:
                    yield dept, day, key, value

    def sum_snapshots(
        self,
        department_ids: Sequence[int],
        metric_keys: Sequence[str],
        date_from: str,
        date_to: str,
    ) -> dict[str, float]:
        totals: dict[str, float] = {}
        for _, _, key, value in self._rows(department_ids, metric_keys, date_from, date_to):
            totals[key] = totals.get(key, 0.0) + value
        return totals

    def last_snapshots(
        self,
        department_ids: Sequence[int],
        metric_keys: Sequence[str],
        date_from: str,
        date_to: str,
    ) -> dict[str, float]:
        latest: dict[tuple[int, str], tuple[str, float]] = {}
        for dept, day, key, value in self._rows(department_ids, metric_keys, date_from, date_to):
            previous = latest.get((dept, key))
            if previous is None or day > previous[0]:
                latest[dept, key] = (day, value)
        totals: dict[str, float] = {}
        for (_, key), (_, value) in latest.items():
            totals[key] = totals.get(key, 0.0) + value
        return totals

    def daily_series(
        self,
        department_ids: Sequence[int],
        metric_keys: Sequence[str],
        date_from: str,
        date_to: str,
    ) -> dict[str, dict[str, float]]:
        series: dict[str, dict[str, float]] = {}
        for _, day, key, value in self._rows(department_ids, metric_keys, date_from, date_to):
            values = series.setdefault(key, {})
            values[day] = values.get(day, 0.0) + value
        return series

    def sum_budgets(
        self, department_ids: Sequence[int], metric_keys: Sequence[str], period: str
    ) -> dict[str, float]:
        wanted = set(metric_keys)
        totals: dict[str, float] = {}
        for dept in department_ids:
            for (row_period, key), value in self._budgets.get(dept, {}).items():
                if row_period == period and key in wanted:
                    totals[key] = totals.get(key, 0.0) + value
        return totals


async def query_board_data(
    services: SharedServices,
    store: AmoebaSourceSettingsStore,
    department_ids: list[int],
    metrics: list[AmoebaMetricRow],
    reporting_date: date | None = None,
    range_start: date | None = None,
) -> tuple[LiveBoardData, date | None]:
    if not department_ids:
        return LiveBoardData([], []), None
    unit_keys = await asyncio.to_thread(
        services.repos.department_repo.amoeba_unit_keys, department_ids
    )
    if not unit_keys:
        return LiveBoardData([], []), None
    connection = await asyncio.to_thread(store.board_connection)
    if connection is None:
        return LiveBoardData([], []), None
    url, token = connection
    today = datetime.now(ZoneInfo(services.config.default_timezone)).date()
    first_day = date(today.year - 2, 1, 1)
    if reporting_date is not None:
        if reporting_date.year < 2 or reporting_date > today:
            return LiveBoardData([], []), None
        first_day = date(reporting_date.year - 1, 1, 1)
        if range_start is not None:
            days = (reporting_date - range_start).days + 1
            first_day = min(first_day, date.fromordinal(max(1, range_start.toordinal() - days)))
    start = first_day.isoformat()
    end = (reporting_date or today).isoformat()
    metric_keys = [metric.metric_key for metric in metrics if not metric.formula]
    data = await source.fetch_board_data(
        url,
        token,
        unit_keys=list(unit_keys),
        metric_keys=metric_keys,
        date_from=start,
        date_to=end,
    )
    snapshots: list[SnapshotRow] = []
    latest: date | None = None
    for row in data["rows"]:
        dept = unit_keys.get(str(row.get("unit_key", "")))
        day = row.get("date")
        key = row.get("metric_key")
        value = row.get("value")
        if (
            dept is not None
            and isinstance(day, str)
            and start <= day <= end
            and key in metric_keys
            and isinstance(value, (int, float))
            and not isinstance(value, bool)
            and isfinite(value)
        ):
            try:
                reported_day = date.fromisoformat(day)
            except ValueError:
                continue
            if reported_day.isoformat() != day:
                continue
            snapshots.append((dept, day, key, float(value)))
            if latest is None or reported_day > latest:
                latest = reported_day
    asof = reporting_date or latest
    if asof is None:
        return LiveBoardData([], []), None
    periods = [asof.strftime("%Y-%m"), str(asof.year)]
    budget_keys = [metric.metric_key for metric in metrics]
    budgets: list[BudgetRow] = []
    for row in data.get("budgets", []):
        dept = unit_keys.get(str(row.get("unit_key", "")))
        period = row.get("period")
        key = row.get("metric_key")
        value = row.get("value")
        if (
            dept is not None
            and period in periods
            and key in budget_keys
            and isinstance(value, (int, float))
            and isfinite(value)
        ):
            budgets.append((dept, period, key, float(value)))
    return LiveBoardData(snapshots, budgets, latest.isoformat() if latest else None), asof
