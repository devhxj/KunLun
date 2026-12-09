"""HTTP-level tests for the amoeba board API."""

from __future__ import annotations

import json
from typing import Any
from unittest.mock import AsyncMock
from uuid import uuid4

from octop.infra.amoeba import source
from octop.infra.amoeba.builtin_metrics import ensure_missing_metrics
from octop.infra.amoeba.settings_store import AmoebaSourceSettingsStore
from octop.infra.errors import ErrorCode, OctopError
from tests.support.auth import TEST_PASSWORD, bearer, login

OVERVIEW = "/api/amoeba/overview"
TREE = "/api/amoeba/tree"
SOURCE = "/api/amoeba/source"
METRICS = "/api/amoeba/metrics"
BINDINGS = "/api/amoeba/bindings"
SHARED_BOARDS = "/api/amoeba/shared-boards"


async def test_share_html_snapshot_and_withdraw(env) -> None:
    client, _, auth = env
    assert (await client.get(SHARED_BOARDS)).status_code == 401
    assert (await client.get(SHARED_BOARDS, headers=auth)).json() == []

    invalid = await client.post(
        SHARED_BOARDS, headers=auth, files={"file": ("board.html", b"not HTML", "text/html")}
    )
    assert invalid.status_code == 400
    html = b"<!DOCTYPE html><html><body><h1>November</h1></body></html>"
    uploaded = await client.post(
        SHARED_BOARDS, headers=auth, files={"file": ("November.html", html, "text/html")}
    )
    assert uploaded.status_code == 201, uploaded.text
    board = uploaded.json()
    assert board["filename"] == "November.html"
    assert board["name"] == "November.html"
    assert board["can_withdraw"] is True
    snapshot = f"{SHARED_BOARDS}/{board['id']}"

    user = await client.post(
        "/api/users",
        headers=auth,
        json={"username": "boardreader", "password": TEST_PASSWORD, "role": "user"},
    )
    assert user.status_code == 201, user.text
    reader_auth = bearer(await login(client, username="boardreader", password=TEST_PASSWORD))
    listing = await client.get(SHARED_BOARDS, headers=reader_auth)
    assert listing.json() == [{**board, "can_withdraw": False}]
    read = await client.get(snapshot, headers=reader_auth)
    assert read.content == html
    assert read.headers["content-type"] == "application/octet-stream"
    assert read.headers["content-disposition"].startswith("attachment")
    assert (await client.delete(snapshot, headers=reader_auth)).status_code == 403

    updated = await client.patch(
        f"/api/users/{user.json()['id']}", headers=auth, json={"permissions": []}
    )
    assert updated.status_code == 200, updated.text
    assert (await client.get(snapshot, headers=reader_auth)).status_code == 403
    assert (await client.delete(snapshot, headers=auth)).status_code == 204
    assert (await client.get(snapshot, headers=auth)).status_code == 404
    assert (await client.get(SHARED_BOARDS, headers=auth)).json() == []


async def test_personal_dashboard_visibility_and_replacement(env) -> None:
    client, server, admin = env
    accounts = {}
    for name in ("boardowner", "ingroup", "outsider"):
        created = await client.post(
            "/api/users",
            headers=admin,
            json={"username": name, "password": TEST_PASSWORD, "role": "user"},
        )
        assert created.status_code == 201
        accounts[name] = created.json()["id"]
    owner = bearer(await login(client, username="boardowner", password=TEST_PASSWORD))
    member = bearer(await login(client, username="ingroup", password=TEST_PASSWORD))
    outsider = bearer(await login(client, username="outsider", password=TEST_PASSWORD))
    repos = server.services.repos
    group = repos.user_group_repo.create(name="Retail", description=None)
    group_id = group.user_group_id
    repos.user_group_member_repo.replace(group_id, [accounts["ingroup"]])
    groups = await client.get(f"{SHARED_BOARDS}/groups", headers=owner)
    assert groups.json() == [{"id": group_id, "name": "Retail"}]

    original = b"<!DOCTYPE html><html><body>First</body></html>"
    new_html = b"<!DOCTYPE html><html><body>Second</body></html>"
    uploaded = await client.post(
        SHARED_BOARDS,
        headers=owner,
        data={"visibility": "owner", "name": " Retail report "},
        files={"file": ("Report.html", original, "text/html")},
    )
    assert uploaded.status_code == 201, uploaded.text
    board = uploaded.json()
    assert board["filename"] == "Report.html"
    assert board["name"] == "Retail report"
    path = f"{SHARED_BOARDS}/{board['id']}"
    assert (await client.get(SHARED_BOARDS, headers=owner)).json() == [board]
    assert (await client.get(SHARED_BOARDS, headers=owner, params={"mine": 1})).json() == [board]
    assert (await client.get(SHARED_BOARDS, headers=admin)).json() == []
    assert (await client.get(path, headers=outsider)).status_code == 404

    audience = {"visibility": "groups", "group_ids": [group_id]}
    assert (await client.patch(path, headers=outsider, json=audience)).status_code == 403
    changed = await client.patch(path, headers=owner, json=audience)
    assert changed.status_code == 200 and changed.json()["group_ids"] == [group_id]
    assert (await client.get(SHARED_BOARDS, headers=member)).json()[0]["id"] == board["id"]
    assert (await client.get(SHARED_BOARDS, headers=member, params={"mine": 1})).json() == []
    assert (await client.get(SHARED_BOARDS, headers=outsider)).json() == []
    assert (await client.get(path, headers=member)).content == original

    name_path = f"{path}/name"
    new_name = {"name": "Updated retail report"}
    for viewer_auth in (member, admin):
        assert (await client.put(name_path, headers=viewer_auth, json=new_name)).status_code == 403
    for invalid_name in ("   ", "a" * 181):
        invalid = await client.put(name_path, headers=owner, json={"name": invalid_name})
        assert invalid.status_code == 400
    renamed = await client.put(name_path, headers=owner, json=new_name)
    assert renamed.status_code == 200, renamed.text
    assert renamed.json() == {**changed.json(), **new_name}
    assert (await client.get(SHARED_BOARDS, headers=member)).json()[0]["name"] == new_name["name"]

    files = {"file": ("replacement.html", new_html, "text/html")}
    assert (await client.put(f"{path}/file", headers=member, files=files)).status_code == 403
    replaced = await client.put(f"{path}/file", headers=owner, files=files)
    assert replaced.status_code == 200 and replaced.json() == renamed.json()
    assert (await client.get(path, headers=member)).content == new_html

    invalid = await client.put(
        f"{path}/file", headers=owner, files={"file": ("invalid.html", b"oops", "text/html")}
    )
    assert invalid.status_code == 400
    assert (await client.get(path, headers=member)).content == new_html
    repos.user_group_member_repo.replace(group_id, [])
    assert (await client.get(path, headers=member)).status_code == 404
    assert (await client.get(SHARED_BOARDS, headers=member)).json() == []
    assert (await client.patch(path, headers=owner, json={"visibility": "all"})).status_code == 200
    assert (await client.get(path, headers=outsider)).content == new_html
    assert (
        await client.patch(path, headers=owner, json={"visibility": "owner"})
    ).status_code == 200
    assert (await client.get(path, headers=outsider)).status_code == 404
    assert (await client.get(path, headers=owner)).content == new_html

    group_upload = await client.post(
        SHARED_BOARDS,
        headers=owner,
        data={"visibility": "groups", "group_ids": group_id},
        files={"file": ("Group.html", original, "text/html")},
    )
    assert group_upload.status_code == 201 and group_upload.json()["group_ids"] == [group_id]

    legacy_id = uuid4().hex
    legacy = server.services.paths.root / "amoeba-shared-boards" / legacy_id
    legacy.mkdir()
    metadata = {
        "id": legacy_id,
        "filename": "Legacy.html",
        "owner_id": accounts["boardowner"],
        "created_at": 1,
    }
    (legacy / "board.json").write_text(json.dumps(metadata), encoding="utf-8")
    (legacy / "board.html").write_bytes(original)
    legacy_visible = await client.get(SHARED_BOARDS, headers=outsider)
    assert [b["id"] for b in legacy_visible.json()] == [legacy_id]
    assert legacy_visible.json()[0]["name"] == "Legacy.html"
    assert (await client.get(f"{SHARED_BOARDS}/{legacy_id}", headers=outsider)).content == original


async def test_targeted_dashboard_requires_matching_role_and_direct_department(env) -> None:
    client, server, admin = env
    departments = server.services.repos.department_repo
    branch = departments.create("Branch", None)
    station = departments.create("Station", branch.department_id)
    other = departments.create("Other office", None)
    role = await client.post(
        "/api/users/roles",
        headers=admin,
        json={"user_role_name": "Supervisor", "permissions": ["amoeba"]},
    )
    assert role.status_code == 201, role.text
    role_id = role.json()["user_role_id"]
    accounts = {}
    for name, assigned_role, assigned_departments in (
        ("targetowner", "user", [branch.department_id]),
        ("targetreader", role_id, [other.department_id, branch.department_id]),
        ("wrongdepartment", role_id, [station.department_id]),
        ("wrongrole", "user", [branch.department_id]),
    ):
        created = await client.post(
            "/api/users",
            headers=admin,
            json={
                "username": name,
                "password": TEST_PASSWORD,
                "role": assigned_role,
                "department_ids": assigned_departments,
            },
        )
        assert created.status_code == 201, created.text
        accounts[name] = (
            created.json()["id"],
            bearer(await login(client, username=name, password=TEST_PASSWORD)),
        )
    _, owner = accounts["targetowner"]
    reader_id, reader = accounts["targetreader"]
    _, wrong_department = accounts["wrongdepartment"]
    _, wrong_role = accounts["wrongrole"]

    options = await client.get(f"{SHARED_BOARDS}/audience-options", headers=owner)
    assert options.status_code == 200, options.text
    assert {"id": role_id, "name": "Supervisor"} in options.json()["roles"]
    assert options.json()["departments"] == [
        {"department_id": branch.department_id, "parent_id": None, "name": "Branch"},
        {
            "department_id": station.department_id,
            "parent_id": branch.department_id,
            "name": "Station",
        },
    ]

    html = b"<!DOCTYPE html><html><body>Team dashboard</body></html>"
    files = {"file": ("Team.html", html, "text/html")}
    for invalid in (
        {},
        {"role_ids": ["unknown-role"]},
        {"department_ids": [str(other.department_id)]},
    ):
        response = await client.post(
            SHARED_BOARDS, headers=owner, data={"visibility": "targeted", **invalid}, files=files
        )
        assert response.status_code == 400, response.text
        assert response.json()["error"]["code"] == "AMOEBA_BOARD_AUDIENCE_INVALID"
    assert (await client.get(SHARED_BOARDS, headers=owner)).json() == []

    uploaded = await client.post(
        SHARED_BOARDS,
        headers=owner,
        data={
            "visibility": "targeted",
            "role_ids": [role_id, "admin"],
            "department_ids": [str(branch.department_id)],
        },
        files=files,
    )
    assert uploaded.status_code == 201, uploaded.text
    board = uploaded.json()
    path = f"{SHARED_BOARDS}/{board['id']}"
    assert board["role_ids"] == [role_id, "admin"]
    assert board["department_ids"] == [branch.department_id]
    assert (await client.get(path, headers=owner)).content == html
    assert (await client.get(path, headers=reader)).content == html
    listing = (await client.get(SHARED_BOARDS, headers=reader)).json()
    assert listing == [{**board, "can_withdraw": False, "role_ids": [], "department_ids": []}]
    for excluded in (wrong_department, wrong_role, admin):
        assert (await client.get(SHARED_BOARDS, headers=excluded)).json() == []
        assert (await client.get(path, headers=excluded)).status_code == 404
    assert (await client.delete(path, headers=admin)).status_code == 403

    role_only = {"visibility": "targeted", "role_ids": [role_id]}
    assert (await client.patch(path, headers=reader, json=role_only)).status_code == 403
    assert (
        await client.patch(path, headers=owner, json={"visibility": "targeted"})
    ).status_code == 400
    assert (await client.get(path, headers=wrong_department)).status_code == 404
    updated = await client.patch(path, headers=owner, json=role_only)
    assert updated.status_code == 200 and updated.json()["department_ids"] == []
    assert (await client.get(path, headers=wrong_department)).content == html
    assert (await client.get(path, headers=wrong_role)).status_code == 404

    department_only = {"visibility": "targeted", "department_ids": [branch.department_id]}
    updated = await client.patch(path, headers=owner, json=department_only)
    assert updated.status_code == 200 and updated.json()["role_ids"] == []
    assert (await client.get(path, headers=wrong_role)).content == html
    departments.remove_account(branch.department_id, reader_id)
    assert (await client.get(SHARED_BOARDS, headers=reader)).json() == []
    assert (await client.get(path, headers=reader)).status_code == 404


async def _seed_tree(server: Any, monkeypatch: Any) -> tuple[dict[str, int], list]:
    repos = server.services.repos
    root = repos.department_repo.create("全省", None)
    assert root is not None
    am = repos.department_repo.create("武汉阿米巴", root.department_id)
    assert am is not None
    other = repos.department_repo.create("江汉平原阿米巴", root.department_id)
    assert other is not None
    st1 = repos.department_repo.create("雄楚大道站", am.department_id)
    assert st1 is not None
    st2 = repos.department_repo.create("珞喻路站", am.department_id)
    assert st2 is not None
    st3 = repos.department_repo.create("荆州古城站", other.department_id)
    assert st3 is not None
    facts = [
        (st1.department_id, "2026-11-11", "gas", 100.0),
        (st1.department_id, "2026-11-11", "die", 50.0),
        (st1.department_id, "2026-11-11", "rev", 40000.0),
        (st2.department_id, "2026-11-11", "gas", 25.0),
        (st2.department_id, "2026-11-11", "die", 25.0),
        (st3.department_id, "2026-11-11", "gas", 777.0),
        (st3.department_id, "2026-11-11", "die", 0.0),
    ]
    for department in (am, other, st1, st2, st3):
        repos.department_repo.save_profile(
            department.department_id,
            department.name,
            None,
            json.dumps({"site_code": f"S{department.department_id}"}),
        )
    store = AmoebaSourceSettingsStore.from_services(server.services)
    store.save(enabled=True, url="http://127.0.0.1:8765/mcp", token="test-token")

    async def board_data(url, token, *, unit_keys, metric_keys, date_from, date_to):
        assert (url, token) == ("http://127.0.0.1:8765/mcp", "test-token")
        return {
            "rows": [
                {"unit_key": f"S{dept}", "date": day, "metric_key": key, "value": value}
                for dept, day, key, value in facts
                if f"S{dept}" in unit_keys and key in metric_keys and date_from <= day <= date_to
            ],
            "budgets": [],
        }

    monkeypatch.setattr(source, "fetch_board_data", board_data)
    return {
        "root": root.department_id,
        "am": am.department_id,
        "other": other.department_id,
        "st1": st1.department_id,
        "st2": st2.department_id,
        "st3": st3.department_id,
    }, facts


async def test_station_drill_keeps_parent_reporting_date_across_month_boundary(
    env, monkeypatch
) -> None:
    client, server, admin = env
    ids, facts = await _seed_tree(server, monkeypatch)
    facts[:] = [
        (dept, "2026-10-31" if dept == ids["st1"] else day, key, val)
        for dept, day, key, val in facts
    ]
    root = (
        await client.get(OVERVIEW, headers=admin, params={"dept": ids["root"], "dim": "m"})
    ).json()
    assert root["asof"] == "2026-11-11"
    params = {"dept": ids["st1"], "dim": "m", "asof": root["asof"]}
    station = (await client.get(OVERVIEW, headers=admin, params=params)).json()
    assert station["asof"] == root["asof"]
    assert station["latest_reported_date"] == "2026-10-31"
    assert station["metrics"]["gas"]["dims"] == {"d": None, "m": None, "y": 100.0}
    detail = (await client.get("/api/amoeba/metrics/gas", headers=admin, params=params)).json()
    assert detail["metric"]["dims"] == station["metrics"]["gas"]["dims"]
    peers = (
        await client.get(
            "/api/amoeba/leaves",
            headers=admin,
            params={**params, "dept": ids["am"], "metric": "gas"},
        )
    ).json()
    assert [(row["department_id"], row["value"]) for row in peers["rows"]] == [(ids["st2"], 25.0)]


async def test_overview_latest_reported_date_uses_scoped_finite_actuals(env, monkeypatch) -> None:
    client, server, admin = env
    ids, _ = await _seed_tree(server, monkeypatch)
    await client.get(METRICS, headers=admin)
    disabled = await client.patch(f"{METRICS}/die", headers=admin, json={"enabled": False})
    assert disabled.status_code == 200
    station, other = f"S{ids['st1']}", f"S{ids['st3']}"

    def row(unit: str, day: str, key: str, value: Any) -> dict[str, Any]:
        return {"unit_key": unit, "date": day, "metric_key": key, "value": value}

    rows = [
        row(station, "2020-11-10", "gas", 0),
        row(station, "2020-11-08", "gas", 5),
        row(other, "2020-11-20", "gas", 10),
        row(station, "2020-11-21", "gas", 9),
        row(station, "2020-11-19", "die", 80),
        row(station, "2020-11-18", "oil", 8),  # derived locally
        row(station, "2020-11-17", "gas", float("inf")),
        row(station, "2020-11-16", "gas", False),
        row(station, "2020-11-15", "gas", None),
        row(station, "2020-11-14-invalid", "gas", 5),
    ]
    fetch = AsyncMock(
        return_value={
            "rows": rows,
            "budgets": [
                {"unit_key": station, "period": "2020-11", "metric_key": "oil", "value": 100}
            ],
            "asof": "2020-11-20",
        }
    )
    monkeypatch.setattr(source, "fetch_board_data", fetch)
    params = {"dept": ids["st1"], "dim": "d", "asof": "2020-11-20"}
    result = await client.get(OVERVIEW, headers=admin, params=params)
    assert result.status_code == 200
    body = result.json()
    assert (body["asof"], body["latest_reported_date"]) == ("2020-11-20", "2020-11-10")
    assert body["metrics"]["gas"]["dims"]["d"] is None
    fetch.assert_awaited_once()
    assert fetch.await_args.kwargs["unit_keys"] == [station]
    assert "die" not in fetch.await_args.kwargs["metric_keys"]

    del rows[:2]  # only budget, invalid, out-of-scope or out-of-window data remain
    empty = (await client.get(OVERVIEW, headers=admin, params=params)).json()
    assert (empty["asof"], empty.get("latest_reported_date")) == ("2020-11-20", None)
    AmoebaSourceSettingsStore.from_services(server.services).save(enabled=False, url="")
    no_source = (await client.get(OVERVIEW, headers=admin, params=params)).json()
    assert (no_source["asof"], no_source.get("latest_reported_date")) == (None, None)
    assert fetch.await_count == 2


async def test_mcp_overview_ignores_boolean_budgets_and_malformed_rows(env, monkeypatch) -> None:
    client, server, admin = env
    ids, _ = await _seed_tree(server, monkeypatch)
    station = f"S{ids['st1']}"
    data = {
        "rows": [{"unit_key": station, "date": "2020-11-10", "metric_key": "gas", "value": 5}],
        "budgets": [{"unit_key": station, "period": "2020-11", "metric_key": "gas", "value": True}],
    }
    monkeypatch.setattr(source, "fetch_board_data", AsyncMock(return_value=data))
    params = {"dept": ids["st1"], "dim": "m", "asof": "2020-11-10"}
    response = await client.get(OVERVIEW, headers=admin, params=params)
    assert response.status_code == 200
    gas = response.json()["metrics"]["gas"]
    assert gas["dims"]["m"] == 5
    assert gas["budget_value"] is None
    assert gas["budget_pct"] is None

    data["rows"].append(None)
    data["budgets"].extend(
        ["invalid", {"unit_key": station, "period": "2020-11", "metric_key": "gas", "value": 10}]
    )
    response = await client.get(OVERVIEW, headers=admin, params=params)
    assert response.status_code == 200
    gas = response.json()["metrics"]["gas"]
    assert (gas["dims"]["m"], gas["budget_value"], gas["budget_pct"]) == (5, 10, 50)


async def test_mcp_board_uses_source_metrics_for_cards_and_drilldowns(env, monkeypatch) -> None:
    client, server, auth = env
    ids, facts = await _seed_tree(server, monkeypatch)
    metric = "mcp_only"
    facts[:] = [
        (ids["st1"], "2020-11-10", metric, 10),
        (ids["st1"], "2020-11-20", metric, 20),
        (ids["st2"], "2020-11-15", metric, 5),
        (ids["st3"], "2020-11-15", metric, 999),
        (ids["st1"], "2020-11-20", "oil", 31),
        (ids["st1"], "2020-11-20", "gas", 999),
    ]
    repo = server.services.repos.department_repo
    for key, level in [("am", "area"), ("st1", "station"), ("st2", "station")]:
        repo.set_data_level(ids[key], level)
    catalog = {
        metric: source.SourceMetric(
            metric_key=metric,
            name="Remote price",
            unit="credits",
            definition="Daily price",
            aggregation="last",
        ),
        "oil": source.SourceMetric(
            metric_key="oil",
            name="Remote oil",
            unit="gallons",
            definition="Reported oil",
            aggregation="sum",
        ),
    }
    monkeypatch.setattr(source, "fetch_metric_catalog", AsyncMock(return_value=catalog))

    def unexpected_catalog(*args, **kwargs):
        raise AssertionError("MCP mode accessed the local metrics catalog")

    monkeypatch.setattr(type(server.services.repos.amoeba_repo), "list_metrics", unexpected_catalog)
    monkeypatch.setattr("octop.api.routers.amoeba._ensure_catalog", unexpected_catalog)
    scope = {
        "source": "mcp",
        "dept": ids["am"],
        "asof": "2020-11-20",
        "range_start": "2020-11-10",
        "dim": "range",
    }
    response = await client.get(
        OVERVIEW,
        headers=auth,
        params={**scope, "include_comparison": True, "include_unit_values": True},
    )
    assert response.status_code == 200, response.text
    overview = response.json()
    assert overview["groups"] == []
    assert "supported_metric_keys" not in overview
    assert overview["latest_reported_date"] == "2020-11-20"
    assert set(overview["metrics"]) == {metric, "oil"}
    card = overview["metrics"][metric]
    assert (card["name_zh"], card["unit"], card["note_zh"], card["dims"]["range"]) == (
        "Remote price",
        "credits",
        "Daily price",
        25,
    )
    trend = [
        {"date": "2020-11-10", "value": 10},
        {"date": "2020-11-15", "value": 5},
        {"date": "2020-11-20", "value": 20},
    ]
    assert card["spark"] == trend
    oil = overview["metrics"]["oil"]
    assert (oil["name_en"], oil["unit"], oil["formula"], oil["dims"]["range"]) == (
        "Remote oil",
        "gallons",
        "",
        31,
    )
    assert {
        row["department_id"]: row["values"][metric] for row in overview["comparison"]["rows"]
    } == {
        ids["st1"]: 20,
        ids["st2"]: 5,
    }
    assert {int(unit): values[metric] for unit, values in overview["unit_values"].items()} == {
        ids["st1"]: 20,
        ids["st2"]: 5,
    }
    detail_response = await client.get(f"{METRICS}/{metric}", headers=auth, params=scope)
    assert detail_response.status_code == 200, detail_response.text
    detail = detail_response.json()
    assert detail["metric"]["dims"]["range"] == 25
    assert detail["trend"] == trend
    assert [row["value"] for row in detail["ranking"]] == [20, 5]
    assert (await client.get(f"{METRICS}/gas", headers=auth, params=scope)).status_code == 404
    leaves = await client.get(
        "/api/amoeba/leaves", headers=auth, params={**scope, "metric": metric}
    )
    assert leaves.status_code == 200, leaves.text
    assert {row["department_id"]: row["value"] for row in leaves.json()["rows"]} == {
        ids["st1"]: 20,
        ids["st2"]: 5,
    }


async def test_business_board_merges_catalog_and_uses_reported_actuals_before_formulas(
    env, monkeypatch
) -> None:
    client, server, auth = env
    ids, facts = await _seed_tree(server, monkeypatch)
    repo = server.services.repos.amoeba_repo
    ensure_missing_metrics(repo)
    assert repo.update_metric("rev", {"enabled": False})
    assert repo.update_metric("gas", {"name_zh": "当地汽油销量"})
    departments = server.services.repos.department_repo
    for key, level in [("am", "area"), ("st1", "station"), ("st2", "station")]:
        departments.set_data_level(ids[key], level)
    facts[:] = [
        (ids["st1"], "2020-11-19", "gas", 6),
        (ids["st1"], "2020-11-19", "die", 4),
        (ids["st1"], "2020-11-20", "gas", 11),
        (ids["st1"], "2020-11-20", "die", 9),
        (ids["st1"], "2020-11-20", "oil", 0),
        (ids["st1"], "2020-11-20", "oilcust", 20),
        (ids["st1"], "2020-11-20", "rev", 500),
        (ids["st1"], "2020-11-19", "mcp_only", 11),
        (ids["st1"], "2020-11-20", "mcp_only", 12),
        (ids["st2"], "2020-11-20", "gas", 14),
        (ids["st2"], "2020-11-20", "die", 6),
        (ids["st3"], "2020-11-20", "oil", 999),
        (ids["st3"], "2020-11-20", "mcp_only", 999),
        (ids["st1"], "2020-11-21", "dis_die", 50),  # absent from the source catalog
    ]
    catalog = {
        key: source.SourceMetric(
            metric_key=key,
            name=f"Remote {key}",
            unit="units",
            definition="",
            aggregation="last" if key == "mcp_only" else "sum",
        )
        for key in ("gas", "die", "oil", "oilcust", "noncust", "mcp_only", "rev", "d2g")
    }
    fetch_catalog = AsyncMock(return_value=catalog)
    monkeypatch.setattr(source, "fetch_metric_catalog", fetch_catalog)
    fetch_data = AsyncMock(wraps=source.fetch_board_data)
    monkeypatch.setattr(source, "fetch_board_data", fetch_data)
    params = {"dept": ids["am"], "asof": "2020-11-21", "range_start": "2020-11-19", "dim": "range"}
    response = await client.get(
        OVERVIEW,
        headers=auth,
        params={**params, "source": "business", "include_comparison": 1, "include_unit_values": 1},
    )
    assert response.status_code == 200, response.text
    overview = response.json()
    assert overview["latest_reported_date"] == "2020-11-20"
    assert set(overview["supported_metric_keys"]) == (set(catalog) - {"rev"}) | {
        "conv",
        "dis2",
        "oilPay",
    }
    assert set(fetch_data.call_args.kwargs["metric_keys"]) == set(catalog) - {"rev"}
    assert overview["groups"][0] == {
        "category": "core",
        "metric_keys": ["oil", "ng", "kwh", "profit", "dis"],
    }
    grouped = {key for group in overview["groups"] for key in group["metric_keys"]}
    assert grouped.isdisjoint({"rev", "oilcust", "mcp_only"})
    cards = overview["metrics"]
    assert "rev" not in cards
    assert cards["gas"]["name_zh"] == "当地汽油销量"
    assert cards["oil"]["formula"] == "gas+die"
    assert cards["oil"]["dims"] == {"range": 0, "d": None, "m": 0, "y": 0}
    assert cards["oil"]["spark"] == [
        {"date": "2020-11-19", "value": 10},
        {"date": "2020-11-20", "value": 0},
    ]
    assert cards["oilcust"]["dims"]["range"] == 20
    assert cards["mcp_only"]["name_zh"] == "Remote mcp_only"
    assert cards["mcp_only"]["dims"]["range"] == 12
    assert cards["conv"]["dims"]["range"] is None
    assert cards["noncust"]["dims"]["range"] is None
    assert cards["ng"]["dims"]["range"] is None
    assert {r["department_id"]: r["values"]["oil"] for r in overview["comparison"]["rows"]} == {
        ids["st1"]: 0,
        ids["st2"]: 20,
    }
    assert overview["unit_values"][str(ids["st1"])]["oilcust"] == 20

    business_params = {**params, "source": "business"}
    for key, expected in {
        "oil": [20, 0],
        "oilcust": [20],
        "mcp_only": [12],
        "oilPay": [72, 0],
    }.items():
        detail = await client.get(f"{METRICS}/{key}", headers=auth, params=business_params)
        assert detail.status_code == 200, detail.text
        assert [row["value"] for row in detail.json()["ranking"]] == expected
        if key == "oil":
            assert detail.json()["metric"]["dims"] == cards[key]["dims"]
            assert detail.json()["trend"] == cards[key]["spark"]
        leaves = await client.get(
            "/api/amoeba/leaves", headers=auth, params={**business_params, "metric": key}
        )
        assert leaves.status_code == 200, leaves.text
        assert [row["value"] for row in leaves.json()["rows"]] == expected

    assert (
        await client.get(f"{METRICS}/rev", headers=auth, params=business_params)
    ).status_code == 404
    leaves = await client.get(
        "/api/amoeba/leaves", headers=auth, params={**business_params, "metric": "rev"}
    )
    assert leaves.status_code == 404
    default = await client.get(OVERVIEW, headers=auth, params=params)
    assert default.status_code == 200, default.text
    default_overview = default.json()
    assert "supported_metric_keys" not in default_overview
    assert "mcp_only" not in default_overview["metrics"]
    assert "oilcust" not in default_overview["metrics"]
    assert default_overview["metrics"]["oil"]["dims"]["range"] == 50

    fetch_catalog.return_value = {key: catalog[key] for key in ("gas", "die")}
    facts.clear()
    unreported = await client.get(
        OVERVIEW, headers=auth, params={"dept": ids["am"], "source": "business"}
    )
    assert unreported.status_code == 200, unreported.text
    assert unreported.json()["asof"] is None
    assert set(unreported.json()["supported_metric_keys"]) == {"gas", "die", "oil", "oilPay"}

    fetch_catalog.return_value = {}
    fetch_data.reset_mock()
    empty_catalog = await client.get(OVERVIEW, headers=auth, params=business_params)
    assert empty_catalog.status_code == 200, empty_catalog.text
    assert empty_catalog.json()["supported_metric_keys"] == []
    assert empty_catalog.json()["metrics"]["oil"]["dims"]["range"] is None
    fetch_data.assert_not_awaited()


async def test_mcp_board_reports_unavailable_source_catalog_and_actuals(env, monkeypatch) -> None:
    client, server, auth = env
    params = {"source": "mcp", "asof": "2020-11-20"}
    unavailable = await client.get(OVERVIEW, headers=auth, params=params)
    assert unavailable.status_code == 400, unavailable.text
    assert unavailable.json()["error"]["code"] == "AMOEBA_SOURCE_NOT_CONFIGURED"
    ids, _ = await _seed_tree(server, monkeypatch)
    params["dept"] = str(ids["am"])
    catalog = AsyncMock(return_value=None)
    monkeypatch.setattr(source, "fetch_metric_catalog", catalog)
    for path in [OVERVIEW, f"{METRICS}/oil", "/api/amoeba/leaves"]:
        missing = await client.get(path, headers=auth, params=params)
        assert missing.status_code == 502, missing.text
        assert missing.json()["error"]["details"] == {"reason": "metric_catalog_unavailable"}
    catalog.return_value = {
        "oil": source.SourceMetric(
            metric_key="oil",
            name="Remote oil",
            unit="liters",
            definition="",
            aggregation="sum",
        ),
    }
    monkeypatch.setattr(
        source,
        "fetch_board_data",
        AsyncMock(side_effect=OctopError.localized(ErrorCode.AMOEBA_SYNC_FAILED)),
    )
    for path in [OVERVIEW, f"{METRICS}/oil", "/api/amoeba/leaves"]:
        disconnected = await client.get(path, headers=auth, params=params)
        assert disconnected.status_code == 502, disconnected.text
        assert disconnected.json()["error"]["code"] == "AMOEBA_SYNC_FAILED"


async def test_custom_period_includes_endpoints_and_matches_detail_and_peer_ranking(
    env, monkeypatch
) -> None:
    client, server, admin = env
    ids, facts = await _seed_tree(server, monkeypatch)
    facts[:] = [
        (ids[station], "2020-11-" + day, "rev", value)
        for station, day, value in [
            ("st1", "09", 10),
            ("st1", "10", 12),
            ("st1", "20", 18),
            ("st1", "21", 1000),
            ("st2", "15", 5),
            ("st3", "15", 777),
        ]
    ]
    dept_repo = server.services.repos.department_repo
    for key, level in [("am", "area"), ("st1", "station"), ("st2", "station")]:
        dept_repo.set_data_level(ids[key], level)
    scope = {"dept": ids["am"], "asof": "2020-11-20", "range_start": "2020-11-10", "dim": "range"}
    overview = (
        await client.get(
            OVERVIEW,
            headers=admin,
            params={**scope, "include_comparison": True, "include_unit_values": True},
        )
    ).json()
    assert (overview["period_start"], overview["asof"], overview["period_days"]) == (
        "2020-11-10",
        "2020-11-20",
        11,
    )
    card = overview["metrics"]["rev"]
    assert (card["dims"]["range"], card["comparisons"]["range"], card["budget_value"]) == (
        35,
        250,
        None,
    )
    assert {r["department_id"]: r["values"]["rev"] for r in overview["comparison"]["rows"]} == {
        ids["st1"]: 30,
        ids["st2"]: 5,
    }
    assert {int(unit): values["rev"] for unit, values in overview["unit_values"].items()} == {
        ids["st1"]: 30,
        ids["st2"]: 5,
    }
    captured = {}

    async def insights(*, overview, **kwargs):
        captured.update(overview)
        return {"lead": "period summary", "items": []}

    monkeypatch.setattr("octop.api.routers.amoeba.build_insights", insights)
    assert (await client.get("/api/amoeba/summary", headers=admin, params=scope)).json()[
        "lead"
    ] == "period summary"
    assert captured["metrics"]["rev"]["dims"]["range"] == 35
    detail = (await client.get(METRICS + "/rev", headers=admin, params=scope)).json()
    assert detail["metric"]["dims"]["range"] == 35
    assert detail["trend"] == [
        {"date": "2020-11-10", "value": 12},
        {"date": "2020-11-15", "value": 5},
        {"date": "2020-11-20", "value": 18},
    ]
    assert [r["value"] for r in detail["ranking"]] == [30, 5]
    peers = (
        await client.get("/api/amoeba/leaves", headers=admin, params={**scope, "metric": "rev"})
    ).json()
    assert [(r["department_id"], r["value"]) for r in peers["rows"]] == [
        (ids["st1"], 30),
        (ids["st2"], 5),
    ]
    missed = (
        await client.get(OVERVIEW, headers=admin, params={"dept": ids["am"], "asof": "2020-11-22"})
    ).json()
    assert (missed["asof"], missed["metrics"]["rev"]["dims"]["d"]) == ("2020-11-22", None)
    for invalid in [
        {"dim": "range"},
        {"dim": "range", "range_start": "2020-11-21", "asof": "2020-11-20"},
        {"dim": "m", "range_start": "2020-11-10"},
    ]:
        assert (await client.get(OVERVIEW, headers=admin, params=invalid)).status_code == 422


async def test_four_level_scope_period_and_weighted_rank_values(env, monkeypatch) -> None:
    client, server, admin = env
    ids, facts = await _seed_tree(server, monkeypatch)
    repo = server.services.repos.department_repo
    # A management container between an area and its station is not a reporting level.
    branch = repo.create("分公司", ids["root"])
    area = repo.create("片区", branch.department_id)
    container = repo.create("所属油站", area.department_id)
    assert (
        repo.move(
            ids["am"], ids["root"], container.department_id, container.department_id, "inside"
        )
        == "ok"
    )
    for dept_id, level in [
        (ids["root"], "province"),
        (branch.department_id, "branch"),
        (area.department_id, "area"),
        (ids["st1"], "station"),
        (ids["st2"], "station"),
        (ids["other"], "branch"),
        (ids["st3"], "station"),
    ]:
        assert repo.set_data_level(dept_id, level)
    facts.extend(
        [
            (ids["st1"], "2026-11-10", "gas", 20.0),
            (ids["st2"], "2026-11-11", "rev", 10000.0),
            (ids["st1"], "2026-11-11", "nonoilgp", 4000.0),
            (ids["st2"], "2026-11-11", "nonoilgp", 4000.0),
            (ids["st2"], "2026-11-11", "lng", 0.0),
        ]
    )
    hierarchy = "/api/amoeba/hierarchy"
    nodes = (await client.get(hierarchy, headers=admin)).json()
    assert {n["department_id"]: (n["level"], n["parent_id"]) for n in nodes} == {
        ids["root"]: ("province", None),
        branch.department_id: ("branch", ids["root"]),
        area.department_id: ("area", branch.department_id),
        ids["st1"]: ("station", area.department_id),
        ids["st2"]: ("station", area.department_id),
        ids["other"]: ("branch", ids["root"]),
        ids["st3"]: ("station", ids["other"]),
    }
    user = await client.post(
        "/api/users",
        headers=admin,
        json={"username": "branch-viewer", "password": TEST_PASSWORD, "role": "user"},
    )
    await client.put(
        BINDINGS,
        headers=admin,
        json={"user_id": user.json()["id"], "department_ids": [branch.department_id]},
    )
    auth = bearer(await login(client, username="branch-viewer", password=TEST_PASSWORD))
    visible = (await client.get(hierarchy, headers=auth)).json()
    assert {n["department_id"]: n["parent_id"] for n in visible} == {
        branch.department_id: None,
        area.department_id: branch.department_id,
        ids["st1"]: area.department_id,
        ids["st2"]: area.department_id,
    }
    for dim, oil in [("d", 200.0), ("m", 220.0)]:
        params = {"dept": branch.department_id, "dim": dim, "include_unit_values": 1}
        overview = (await client.get(OVERVIEW, headers=auth, params=params)).json()
        rows = overview["unit_values"]
        assert set(rows) == {str(i) for i in (area.department_id, ids["st1"], ids["st2"])}
        assert (
            rows[str(area.department_id)]["oil"] == oil == overview["metrics"]["oil"]["dims"][dim]
        )
        assert rows[str(area.department_id)]["gprate"] == 16.0
        assert rows[str(ids["st1"])]["gprate"] == 10.0
        assert rows[str(ids["st2"])]["gprate"] == 40.0
        assert rows[str(ids["st2"])]["lng"] == 0.0
        assert "lng" not in rows[str(ids["st1"])]
    assert (
        await client.get(OVERVIEW, headers=auth, params={**params, "dept": ids["st3"]})
    ).status_code == 403
    assert "unit_values" not in (await client.get(OVERVIEW, headers=auth)).json()


async def test_employee_pay_ranking_uses_visible_stations_and_reporting_month(
    env, monkeypatch
) -> None:
    client, server, admin = env
    ids, _ = await _seed_tree(server, monkeypatch)
    employee_url = "/api/amoeba/employee-ranking"
    user = await client.post(
        "/api/users",
        headers=admin,
        json={"username": "pay-viewer", "password": TEST_PASSWORD, "role": "user"},
    )
    await client.put(
        BINDINGS, headers=admin, json={"user_id": user.json()["id"], "department_ids": [ids["am"]]}
    )
    auth = bearer(await login(client, username="pay-viewer", password=TEST_PASSWORD))
    s1, s2, other = (f"S{ids[k]}" for k in ("st1", "st2", "st3"))

    async def read_pay(url, token, unit_keys, period):
        assert {s1, s2} <= set(unit_keys) and other not in unit_keys
        assert period == "2026-11"

        def record(key, name, amount, period="2026-11"):
            return {
                "period": period,
                "unit_key": key,
                "employee_id": name,
                "name": name,
                "amount": amount,
            }

        return [
            record(s1, "A", 90),
            None,
            record(s2, "A", 20),
            record(other, "outside", 9999),
            record(s2, "previous", 500, "2026-10"),
            *[record(s2, str(i), 100 - i) for i in range(6)],
        ]

    monkeypatch.setattr(source, "fetch_employee_pay", read_pay)
    response = await client.get(employee_url, headers=auth, params={"period": "2026-11"})
    assert response.status_code == 200
    assert response.json() == [
        {"name": "A", "amount": 110, "department_id": ids["st1"]},
        *[{"name": str(i), "amount": 100 - i, "department_id": ids["st2"]} for i in range(4)],
    ]
    assert (
        await client.get(
            employee_url, headers=auth, params={"dept": ids["other"], "period": "2026-11"}
        )
    ).status_code == 403


async def test_amoeba_overview_rollup_and_permission_scope(env, monkeypatch) -> None:
    client, server, auth = env
    ids, facts = await _seed_tree(server, monkeypatch)

    assert (await client.get(OVERVIEW)).status_code == 401
    overview = await client.get(OVERVIEW, headers=auth, params={"dim": "d"})
    assert overview.status_code == 200, overview.text
    body = overview.json()
    assert body["asof"] == "2026-11-11"
    metrics = body["metrics"]
    # Global admin view includes every amoeba: (100+50) + (25+25) + (777+0).
    assert metrics["oil"]["dims"]["d"] == 977.0
    assert metrics["oil"]["name_zh"] == "油品销量"
    assert body["groups"][0]["category"] == "core"

    # Drill into one amoeba: the other amoeba's station stays out.
    scoped = await client.get(OVERVIEW, headers=auth, params={"dim": "d", "dept": ids["am"]})
    assert scoped.status_code == 200, scoped.text
    assert scoped.json()["metrics"]["oil"]["dims"]["d"] == 200.0
    global_gas = await client.get(OVERVIEW, headers=auth, params={"dim": "d"})
    assert global_gas.json()["metrics"]["gas"]["dims"]["d"] == 902.0  # includes st3

    detail = await client.get(
        f"{METRICS}/oil", headers=auth, params={"dim": "d", "dept": ids["am"]}
    )
    assert detail.status_code == 200, detail.text
    assert [(r["name"], r["value"]) for r in detail.json()["ranking"]] == [
        ("雄楚大道站", 150.0),
        ("珞喻路站", 50.0),
    ]

    # Metric drawer for a hidden feeder or unknown key → 404.
    missing = await client.get(f"{METRICS}/nope", headers=auth)
    assert missing.status_code == 404

    # Admin-only endpoints reject plain users.
    user = await client.post(
        "/api/users",
        headers=auth,
        json={"username": "amember", "password": TEST_PASSWORD, "role": "user"},
    )
    assert user.status_code == 201, user.text
    member_auth = bearer(await login(client, username="amember", password=TEST_PASSWORD))
    assert (await client.get(SOURCE, headers=member_auth)).status_code == 403


async def test_board_requeries_mcp_and_ignores_persisted_demo_values(env, monkeypatch) -> None:
    client, server, auth = env
    ids, facts = await _seed_tree(server, monkeypatch)
    repo = server.services.repos.amoeba_repo
    repo.upsert_snapshots([(ids["st1"], "2026-11-30", "kwh", 999.0)])
    repo.upsert_budgets([(ids["st1"], "2026-11", "oil", 1000.0)])

    params = {"dept": ids["st1"], "dim": "m"}
    first = (await client.get(OVERVIEW, headers=auth, params=params)).json()
    assert first["asof"] == "2026-11-11"
    assert first["latest_reported_date"] == "2026-11-11"
    assert first["metrics"]["oil"]["dims"]["m"] == 150.0
    assert first["metrics"]["oil"]["budget_value"] is None
    assert first["metrics"]["kwh"]["dims"]["m"] is None

    facts[0] = (ids["st1"], "2026-11-11", "gas", 125.0)
    second = (await client.get(OVERVIEW, headers=auth, params=params)).json()
    assert second["metrics"]["oil"]["dims"]["m"] == 175.0
    assert repo.latest_snapshot_date() == "2026-11-30"


async def test_amoeba_data_scope_from_department_binding(env, monkeypatch) -> None:
    client, server, auth = env
    ids, _ = await _seed_tree(server, monkeypatch)
    repo = server.services.repos.department_repo
    for key in ("root", "st1", "other"):
        assert repo.set_jiaguan(ids[key], True)

    admin_tree = await client.get(TREE, headers=auth)
    assert admin_tree.status_code == 200, admin_tree.text
    assert admin_tree.json()["restricted"] is False
    assert {d["department_id"]: d["parent_id"] for d in admin_tree.json()["departments"]} == {
        ids["root"]: None,
        ids["st1"]: ids["root"],
        ids["other"]: ids["root"],
    }

    user = await client.post(
        "/api/users",
        headers=auth,
        json={"username": "ascoped", "password": TEST_PASSWORD, "role": "user"},
    )
    assert user.status_code == 201, user.text
    member_id = user.json()["id"]
    member_auth = bearer(await login(client, username="ascoped", password=TEST_PASSWORD))

    # New users get the amoeba permission by default; with no binding the tree is empty.
    unbound_tree = await client.get(TREE, headers=member_auth)
    assert unbound_tree.status_code == 200, unbound_tree.text
    assert unbound_tree.json() == {"departments": [], "restricted": True}
    empty = await client.get(OVERVIEW, headers=member_auth)
    assert empty.json()["metrics"] == {}
    assert empty.json().get("latest_reported_date") is None

    fetch_catalog = AsyncMock(
        return_value={
            key: source.SourceMetric(
                metric_key=key, name=key, unit="t", definition="", aggregation="sum"
            )
            for key in ("gas", "die")
        }
    )
    monkeypatch.setattr(source, "fetch_metric_catalog", fetch_catalog)
    business = {"source": "business"}
    empty_business = await client.get(OVERVIEW, headers=member_auth, params=business)
    assert empty_business.status_code == 200, empty_business.text
    assert empty_business.json()["supported_metric_keys"] == []
    assert (
        await client.get(f"{METRICS}/oil", headers=member_auth, params=business)
    ).status_code == 404
    empty_leaves = await client.get("/api/amoeba/leaves", headers=member_auth, params=business)
    assert empty_leaves.status_code == 200, empty_leaves.text
    assert empty_leaves.json() == {"rows": []}
    fetch_catalog.assert_not_awaited()

    # Bind to the first amoeba. The tree shows only marked nodes inside its subtree.
    put = await client.put(
        BINDINGS, headers=auth, json={"user_id": member_id, "department_ids": [ids["am"]]}
    )
    assert put.status_code == 200, put.text
    scoped_tree = await client.get(TREE, headers=member_auth)
    assert scoped_tree.status_code == 200, scoped_tree.text
    assert scoped_tree.json() == {
        "departments": [{"department_id": ids["st1"], "parent_id": None, "name": "雄楚大道站"}],
        "restricted": True,
    }

    scoped = await client.get(OVERVIEW, headers=member_auth)
    assert scoped.json()["metrics"]["gas"]["dims"]["d"] == 125.0  # st3 excluded

    comparison = await client.get(OVERVIEW, headers=member_auth, params={"include_comparison": 1})
    assert comparison.status_code == 200, comparison.text
    assert {r["department_id"] for r in comparison.json()["comparison"]["rows"]} == {
        ids["st1"],
        ids["st2"],
    }

    # Drilling outside the bound subtree is forbidden.
    forbidden = await client.get(OVERVIEW, headers=member_auth, params={"dept": ids["other"]})
    assert forbidden.status_code == 403

    for path in (OVERVIEW, f"{METRICS}/oil", "/api/amoeba/leaves"):
        forbidden = await client.get(
            path, headers=member_auth, params={**business, "dept": ids["other"]}
        )
        assert forbidden.status_code == 403, forbidden.text
    fetch_catalog.assert_not_awaited()
    scoped_business = await client.get(OVERVIEW, headers=member_auth, params=business)
    assert scoped_business.status_code == 200, scoped_business.text
    assert scoped_business.json()["metrics"]["oil"]["dims"]["d"] == 200

    # Unknown department in bindings is rejected.
    bad = await client.put(
        BINDINGS, headers=auth, json={"user_id": member_id, "department_ids": [2147483647]}
    )
    assert bad.status_code == 404


async def test_amoeba_unit_comparison_includes_direct_and_subtree_facts(env, monkeypatch) -> None:
    client, server, auth = env
    ids, facts = await _seed_tree(server, monkeypatch)
    repos = server.services.repos
    assert repos.department_repo.create("公司机关", ids["root"]) is not None
    facts.extend(
        [
            (ids["am"], "2026-11-11", "gas", 10.0),
            (ids["other"], "2026-11-11", "kwh", 0.0),
        ]
    )

    response = await client.get(OVERVIEW, headers=auth, params={"include_comparison": 1})
    assert response.status_code == 200, response.text
    comparison = response.json()["comparison"]
    assert comparison["metric_keys"] == ["oil", "ng", "kwh", "rev", "profit", "dis"]
    rows = {row["department_id"]: row["values"] for row in comparison["rows"]}
    assert set(rows) == {ids["am"], ids["other"]}
    assert rows[ids["am"]]["oil"] == 210.0
    assert rows[ids["am"]]["kwh"] is None
    assert rows[ids["other"]]["oil"] == 777.0
    assert rows[ids["other"]]["kwh"] == 0.0


async def test_amoeba_source_save_and_probe_require_token_for_new_url(env, monkeypatch) -> None:
    client, server, auth = env
    original_url = "https://source.example/mcp"
    next_url = "https://source.example/next"
    repos = server.services.repos
    expected_pairs = [(original_url, "original-token"), (next_url, "replacement-token")]
    probes = []

    async def probe(url: str, token: str) -> dict[str, bool]:
        probes.append((url, token))
        return {"ok": True}

    monkeypatch.setattr(source, "probe_source", probe)
    saved = await client.put(
        SOURCE, headers=auth, json={"enabled": True, "url": original_url, "token": "original-token"}
    )
    assert saved.status_code == 200
    assert saved.json() == {
        "enabled": True,
        "url": original_url,
        "token_set": True,
        "configured": True,
    }
    assert repos.secret_repo.get("amoeba_source_token") != b"original-token"
    same_url = await client.put(
        SOURCE, headers=auth, json={"enabled": True, "url": f" {original_url} "}
    )
    assert same_url.json() == saved.json()
    probe_path = f"{SOURCE}/test"
    assert (await client.post(probe_path, headers=auth, json={})).json() == {"ok": True}

    for method, path in [(client.put, SOURCE), (client.post, probe_path)]:
        blocked = await method(path, headers=auth, json={"url": next_url})
        assert blocked.status_code == 400
        assert blocked.json()["error"]["code"] == "AMOEBA_SOURCE_TOKEN_REQUIRED"
    assert probes == expected_pairs[:1]
    assert (await client.get(SOURCE, headers=auth)).json() == saved.json()

    replacement = {"enabled": True, "url": next_url, "token": "replacement-token"}
    assert (await client.post(probe_path, headers=auth, json=replacement)).json() == {"ok": True}
    assert (await client.get(SOURCE, headers=auth)).json() == saved.json()
    assert (await client.put(SOURCE, headers=auth, json=replacement)).status_code == 200
    assert (await client.post(probe_path, headers=auth, json={})).json() == {"ok": True}
    assert probes == expected_pairs + expected_pairs[1:]


async def test_amoeba_source_config_and_metric_admin(env_admin_client) -> None:
    client, auth = env_admin_client

    initial = await client.get(SOURCE, headers=auth)
    assert initial.status_code == 200
    assert initial.json()["configured"] is False

    saved = await client.put(
        SOURCE,
        headers=auth,
        json={"enabled": False, "url": "http://localhost:9999/mcp", "token": "secret"},
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["url"] == "http://localhost:9999/mcp"
    assert saved.json()["token_set"] is True
    assert saved.json()["configured"] is False  # enabled stays off

    enabled_blank = await client.put(SOURCE, headers=auth, json={"enabled": True, "url": ""})
    assert enabled_blank.status_code == 400

    listing = await client.get(METRICS, headers=auth)
    assert listing.status_code == 200, listing.text
    keys = {m["metric_key"] for m in listing.json()["metrics"]}
    assert {"oil", "gas", "dis1"} <= keys

    created = await client.post(
        METRICS,
        headers=auth,
        json={
            "metric_key": "custom_kpi",
            "name_zh": "自定义指标",
            "name_en": "Custom KPI",
            "unit": "元",
            "category": "ops",
            "formula": "rev*0.1",
        },
    )
    assert created.status_code == 201, created.text
    duplicate = await client.post(
        METRICS,
        headers=auth,
        json={
            "metric_key": "custom_kpi",
            "name_zh": "重复",
            "name_en": "Dup",
            "unit": "",
            "category": "ops",
        },
    )
    assert duplicate.status_code == 409
    assert duplicate.json()["error"]["code"] == "AMOEBA_METRIC_TAKEN"

    bad_formula = await client.post(
        METRICS,
        headers=auth,
        json={
            "metric_key": "bad_one",
            "name_zh": "坏公式",
            "name_en": "Bad",
            "unit": "",
            "category": "ops",
            "formula": "__import__('os')",
        },
    )
    assert bad_formula.status_code == 400
    assert bad_formula.json()["error"]["code"] == "AMOEBA_METRIC_BAD_FORMULA"

    patched = await client.patch(f"{METRICS}/custom_kpi", headers=auth, json={"enabled": False})
    assert patched.status_code == 200

    # Builtin metrics disable on delete; custom ones really delete.
    disable = await client.delete(f"{METRICS}/oil", headers=auth)
    assert disable.status_code == 200
    assert disable.json() == {"metric_key": "oil", "disabled": True}
    removed = await client.delete(f"{METRICS}/custom_kpi", headers=auth)
    assert removed.json() == {"metric_key": "custom_kpi", "deleted": True}


async def test_amoeba_leaves_wall_and_narrative_shape(env_admin_client) -> None:
    client, auth = env_admin_client
    depts = await client.post("/api/departments", headers=auth, json={"name": "全省"})
    root_id = depts.json()["department_id"]
    st1 = await client.post(
        "/api/departments", headers=auth, json={"name": "雄楚站", "parent_id": root_id}
    )
    st2 = await client.post(
        "/api/departments", headers=auth, json={"name": "珞喻站", "parent_id": root_id}
    )
    assert st1.status_code == 201 and st2.status_code == 201, (st1.text, st2.text)

    # The board seeds builtin metrics lazily; trigger it via the overview call.
    overview = await client.get(OVERVIEW, headers=auth)
    assert overview.status_code == 200, overview.text

    leaves = await client.get(
        "/api/amoeba/leaves", headers=auth, params={"metric": "oil", "dim": "m"}
    )
    assert leaves.status_code == 200, leaves.text
    # No synced facts in this env → the wall is a well-formed empty list.
    assert leaves.json() == {"rows": []}

    missing = await client.get(
        "/api/amoeba/leaves", headers=auth, params={"metric": "nope", "dim": "m"}
    )
    assert missing.status_code == 404

    narrative = await client.get("/api/amoeba/summary", headers=auth, params={"dim": "m"})
    assert narrative.status_code == 200, narrative.text
    body = narrative.json()
    assert set(body) == {"lead", "items"}
    assert isinstance(body["lead"], str)
    for item in body["items"]:
        assert set(item) >= {"level", "title", "evidence", "action", "source"}
        assert item["level"] in {"risk", "warn", "opp", "info"}
