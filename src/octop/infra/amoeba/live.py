"""Resolve authorized station keys and query board data through MCP per request."""

from __future__ import annotations

import asyncio
from collections.abc import Iterator, Sequence
from datetime import date, datetime
from math import isfinite
from typing import Protocol
from zoneinfo import ZoneInfo

from octop.infra.amoeba import source
from octop.infra.amoeba.settings_store import AmoebaSourceSettingsStore
from octop.infra.db.repos.amoeba import AmoebaMetricRow, BudgetRow, SnapshotRow
from octop.infra.db.services import SharedServices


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
    def __init__(self, snapshots: list[SnapshotRow], budgets: list[BudgetRow]) -> None:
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
) -> tuple[BoardData, date | None]:
    settings = await asyncio.to_thread(store.load)
    if not settings.configured or not department_ids:
        return LiveBoardData([], []), None
    unit_keys = await asyncio.to_thread(
        services.repos.department_repo.amoeba_unit_keys, department_ids
    )
    if not unit_keys:
        return LiveBoardData([], []), None
    token = await asyncio.to_thread(store.read_token) or ""
    today = datetime.now(ZoneInfo(services.config.default_timezone)).date()
    start = date(today.year - 2, 1, 1).isoformat()
    end = today.isoformat()
    metric_keys = [metric.metric_key for metric in metrics if not metric.formula]
    data = await source.fetch_board_data(
        settings.url,
        token,
        unit_keys=list(unit_keys),
        metric_keys=metric_keys,
        date_from=start,
        date_to=end,
    )
    snapshots: list[SnapshotRow] = []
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
            and isfinite(value)
        ):
            snapshots.append((dept, day, key, float(value)))
    if not snapshots:
        return LiveBoardData([], []), None
    asof = date.fromisoformat(max(row[1] for row in snapshots))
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
    return LiveBoardData(snapshots, budgets), asof
