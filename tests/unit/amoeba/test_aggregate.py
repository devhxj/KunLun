"""Unit tests for the amoeba roll-up engine (caliber rules from the demo)."""

from __future__ import annotations

from datetime import date
from pathlib import Path

from octop.infra.amoeba.aggregate import (
    build_leaf_wall,
    build_metric_detail,
    build_overview,
    resolve_asof,
    rolled_values,
)
from octop.infra.amoeba.builtin_metrics import (
    BUILTIN_METRICS,
    ensure_builtin_metrics,
    ensure_missing_metrics,
)
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.amoeba import AmoebaRepo
from octop.infra.db.repos.departments import DepartmentRepo


def _setup(tmp_path: Path) -> tuple[AmoebaRepo, DepartmentRepo]:
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    amoeba = AmoebaRepo(db)
    ensure_builtin_metrics(amoeba)
    return amoeba, DepartmentRepo(db)


def _tree(dept_repo: DepartmentRepo) -> dict[str, int]:
    root = dept_repo.create("全省", None)
    assert root is not None
    am = dept_repo.create("武汉阿米巴", root.department_id)
    assert am is not None
    st1 = dept_repo.create("雄楚站", am.department_id)
    assert st1 is not None
    st2 = dept_repo.create("珞喻站", am.department_id)
    assert st2 is not None
    return {
        "root": root.department_id,
        "am": am.department_id,
        "st1": st1.department_id,
        "st2": st2.department_id,
    }


def test_rolled_values_derives_and_rejects_zero_division(tmp_path: Path) -> None:
    amoeba, dept_repo = _setup(tmp_path)
    ids = _tree(dept_repo)
    amoeba.upsert_snapshots(
        [
            (ids["st1"], "2026-11-10", "gas", 100.0),
            (ids["st1"], "2026-11-10", "die", 40.0),
            (ids["st2"], "2026-11-10", "gas", 60.0),
            (ids["st2"], "2026-11-10", "die", 20.0),
            (ids["st1"], "2026-11-10", "chgrev", 840.0),
            (ids["st1"], "2026-11-10", "kwh", 2000.0),
            # st2 has no charging data at all → kwh total comes from st1 only.
        ]
    )
    metrics = amoeba.list_metrics()
    values = rolled_values(amoeba, [ids["st1"], ids["st2"]], metrics, "2026-11-10", "2026-11-10", 1)
    assert values["gas"] == 160.0
    assert values["oil"] == 220.0  # gas + die derived after roll-up
    # Ratio metrics are recomputed from aggregated absolutes, never averaged:
    # chgfee = 840/2000 = 0.42 (a per-station average would give (0.42+0)/2).
    assert values["chgfee"] == 0.42
    # Division by zero yields None, not an exception.
    amoeba.upsert_snapshots([])
    empty = rolled_values(amoeba, [ids["st1"]], metrics, "2020-01-01", "2020-01-02", 1)
    assert empty["chgfee"] is None
    assert empty["gas"] is None


def test_new_report_metrics_backfill_an_existing_catalog_without_resetting_edits(
    tmp_path: Path,
) -> None:
    db = SqlitePool(tmp_path / "legacy.db")
    run_migrations(db)
    repo = AmoebaRepo(db)
    additions = {"neogp", "dis_onoff"}
    repo.upsert_builtin_metrics([m for m in BUILTIN_METRICS if m.metric_key not in additions])
    repo.update_metric("gas", {"enabled": False, "name_zh": "自定义名称"})
    ensure_missing_metrics(repo)
    ensure_missing_metrics(repo)
    gas = repo.get_metric("gas")
    assert gas is not None and not gas.enabled and gas.name_zh == "自定义名称"
    station = DepartmentRepo(db).create("测试站", None)
    assert station is not None
    day = "2026-11-10"
    inputs = {"nggp": 70, "chggp": 30, "d5g": 1, "d5n": 2, "d7n": 4, "d8n": 8}
    repo.upsert_snapshots(
        [(station.department_id, day, key, value) for key, value in inputs.items()]
    )
    vals = rolled_values(repo, [station.department_id], repo.list_metrics(), day, day, 1)
    assert (vals["neogp"], vals["dis_onoff"]) == (100, 15)
    db.close()


def test_sparse_source_keeps_missing_inputs_blank_and_reported_zero_visible(tmp_path: Path) -> None:
    amoeba, dept_repo = _setup(tmp_path)
    ids = _tree(dept_repo)
    amoeba.upsert_snapshots(
        [
            (ids["st1"], "2026-11-10", "gas", 12.0),
            (ids["st1"], "2026-11-10", "die", 0.0),
            (ids["st1"], "2026-11-11", "nonoilgp", 50.0),
            (ids["st1"], "2026-11-11", "d1g", 5.0),
        ]
    )
    overview = build_overview(
        amoeba,
        department_ids=[ids["st1"]],
        metrics=amoeba.list_metrics(),
        asof=date(2026, 11, 11),
        dim="d",
    )
    cards = overview["metrics"]
    assert cards["die"]["dims"] == {"d": None, "m": 0.0, "y": 0.0}
    assert cards["oil"]["spark"] == [
        {"date": "2026-11-10", "value": 12.0},
        {"date": "2026-11-11", "value": None},
    ]
    assert cards["oil"]["comparisons"]["d"] is None
    assert cards["nonoilgp"]["dims"]["d"] == 50.0
    assert cards["profit"]["dims"] == {"d": None, "m": None, "y": None}
    assert cards["dis"]["dims"] == {"d": None, "m": None, "y": None}


def test_days_placeholder_uses_dimension_progress(tmp_path: Path) -> None:
    amoeba, dept_repo = _setup(tmp_path)
    ids = _tree(dept_repo)
    amoeba.upsert_snapshots(
        [
            (ids["st1"], "2026-11-10", "gas", 210.0),
            (ids["st1"], "2026-11-10", "die", 90.0),
            (ids["st2"], "2026-11-10", "gas", 84.0),
            (ids["st2"], "2026-11-10", "die", 36.0),
            (ids["st1"], "2026-11-10", "guns", 10.0),
            (ids["st2"], "2026-11-10", "guns", 14.0),
        ]
    )
    metrics = amoeba.list_metrics()
    # gunvol = oil/(guns*{{days}}); oil = 420 across stations, guns = 24, days = 10.
    values = rolled_values(
        amoeba, [ids["st1"], ids["st2"]], metrics, "2026-11-01", "2026-11-10", 10
    )
    assert values["gunvol"] == 1.75


def test_build_overview_windows_and_groups(tmp_path: Path) -> None:
    amoeba, dept_repo = _setup(tmp_path)
    ids = _tree(dept_repo)
    amoeba.upsert_snapshots(
        [
            # Today (asof).
            (ids["st1"], "2026-11-11", "gas", 100.0),
            (ids["st1"], "2026-11-11", "die", 50.0),
            (ids["st2"], "2026-11-11", "gas", 25.0),
            (ids["st2"], "2026-11-11", "die", 25.0),
            # Yesterday (d prev-day base).
            (ids["st1"], "2026-11-10", "gas", 100.0),
            (ids["st1"], "2026-11-10", "die", 50.0),
            (ids["st2"], "2026-11-10", "gas", 50.0),
            (ids["st2"], "2026-11-10", "die", 50.0),
            # Last year same span (y yoy base).
            (ids["st1"], "2025-11-11", "gas", 400.0),
            (ids["st1"], "2025-11-11", "die", 400.0),
        ]
    )
    amoeba.upsert_budgets(
        [
            (ids["st1"], "2026-11", "gas", 6000.0),
            (ids["st2"], "2026-11", "gas", 3000.0),
            (ids["st1"], "2026", "gas", 12000.0),
        ]
    )
    asof = resolve_asof(amoeba)
    assert asof == date(2026, 11, 11)
    metrics = amoeba.list_metrics()
    scope = [ids["am"], ids["st1"], ids["st2"]]
    overview = build_overview(amoeba, department_ids=scope, metrics=metrics, asof=asof, dim="d")

    gas = overview["metrics"]["gas"]
    assert gas["budgets"] == {"m": 9000.0, "y": 12000.0}
    assert gas["previous_year"] == 400.0
    assert gas["dims"]["d"] == 125.0  # 100 + 25
    assert gas["dims"]["m"] == 275.0  # month-to-date = both days
    assert gas["dims"]["y"] == 275.0  # year-to-date covers this year only
    assert round(gas["delta_pct"], 4) == round((125.0 / 150.0 - 1) * 100, 4)  # vs yesterday
    assert gas["delta_kind"] == "mom"
    assert [p["value"] for p in gas["spark"]] == [150.0, 125.0]
    assert overview["metrics"]["oil"]["dims"]["d"] == 200.0  # 125 gas + 75 die

    categories = [g["category"] for g in overview["groups"]]
    assert categories[0] == "core"
    assert "oil" in overview["groups"][0]["metric_keys"]

    monthly = build_overview(amoeba, department_ids=scope, metrics=metrics, asof=asof, dim="m")
    gas_m = monthly["metrics"]["gas"]
    assert gas_m["dims"]["m"] == 275.0
    assert gas_m["budget_value"] == 9000.0
    assert round(gas_m["budget_pct"], 4) == round(275.0 / 9000.0 * 100, 4)
    assert gas_m["delta_pct"] is None  # month compares against budget, not delta

    yearly = build_overview(amoeba, department_ids=scope, metrics=metrics, asof=asof, dim="y")
    gas_y = yearly["metrics"]["gas"]
    assert gas_y["dims"]["y"] == 275.0
    assert gas_y["delta_kind"] == "yoy"
    assert round(gas_y["delta_pct"], 4) == round((275.0 / 400.0 - 1) * 100, 4)
    assert (
        gas["comparisons"]
        == gas_m["comparisons"]
        == gas_y["comparisons"]
        == {
            "d": gas["delta_pct"],
            "m": gas_m["budget_pct"],
            "y": gas_y["delta_pct"],
        }
    )


def test_metric_detail_ranks_leaves_only(tmp_path: Path) -> None:
    amoeba, dept_repo = _setup(tmp_path)
    ids = _tree(dept_repo)
    amoeba.upsert_snapshots(
        [
            (ids["st1"], "2026-11-11", "gas", 100.0),
            (ids["st2"], "2026-11-11", "gas", 40.0),
        ]
    )
    departments = dept_repo.list_all()
    metrics = amoeba.list_metrics()
    detail = build_metric_detail(
        amoeba,
        department_ids=[ids["root"], ids["am"], ids["st1"], ids["st2"]],
        departments=departments,
        metrics=metrics,
        metric_key="gas",
        asof=date(2026, 11, 11),
        dim="d",
    )
    assert detail is not None
    ranked = [(r["department_id"], r["value"]) for r in detail["ranking"]]
    # The amoeba and root are not leaves — ranking covers stations only.
    assert ranked == [(ids["st1"], 100.0), (ids["st2"], 40.0)]
    assert [p["value"] for p in detail["trend"]] == [140.0]


def test_point_in_time_metrics_take_latest_not_sum(tmp_path: Path) -> None:
    amoeba, dept_repo = _setup(tmp_path)
    ids = _tree(dept_repo)
    # Inventory is a stock metric (agg=last): daily rows 100, 120, 140 must roll
    # up to the newest value (140), never to the flow sum (360).
    amoeba.upsert_snapshots(
        [
            (ids["st1"], "2026-11-09", "invcost", 100.0),
            (ids["st1"], "2026-11-10", "invcost", 120.0),
            (ids["st1"], "2026-11-11", "invcost", 140.0),
            (ids["st2"], "2026-11-11", "invcost", 60.0),
            (ids["st1"], "2026-11-11", "rev", 5000.0),
            (ids["st2"], "2026-11-11", "rev", 3000.0),
        ]
    )
    metrics = amoeba.list_metrics()
    values = rolled_values(
        amoeba, [ids["st1"], ids["st2"]], metrics, "2026-11-01", "2026-11-11", 11
    )
    assert values["invcost"] == 200.0  # 140 (latest) + 60 (latest)
    assert values["rev"] == 8000.0  # flow metric still sums


def test_leaf_wall_ranks_leaves_with_share(tmp_path: Path) -> None:
    amoeba, dept_repo = _setup(tmp_path)
    ids = _tree(dept_repo)
    amoeba.upsert_snapshots(
        [
            (ids["st1"], "2026-11-11", "gas", 300.0),
            (ids["st1"], "2026-11-11", "chgrev", 840.0),
            (ids["st1"], "2026-11-11", "kwh", 2000.0),
            (ids["st2"], "2026-11-11", "gas", 100.0),
            (ids["st2"], "2026-11-11", "chgrev", 210.0),
            (ids["st2"], "2026-11-11", "kwh", 500.0),
        ]
    )
    departments = dept_repo.list_all()
    metrics = amoeba.list_metrics()
    rows = build_leaf_wall(
        amoeba,
        department_ids=[ids["am"], ids["st1"], ids["st2"]],
        departments=departments,
        metrics=metrics,
        metric_key="gas",
        asof=date(2026, 11, 11),
        dim="d",
    )
    assert rows is not None
    assert [r["name"] for r in rows] == ["雄楚站", "珞喻站"]
    assert [r["value"] for r in rows] == [300.0, 100.0]
    assert [round(float(r["share"]), 2) for r in rows] == [75.0, 25.0]

    # Ratio metrics stay per-leaf correct (0.42 and 0.42 here, not a pooled mix).
    ratio = build_leaf_wall(
        amoeba,
        department_ids=[ids["am"], ids["st1"], ids["st2"]],
        departments=departments,
        metrics=metrics,
        metric_key="chgfee",
        asof=date(2026, 11, 11),
        dim="d",
    )
    assert ratio is not None
    assert all(abs(float(r["value"]) - 0.42) < 1e-9 for r in ratio)

    assert (
        build_leaf_wall(
            amoeba,
            department_ids=[ids["am"]],
            departments=departments,
            metrics=metrics,
            metric_key="nope",
            asof=date(2026, 11, 11),
            dim="d",
        )
        is None
    )
