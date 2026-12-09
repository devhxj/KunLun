"""Roll-up and presentation assembly for the amoeba board.

Caliber rules inherited from the reference demo:

* Fact rows live on leaf departments; any parent view is the SUM over its
  subtree (``WITH RECURSIVE`` expansion happens in ``AmoebaRepo``).
* Derived metrics are evaluated *after* roll-up from absolute sums — ratio
  metrics are never averaged across departments.
* ``d`` compares against the previous day, ``m`` against the period budget,
  ``y`` against the same span last year. Month/year values are
  cumulative-to-date windows anchored on the latest snapshot date.
"""

from __future__ import annotations

from collections.abc import Collection, Iterator
from datetime import date, timedelta
from typing import cast

from octop.infra.amoeba.builtin_metrics import BUILTIN_GROUP_LAYOUT, CORE_METRIC_KEYS
from octop.infra.amoeba.formula import evaluate_formula, formula_dependencies
from octop.infra.amoeba.hierarchy import BoardHierarchy
from octop.infra.amoeba.live import BoardData, actual_metrics
from octop.infra.db.repos.amoeba import AmoebaMetricRow, AmoebaRepo
from octop.infra.db.repos.departments import DepartmentRow

SPARK_DAYS = 7
TREND_DAYS = 30
DIMS = ("d", "m", "y")


def resolve_asof(repo: AmoebaRepo) -> date | None:
    latest = repo.latest_snapshot_date()
    return date.fromisoformat(latest) if latest else None


def _window(asof: date, dim: str, range_start: date | None = None) -> tuple[str, str, int]:
    """``(date_from, date_to, in_progress_days)`` for the requested dimension."""
    if dim == "range":
        if range_start is None or range_start > asof:
            raise ValueError("range_start must be on or before asof")
        return range_start.isoformat(), asof.isoformat(), (asof - range_start).days + 1
    if dim == "d":
        return asof.isoformat(), asof.isoformat(), 1
    if dim == "m":
        start = asof.replace(day=1)
        return start.isoformat(), asof.isoformat(), asof.day
    start = asof.replace(month=1, day=1)
    return start.isoformat(), asof.isoformat(), asof.timetuple().tm_yday


def _prev_window(
    asof: date, dim: str, range_start: date | None = None
) -> tuple[str, str, int] | None:
    if dim == "range" and range_start is not None:
        days = (asof - range_start).days + 1
        if days >= range_start.toordinal():
            return None
        return (
            (range_start - timedelta(days=days)).isoformat(),
            (range_start - timedelta(days=1)).isoformat(),
            days,
        )
    if dim == "d":
        prev = asof - timedelta(days=1)
        return prev.isoformat(), prev.isoformat(), 1
    if dim == "y":
        try:
            anchor = asof.replace(year=asof.year - 1)
        except ValueError:  # Feb 29
            anchor = asof.replace(year=asof.year - 1, day=28)
        start = anchor.replace(month=1, day=1)
        return start.isoformat(), anchor.isoformat(), anchor.timetuple().tm_yday
    return None


def _budget_period(asof: date, dim: str) -> str | None:
    if dim == "m":
        return asof.strftime("%Y-%m")
    if dim == "y":
        return asof.strftime("%Y")
    return None


def rolled_values(
    repo: BoardData,
    department_ids: list[int],
    metrics: list[AmoebaMetricRow],
    date_from: str,
    date_to: str,
    days: int,
    *,
    actual_keys: set[str] | None = None,
) -> dict[str, float | None]:
    """Absolute-value roll-up for one window: raw SUMs plus derived evaluation."""
    raw_keys = [m.metric_key for m in metrics if not m.formula]
    values: dict[str, float | None] = dict.fromkeys(raw_keys)
    values.update(
        _raw_window_values(
            repo, department_ids, actual_metrics(metrics, actual_keys), date_from, date_to
        )
    )
    return _resolve_derived(values, metrics, days)


def _raw_window_values(
    repo: BoardData,
    department_ids: list[int],
    metrics: list[AmoebaMetricRow],
    date_from: str,
    date_to: str,
) -> dict[str, float]:
    sum_keys = [m.metric_key for m in metrics if m.agg != "last"]
    last_keys = [m.metric_key for m in metrics if m.agg == "last"]
    values = repo.sum_snapshots(department_ids, sum_keys, date_from, date_to)
    if last_keys:
        values.update(repo.last_snapshots(department_ids, last_keys, date_from, date_to))
    return values


def _resolve_derived(
    values: dict[str, float | None], metrics: list[AmoebaMetricRow], days: int
) -> dict[str, float | None]:
    """Evaluate derived formulas over raw sums, to a fixed point.

    Iterating lets derived formulas reference other derived keys (e.g.
    ``dis = dis_gas + dis_die + dis_non``).
    """
    for metric in _derived_order(metrics, values.keys()):
        values[metric.metric_key] = evaluate_formula(metric.formula, values, extra={"days": days})
    return values


def _derived_order(
    metrics: list[AmoebaMetricRow], known_keys: Collection[str]
) -> Iterator[AmoebaMetricRow]:
    available = set(known_keys)
    pending = [m for m in metrics if m.formula and m.metric_key not in available]
    while pending:
        remaining: list[AmoebaMetricRow] = []
        for m in pending:
            if available.issuperset(formula_dependencies(m.formula)):
                available.add(m.metric_key)
                yield m
            else:
                remaining.append(m)
        if len(remaining) == len(pending):
            return
        pending = remaining


def supported_metric_keys(metrics: list[AmoebaMetricRow], actual_keys: set[str]) -> list[str]:
    """Return source keys and keys derivable from source coverage, independent of reported values."""
    return sorted(actual_keys.union(m.metric_key for m in _derived_order(metrics, actual_keys)))


def _series_for_keys(
    repo: BoardData,
    department_ids: list[int],
    metrics: list[AmoebaMetricRow],
    date_from: str,
    date_to: str,
    wanted: list[str],
    actual_keys: set[str] | None,
) -> dict[str, list[dict[str, object]]]:
    """Daily roll-up series ``{key: [{date, value}]}`` including derived keys."""
    raw_keys = [m.metric_key for m in metrics if not m.formula]
    reported_keys = [m.metric_key for m in actual_metrics(metrics, actual_keys)]
    reported_formula_keys = set(reported_keys).difference(raw_keys)
    series = repo.daily_series(department_ids, reported_keys, date_from, date_to)
    dates = sorted({d for per_metric in series.values() for d in per_metric})
    per_day: dict[str, dict[str, float | None]] = {}
    for d in dates:
        day_values: dict[str, float | None] = {k: series.get(k, {}).get(d) for k in raw_keys}
        for key in reported_formula_keys:
            if (value := series.get(key, {}).get(d)) is not None:
                day_values[key] = value
        per_day[d] = _resolve_derived(day_values, metrics, days=1)
    out: dict[str, list[dict[str, object]]] = {}
    for key in wanted:
        rows: list[dict[str, object]] = []
        for d in dates:
            value = per_day[d].get(key)
            rows.append({"date": d, "value": value})
        out[key] = rows
    return out


def _delta(value: float | None, base: float | None) -> float | None:
    if value is None or base is None or base == 0:
        return None
    return (value / base - 1.0) * 100.0


def _card(
    metric: AmoebaMetricRow,
    dims: dict[str, float | None],
    *,
    delta_pct: float | None,
    delta_kind: str | None,
    budget_value: float | None,
    budget_pct: float | None,
    spark: list[dict[str, object]] | None,
) -> dict[str, object]:
    return {
        "metric_key": metric.metric_key,
        "category": metric.category,
        "sort": metric.sort,
        "name_zh": metric.name_zh,
        "name_en": metric.name_en,
        "unit": metric.unit,
        "format": metric.format,
        "color": metric.color,
        "note_zh": metric.note_zh,
        "note_en": metric.note_en,
        "formula": metric.formula,
        "dims": dims,
        "delta_pct": delta_pct,
        "delta_kind": delta_kind,
        "budget_value": budget_value,
        "budget_pct": budget_pct,
        "spark": spark or [],
    }


def build_overview(
    repo: BoardData,
    *,
    department_ids: list[int],
    metrics: list[AmoebaMetricRow],
    asof: date,
    dim: str,
    range_start: date | None = None,
    include_groups: bool = True,
    actual_keys: set[str] | None = None,
) -> dict[str, object]:
    """Assemble the full board payload for one department scope."""
    visible = [m for m in metrics if _has_card(m, actual_keys)]
    periods = (*DIMS, "range") if dim == "range" else DIMS
    window_values = {
        d: rolled_values(
            repo, department_ids, metrics, *_window(asof, d, range_start), actual_keys=actual_keys
        )
        for d in periods
    }
    baselines = {
        period: rolled_values(repo, department_ids, metrics, *window, actual_keys=actual_keys)
        for period in periods
        if (window := _prev_window(asof, period, range_start)) is not None
    }
    visible_keys = [metric.metric_key for metric in visible]
    monthly_budgets = repo.sum_budgets(department_ids, visible_keys, asof.strftime("%Y-%m"))
    yearly_budgets = repo.sum_budgets(department_ids, visible_keys, str(asof.year))
    budgets = yearly_budgets if dim == "y" else monthly_budgets if dim == "m" else {}
    spark_from = (
        range_start.isoformat()
        if range_start
        else (asof - timedelta(days=SPARK_DAYS - 1)).isoformat()
    )
    spark_to = asof.isoformat()
    sparks = _series_for_keys(
        repo, department_ids, metrics, spark_from, spark_to, visible_keys, actual_keys
    )

    cards: dict[str, dict[str, object]] = {}
    for m in visible:
        values = {period: window_values[period].get(m.metric_key) for period in periods}
        value = values[dim]
        budget = budgets.get(m.metric_key)
        comparisons = {
            period: _delta(values[period], baseline.get(m.metric_key))
            for period, baseline in baselines.items()
        }
        monthly_value = values["m"]
        monthly_budget = monthly_budgets.get(m.metric_key)
        comparisons["m"] = (
            monthly_value / monthly_budget * 100
            if monthly_value is not None and monthly_budget
            else None
        )
        budget_pct = (value / budget * 100.0) if value is not None and budget else None
        card = _card(
            m,
            values,
            delta_pct=comparisons.get(dim) if dim != "m" else None,
            delta_kind={"d": "mom", "y": "yoy", "range": "previous_period"}.get(dim),
            budget_value=budget,
            budget_pct=budget_pct,
            spark=sparks.get(m.metric_key),
        )
        card["comparisons"] = comparisons
        card["budgets"] = {"m": monthly_budget, "y": yearly_budgets.get(m.metric_key)}
        card["previous_year"] = baselines["y"].get(m.metric_key)
        cards[m.metric_key] = card

    grouped = [m for m in visible if m.category != "hidden" and (actual_keys is None or m.category)]
    groups = _metric_groups(grouped) if include_groups else []
    start, _, days = _window(asof, dim, range_start)
    return {
        "asof": asof.isoformat(),
        "period_start": start,
        "dim": dim,
        "period_days": days,
        "groups": groups,
        "metrics": cards,
    }


def _has_card(metric: AmoebaMetricRow, actual_keys: set[str] | None) -> bool:
    return metric.enabled and (
        metric.category != "hidden"
        or (actual_keys is not None and metric.metric_key in actual_keys)
    )


def _metric_groups(visible: list[AmoebaMetricRow]) -> list[dict[str, object]]:
    known = {metric.metric_key for metric in visible}
    groups: list[dict[str, object]] = []
    laid_out: set[str] = set()
    for category, keys in BUILTIN_GROUP_LAYOUT:
        present = [k for k in keys if k in known]
        if not present:
            continue
        groups.append({"category": category, "metric_keys": present})
        laid_out.update(present)
    # Custom metrics (and custom categories) append after the builtin layout.
    rest = [m for m in visible if m.metric_key not in laid_out]
    by_category: dict[str, list[str]] = {}
    for m in rest:
        by_category.setdefault(m.category, []).append(m.metric_key)
    for category, keys in by_category.items():
        if not any(g["category"] == category for g in groups):
            groups.append({"category": category, "metric_keys": keys})
        else:
            for g in groups:
                if g["category"] == category:
                    existing_keys = cast(list[str], g["metric_keys"])
                    g["metric_keys"] = [*existing_keys, *keys]
    return groups


def build_unit_values(
    repo: BoardData,
    *,
    department_ids: list[int],
    departments: list[DepartmentRow],
    department_id: int | None,
    metrics: list[AmoebaMetricRow],
    asof: date,
    dim: str,
    range_start: date | None = None,
    actual_keys: set[str] | None = None,
) -> dict[int, dict[str, float]]:
    """Rank any visible metric using the same period and roll-up as its overview card."""
    hierarchy = BoardHierarchy(departments, set(department_ids))
    visible = {m.metric_key for m in metrics if _has_card(m, actual_keys)}
    window = _window(asof, dim, range_start)
    rows = {}
    for unit, members in hierarchy.members_by_unit(department_id).items():
        values = rolled_values(repo, members, metrics, *window, actual_keys=actual_keys)
        rows[unit] = {k: v for k, v in values.items() if k in visible and v is not None}
    return rows


def build_unit_comparison(
    repo: BoardData,
    *,
    department_ids: list[int],
    departments: list[DepartmentRow],
    department_id: int | None,
    metrics: list[AmoebaMetricRow],
    asof: date,
    dim: str,
    range_start: date | None = None,
    all_metrics: bool = False,
    actual_keys: set[str] | None = None,
) -> dict[str, object]:
    """Compare reporting branches while preserving both missing values and recorded zeroes."""
    definition = {m.metric_key: m for m in metrics}
    keys = [
        key
        for key in (definition if all_metrics else CORE_METRIC_KEYS)
        if key in definition and definition[key].enabled and definition[key].category != "hidden"
    ]
    closures = {key: _closure_for(definition[key], metrics) for key in keys}
    needed = {m.metric_key for closure in closures.values() for m in closure}
    wanted = [m for m in metrics if m.metric_key in needed]
    reported = actual_metrics(wanted, actual_keys)
    scope = set(department_ids)
    children: dict[int | None, list[int]] = {}
    names = {}
    for dept in departments:
        if dept.department_id in scope:
            parent = dept.parent_id if dept.parent_id in scope else None
            children.setdefault(parent, []).append(dept.department_id)
            names[dept.department_id] = dept.name

    # The whole province usually has one organization root above its reporting units.
    roots = children.get(None, [])
    if department_id is None and len(roots) == 1:
        department_id = roots[0]
    units = children.get(department_id, [])
    date_from, date_to, days = _window(asof, dim, range_start)

    def row(unit: int, member_ids: list[int]) -> dict[str, object] | None:
        raw = _raw_window_values(repo, member_ids, reported, date_from, date_to)
        if not raw:
            return None
        values: dict[str, float | None] = dict.fromkeys(
            m.metric_key for m in wanted if not m.formula
        )
        values.update(raw)
        resolved = _resolve_derived(values, wanted, days)
        return {
            "department_id": unit,
            "name": names[unit],
            "values": {key: resolved.get(key) for key in keys},
        }

    rows = []
    for unit in units:
        members = [unit]
        for member in members:
            members.extend(children.get(member, []))
        result = row(unit, members)
        if result is not None:
            rows.append(result)
    # Some sources report directly at division level before station data is available.
    if not rows and department_id is not None:
        result = row(department_id, [department_id])
        if result is not None:
            rows.append(result)
    return {"metric_keys": keys, "rows": rows}


def build_metric_detail(
    repo: BoardData,
    *,
    department_ids: list[int],
    departments: list[DepartmentRow],
    metrics: list[AmoebaMetricRow],
    metric_key: str,
    asof: date,
    dim: str,
    range_start: date | None = None,
    actual_keys: set[str] | None = None,
) -> dict[str, object] | None:
    """Metric drawer payload: dims, comparisons, trend and per-leaf ranking."""
    metric = next((m for m in metrics if m.metric_key == metric_key), None)
    if metric is None:
        return None
    wanted = _closure_for(metric, metrics)
    periods = (*DIMS, "range") if dim == "range" else DIMS
    window_values = {
        d: rolled_values(
            repo, department_ids, wanted, *_window(asof, d, range_start), actual_keys=actual_keys
        )
        for d in periods
    }
    prev = _prev_window(asof, dim, range_start)
    prev_values = (
        rolled_values(repo, department_ids, wanted, *prev, actual_keys=actual_keys) if prev else {}
    )
    budget_period = _budget_period(asof, dim)
    budgets = (
        repo.sum_budgets(department_ids, [metric.metric_key], budget_period)
        if budget_period
        else {}
    )
    trend_from = (
        range_start.isoformat()
        if range_start
        else (asof - timedelta(days=TREND_DAYS - 1)).isoformat()
    )
    trend = _series_for_keys(
        repo, department_ids, wanted, trend_from, asof.isoformat(), [metric.metric_key], actual_keys
    ).get(metric.metric_key, [])

    children = _leaf_scope(departments, department_ids)
    ranking: list[dict[str, object]] = []
    if children:
        # Rank leaves by the metric itself: sum each leaf's raw closure, then
        # evaluate the formula per leaf (ratio metrics stay per-leaf correct).
        date_from, date_to, rank_days = _window(asof, dim, range_start)
        names = {d.department_id: d.name for d in departments}
        ranked: list[tuple[int, str, float]] = []
        for dept in children:
            resolved = rolled_values(
                repo, [dept], wanted, date_from, date_to, rank_days, actual_keys=actual_keys
            )
            value = resolved.get(metric.metric_key)
            if value is not None:
                ranked.append((dept, names.get(dept, str(dept)), value))
        ranked.sort(key=lambda r: r[2], reverse=True)
        ranking = [
            {"department_id": dept, "name": name, "value": val} for dept, name, val in ranked
        ]
    value = window_values[dim].get(metric.metric_key)
    budget = budgets.get(metric.metric_key)
    if dim == "m":
        delta_pct, delta_kind = None, None
    else:
        delta_pct = _delta(value, prev_values.get(metric.metric_key))
        delta_kind = {"d": "mom", "y": "yoy", "range": "previous_period"}[dim]
    return {
        "metric": _card(
            metric,
            {d: window_values[d].get(metric.metric_key) for d in periods},
            delta_pct=delta_pct,
            delta_kind=delta_kind,
            budget_value=budget,
            budget_pct=(value / budget * 100.0) if value is not None and budget else None,
            spark=None,
        ),
        "trend": trend,
        "ranking": ranking,
    }


def build_leaf_wall(
    repo: BoardData,
    *,
    department_ids: list[int],
    departments: list[DepartmentRow],
    metrics: list[AmoebaMetricRow],
    metric_key: str,
    asof: date,
    dim: str,
    range_start: date | None = None,
    actual_keys: set[str] | None = None,
) -> list[dict[str, object]] | None:
    """Per-leaf comparison wall: value, delta and share for one metric.

    Each leaf is rolled up independently (per-leaf ratios stay correct); the
    share is the leaf's fraction of the scope total.
    """
    metric = next((m for m in metrics if m.metric_key == metric_key), None)
    if metric is None:
        return None
    wanted = _closure_for(metric, metrics)
    date_from, date_to, days = _window(asof, dim, range_start)
    prev = _prev_window(asof, dim, range_start)
    names = {d.department_id: d.name for d in departments}
    leaves = _leaf_scope(departments, department_ids)
    if not leaves:
        return []
    scored: list[tuple[float, dict[str, object]]] = []
    for leaf in leaves:
        leaf_values = rolled_values(
            repo, [leaf], wanted, date_from, date_to, days, actual_keys=actual_keys
        )
        value = leaf_values.get(metric.metric_key)
        if value is None:
            continue
        prev_values = (
            rolled_values(repo, [leaf], wanted, *prev, actual_keys=actual_keys) if prev else {}
        )
        scored.append(
            (
                value,
                {
                    "department_id": leaf,
                    "name": names.get(leaf, str(leaf)),
                    "value": value,
                    "delta_pct": _delta(value, prev_values.get(metric.metric_key)),
                },
            )
        )
    scored.sort(key=lambda pair: pair[0], reverse=True)
    total = sum(value for value, _row in scored)
    rows: list[dict[str, object]] = []
    for value, row in scored:
        row["share"] = value / total * 100.0 if total else None
        rows.append(row)
    return rows


def _closure_for(metric: AmoebaMetricRow, metrics: list[AmoebaMetricRow]) -> list[AmoebaMetricRow]:
    """The metric plus every (transitive) formula dependency."""
    by_key = {m.metric_key: m for m in metrics}
    seen: dict[str, AmoebaMetricRow] = {}

    def visit(key: str) -> None:
        if key in seen:
            return
        m = by_key.get(key)
        if m is None:
            return
        seen[key] = m
        for dep in formula_dependencies(m.formula):
            visit(dep)

    visit(metric.metric_key)
    return list(seen.values())


def _leaf_scope(departments: list[DepartmentRow], scope_ids: list[int]) -> list[int]:
    """Departments inside the scope that have no child department."""
    scope = set(scope_ids)
    parents = {d.parent_id for d in departments if d.parent_id in scope}
    return [
        d.department_id
        for d in departments
        if d.department_id in scope and d.department_id not in parents
    ]


__all__ = [
    "DIMS",
    "SPARK_DAYS",
    "TREND_DAYS",
    "build_leaf_wall",
    "build_metric_detail",
    "build_overview",
    "resolve_asof",
    "rolled_values",
]
