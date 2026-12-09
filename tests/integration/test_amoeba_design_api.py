"""HTTP behavior of independently versioned V3 dashboard designs."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from unittest.mock import AsyncMock

import pytest

from octop.infra.agents.experts.amoeba_design import remove_retired_design_experts
from octop.infra.amoeba import source
from octop.infra.amoeba.settings_store import AmoebaSourceSettingsStore
from tests.support.app import octop_client, write_octop_config
from tests.support.auth import TEST_PASSWORD, auth_header, bootstrap_admin, create_user

ROOT = "/api/amoeba/design"
FRAME = {"title": "经营驾驶舱", "accent": "#c8102e", "density": "compact"}
FINANCE = {"template": "finance", "heading": "折扣", "metrics": [], "blocks": ["discounts"]}
CUSTOM = {"template": "custom", "heading": "", "metrics": [], "blocks": []}


@pytest.mark.parametrize(
    ("target", "chapters"),
    [
        (
            "oil",
            [
                ("overview", "经营综述"),
                ("sales", "销售分析"),
                ("budget", "预算分析"),
                ("discount", "折扣分析"),
                ("customers", "客户分析"),
                ("operations", "运营分析"),
                ("benchmark", "对标分析"),
            ],
        ),
        (
            "energy",
            [
                ("overview", "经营综述"),
                ("assets", "设备与站数"),
                ("charging-volume", "充电量分析"),
                ("service-fees", "服务费分析"),
                ("discount-profit", "折扣与毛利"),
            ],
        ),
    ],
    ids=["oil", "energy"],
)
async def test_builtin_report_seed_serves_editable_chapters_on_all_reads(env, target, chapters):
    client, server, admin = env
    version_id = f"v3-{target}"
    repo = server.services.repos.amoeba_design_repo
    seed = repo.get_version(target, version_id)
    assert seed is not None and "schemaVersion" not in seed.config
    versions = f"{ROOT}/targets/{target}/versions"

    response = await client.get(f"{versions}/{version_id}", headers=admin)
    assert response.status_code == 200, response.text
    version = response.json()
    config = version["config"]
    assert (version["id"], version["published"], version["revision"]) == (version_id, True, 0)
    assert config["schemaVersion"] == 1
    assert config["topNavChapterIds"] == [section for section, _ in chapters]
    assert [(chapter["id"], chapter["title"]) for chapter in config["chapters"]] == chapters
    for chapter, (section, title) in zip(config["chapters"], chapters, strict=True):
        assert chapter["components"] == [
            {
                "id": f"report-{section}",
                "kind": "businessReport",
                "title": title,
                "reportSection": section,
                "width": "full",
                "metrics": [],
            }
        ]

    history = (await client.get(versions, headers=admin)).json()
    assert history["active_id"] == version_id
    assert history["publication_generation"] == 0
    assert history["versions"] == [version]
    for endpoint in ("manifest", "catalog"):
        response = await client.get(f"{ROOT}/{endpoint}", headers=admin)
        assert response.status_code == 200, response.text
        tab = next(tab for tab in response.json()["tabs"] if tab["id"] == target)
        assert tab["active_version_id"] == version_id
        assert tab["config"] == config

    # Older clients can still submit a verbatim copy of the original seed.
    draft = await client.post(
        versions,
        headers=admin,
        json={"name": "Legacy client draft", "base_version_id": version_id, "config": seed.config},
    )
    assert draft.status_code == 201, draft.text
    assert draft.json()["config"] == config
    assert repo.get_version(target, version_id) == seed


async def test_report_draft_preserves_edits_on_publish_and_restores_preset_on_rollback(env):
    client, server, admin = env
    path = f"{ROOT}/targets/oil"
    seed_id = "v3-oil"
    seed = (await client.get(f"{path}/versions/{seed_id}", headers=admin)).json()["config"]
    response = await client.post(
        f"{path}/versions",
        headers=admin,
        json={"name": "Oil review", "base_version_id": seed_id, "config": seed},
    )
    assert response.status_code == 201, response.text
    draft = response.json()
    assert draft["config"] == seed
    response = await client.post(
        f"{path}/versions/{draft['id']}/edits",
        headers=admin,
        json={
            "expected_revision": 0,
            "operation_id": "edit-oil-report",
            "operations": [
                {"op": "set_top_nav", "chapterIds": ["budget", "overview"]},
                {
                    "op": "update_component",
                    "id": "report-sales",
                    "changes": {"reportSection": "operations", "title": "Sales operations"},
                },
            ],
        },
    )
    assert response.status_code == 200, response.text
    edited = response.json()["config"]
    assert edited["topNavChapterIds"] == ["budget", "overview"]
    component = edited["chapters"][1]["components"][0]
    assert component["reportSection"] == "operations"
    assert component["title"] == "Sales operations"
    response = await client.put(
        f"{path}/publish",
        headers=admin,
        json={
            "version_id": draft["id"],
            "expected_active_id": seed_id,
            "expected_config": edited,
            "expected_revision": 1,
            "expected_generation": 0,
            "operation_id": "publish-oil-report",
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["config"] == edited
    repo = server.services.repos.amoeba_design_repo
    published = repo.get_version("oil", draft["id"])
    assert published is not None and published.published
    assert published.config == edited
    manifest = await client.get(f"{ROOT}/manifest", headers=admin)
    assert manifest.status_code == 200, manifest.text
    oil = next(tab for tab in manifest.json()["tabs"] if tab["id"] == "oil")
    assert oil["active_version_id"] == draft["id"]
    assert oil["config"] == edited

    rollback = {
        "version_id": seed_id,
        "expected_active_id": draft["id"],
        "expected_config": seed,
        "expected_revision": 0,
        "expected_generation": 1,
        "operation_id": "restore-oil-preset",
        "rollback": True,
    }
    stale = await client.put(
        f"{path}/publish", headers=admin, json={**rollback, "expected_config": edited}
    )
    assert stale.status_code == 409, stale.text
    for _ in range(2):
        restored = await client.put(f"{path}/publish", headers=admin, json=rollback)
        assert restored.status_code == 200, restored.text
        assert restored.json()["config"] == seed

    history = (await client.get(f"{path}/versions", headers=admin)).json()
    assert history["active_id"] == seed_id
    assert history["publication_generation"] == 2
    assert {version["id"]: version["config"] for version in history["versions"]} == {
        seed_id: seed,
        draft["id"]: edited,
    }


async def test_existing_user_report_version_keeps_its_legacy_configuration(env):
    client, server, admin = env
    repo = server.services.repos.amoeba_design_repo
    seed = repo.get_version("oil", "v3-oil")
    assert seed is not None
    # Simulate a previous installation with a user publication copied from the old seed.
    user_id = server.user_manager.get("admin").id
    saved = repo.save_draft(
        "oil",
        base_version_id=seed.id,
        name="User saved report",
        config=seed.config,
        created_by=user_id,
        actor="admin",
    )
    repo.publish("oil", saved.id, actor="admin", expected_version_id=seed.id)
    path = f"{ROOT}/targets/oil/versions"
    history = (await client.get(path, headers=admin)).json()
    assert history["active_id"] == saved.id
    active, original = history["versions"]
    assert active["config"] == {**seed.config, "chartStyle": "bars", "sections": []}
    assert original["config"]["topNavChapterIds"][0] == "overview"


async def test_new_report_draft_preserves_custom_config_based_on_builtin(env):
    client, server, admin = env
    repo = server.services.repos.amoeba_design_repo
    seed = repo.get_version("oil", "v3-oil")
    assert seed is not None
    custom = {**seed.config, "heading": "Regional sales"}
    response = await client.post(
        f"{ROOT}/targets/oil/versions",
        headers=admin,
        json={"name": "Regional review", "base_version_id": seed.id, "config": custom},
    )
    assert response.status_code == 201, response.text
    assert response.json()["config"] == {**custom, "chartStyle": "bars", "sections": []}


async def test_department_binding_rolls_up_authorized_stations_and_filters_locally(
    env, monkeypatch
):
    client, server, admin = env
    services = server.services
    AmoebaSourceSettingsStore.from_services(services).save(
        enabled=True, url="http://example.test/mcp", token="test-token"
    )
    repo = services.repos.department_repo
    province = repo.create("Province", None).department_id
    branch = repo.create("Branch East", province).department_id
    outside = repo.create("Branch West", province).department_id
    s1 = repo.create("Station A", branch).department_id
    s2 = repo.create("Station B", branch).department_id
    s3 = repo.create("Station C", outside).department_id
    units = {"a": s1, "b": s2, "c": s3}
    monkeypatch.setattr(
        repo, "amoeba_unit_keys", lambda scope: {k: v for k, v in units.items() if v in scope}
    )
    catalog = {
        key: {
            "metric_key": key,
            "name": key,
            "unit": "yuan",
            "aggregation": method,
            "definition": key,
        }
        for key, method in [("discount", "sum"), ("stock", "last")]
    }
    monkeypatch.setattr(source, "fetch_metric_catalog", AsyncMock(return_value=catalog))
    upstream = AsyncMock(
        return_value={
            "rows": [
                {"unit_key": station, "metric_key": metric, "date": date, "value": value}
                for station, metric, date, value in [
                    ("a", "discount", "2026-01-01", 11),
                    ("b", "discount", "2026-01-02", 7),
                    ("c", "discount", "2026-01-01", 80),
                    ("a", "stock", "2026-01-01", 3),
                    ("a", "stock", "2026-01-02", 4),
                    ("b", "stock", "2026-01-01", 5),
                ]
            ]
        }
    )
    monkeypatch.setattr(source, "fetch_board_data", upstream)
    viewer = await create_user(client, admin, username="departmentbinding", permissions=["amoeba"])
    account = server.user_manager.get("departmentbinding")
    services.repos.amoeba_repo.set_user_departments(account.id, [branch])
    config = {
        "template": "finance",
        "heading": "",
        "metrics": [],
        "blocks": [],
        "schemaVersion": 1,
        "chapters": [
            {
                "id": "main",
                "title": "",
                "components": [
                    {
                        "id": "row",
                        "kind": "comparison",
                        "title": "Groups",
                        "metrics": ["discount", "stock"],
                        "binding": {"id": "groups", "dimension": "department"},
                        "emit": {"department": "selected"},
                    },
                    {
                        "id": "daily",
                        "kind": "trend",
                        "title": "Selected",
                        "metrics": ["discount"],
                        "binding": {
                            "id": "daily-values",
                            "dimension": "date",
                            "filters": {"department": "selected"},
                        },
                    },
                ],
            }
        ],
    }
    versions = f"{ROOT}/targets/finance/versions"
    created = await client.post(
        versions,
        headers=admin,
        json={
            "name": "Branches",
            "base_version_id": "v3-finance",
            "config": config,
        },
    )
    assert created.status_code == 201, created.text
    version = created.json()["id"]
    published = await client.put(
        f"{ROOT}/targets/finance/publish",
        headers=admin,
        json={
            "version_id": version,
            "expected_active_id": "v3-finance",
            "expected_revision": 0,
            "expected_generation": 0,
            "operation_id": "publish-branches",
        },
    )
    assert published.status_code == 200, published.text
    query = {
        "mode": "published",
        "revision": 0,
        "department_id": None,
        "date_from": "2026-01-01",
        "date_to": "2026-01-02",
    }
    bound = f"{versions}/{version}/bindings"
    response = await client.post(f"{bound}/groups/query", headers=viewer, json=query)
    assert response.status_code == 200, response.text
    assert response.json()["rows"] == [
        {
            "department_id": branch,
            "date": None,
            "name": "Branch East",
            "values": {"discount": 18, "stock": 9},
        }
    ]
    assert upstream.await_args.kwargs["unit_keys"] == ["a", "b"]
    full = await client.post(
        f"{bound}/groups/query", headers=admin, json={**query, "department_id": province}
    )
    assert [row["department_id"] for row in full.json()["rows"]] == [branch, outside]
    local = await client.post(
        f"{bound}/daily-values/query",
        headers=viewer,
        json={**query, "filters": {"department": branch}},
    )
    assert [row["values"]["discount"] for row in local.json()["rows"]] == [11, 7]
    denied = await client.post(
        f"{bound}/daily-values/query",
        headers=viewer,
        json={**query, "filters": {"department": outside}},
    )
    assert denied.status_code == 403
    missing = await client.post(
        f"{bound}/groups/query", headers=viewer, json={**query, "department_id": branch}
    )
    assert missing.json()["reason"] == "no_visible_child_organizations"


async def test_versioned_binding_uses_current_scope_and_projects_mcp_actuals(env, monkeypatch):
    client, server, admin = env
    store = AmoebaSourceSettingsStore.from_services(server.services)
    store.save(enabled=True, url="http://example.test/mcp", token="test-token")
    catalog = {
        "gross": {
            "metric_key": "gross",
            "name": "Gross",
            "unit": "yuan",
            "aggregation": "sum",
            "definition": "Gross",
        }
    }
    monkeypatch.setattr(source, "fetch_metric_catalog", AsyncMock(return_value=catalog))
    repo = server.services.repos.department_repo
    dept = repo.create("Allowed station", None)
    outside = repo.create("Excluded station", None)
    assert dept is not None and outside is not None
    units = {"inside": dept.department_id, "outside": outside.department_id}
    monkeypatch.setattr(
        repo, "amoeba_unit_keys", lambda scope: {k: v for k, v in units.items() if v in scope}
    )
    upstream = AsyncMock(
        return_value={
            "rows": [
                {"unit_key": "inside", "metric_key": "gross", "date": "2026-01-01", "value": 0},
                {"unit_key": "outside", "metric_key": "gross", "date": "2026-01-01", "value": 110},
                {"unit_key": "inside", "metric_key": "gross", "date": "2026-01-04", "value": 300},
            ]
        }
    )
    monkeypatch.setattr(source, "fetch_board_data", upstream)
    viewer = await create_user(client, admin, username="bindingviewer", permissions=["amoeba"])
    account = server.user_manager.get("bindingviewer")
    server.services.repos.amoeba_repo.set_user_departments(account.id, [dept.department_id])

    version_path = f"{ROOT}/targets/finance/versions"
    created = await client.post(
        version_path,
        headers=admin,
        json={
            "name": "Calendar",
            "base_version_id": "v3-finance",
            "config": {"template": "finance", "heading": "", "metrics": [], "blocks": []},
        },
    )
    assert created.status_code == 201, created.text
    draft = created.json()
    assert "schemaVersion" not in draft["config"]
    assert "chapters" not in draft["config"]
    legacy_history = await client.get(version_path, headers=admin)
    assert "chapters" not in legacy_history.json()["versions"][0]["config"]
    legacy_manifest = await client.get(f"{ROOT}/manifest", headers=admin)
    finance = next(tab for tab in legacy_manifest.json()["tabs"] if tab["id"] == "finance")
    assert "schemaVersion" not in finance["config"]
    path = f"{version_path}/{draft['id']}"
    assert (await client.get(path, headers=admin, params={"after_revision": 0})).status_code == 204
    edits = {
        "expected_revision": 0,
        "operation_id": "calendar",
        "operations": [
            {
                "op": "add_component",
                "chapterId": "main",
                "component": {
                    "id": "calendar",
                    "title": "Actuals",
                    "kind": "calendar",
                    "metrics": ["gross"],
                    "binding": {"id": "days", "dimension": "date"},
                },
            }
        ],
    }
    updated = await client.post(f"{path}/edits", headers=admin, json=edits)
    assert updated.status_code == 200, updated.text
    assert updated.json()["revision"] == 1
    assert (await client.get(path, headers=admin, params={"after_revision": 0})).json()[
        "revision"
    ] == 1
    assert (await client.post(f"{path}/edits", headers=admin, json=edits)).json()["revision"] == 1
    query = {"mode": "draft", "revision": 1, "date_from": "2026-01-01", "date_to": "2026-01-02"}
    binding = f"{path}/bindings/days/query"
    assert (await client.post(binding, headers=viewer, json=query)).status_code == 403
    assert (
        await client.post(binding, headers=admin, json={**query, "revision": 0})
    ).status_code == 409
    published = await client.put(
        f"{ROOT}/targets/finance/publish",
        headers=admin,
        json={
            "version_id": draft["id"],
            "expected_active_id": "v3-finance",
            "expected_revision": 1,
            "expected_generation": 0,
            "operation_id": "publish-calendar",
        },
    )
    assert published.status_code == 200, published.text
    result = await client.post(binding, headers=viewer, json={**query, "mode": "published"})
    assert result.status_code == 200, result.text
    assert result.json()["status"] == "partial"
    assert result.json()["rows"] == [
        {"date": "2026-01-01", "department_id": None, "name": None, "values": {"gross": 0}}
    ]
    assert upstream.await_args.kwargs["unit_keys"] == ["inside"]
    assert (
        await client.post(
            binding,
            headers=viewer,
            json={
                **query,
                "mode": "published",
                "department_id": outside.department_id,
            },
        )
    ).status_code == 403
    assert (
        await client.post(
            binding,
            headers=viewer,
            json={
                **query,
                "mode": "published",
                "filters": {"site": dept.department_id},
            },
        )
    ).status_code == 400
    catalog["gross"]["aggregation"] = "weighted_average"
    blocked = await client.post(binding, headers=viewer, json={**query, "mode": "published"})
    assert blocked.json()["reason"] == "metric_aggregation_unsupported"
    capabilities = await client.get(f"{ROOT}/binding-capabilities", headers=viewer)
    assert capabilities.status_code == 200
    assert capabilities.json()["dimensions"] == ["date", "site", "department"]
    assert capabilities.json()["unavailable_dimensions"]["channel"] == (
        "source_has_no_channel_dimension"
    )
    manifest = await client.get(f"{ROOT}/manifest", headers=viewer)
    scope_before = manifest.json()["authorization_scope"]
    catalog["gross"]["aggregation"] = "sum"

    async def revoke_during_query(*_args, **_kwargs):
        server.services.repos.amoeba_repo.set_user_departments(account.id, [])
        return upstream.return_value

    upstream.side_effect = revoke_during_query
    revoked = await client.post(binding, headers=viewer, json={**query, "mode": "published"})
    assert revoked.status_code == 403
    assert revoked.json()["error"]["details"]["reason"] == "department_scope_changed"
    manifest = await client.get(f"{ROOT}/manifest", headers=viewer)
    assert manifest.json()["authorization_scope"] != scope_before
    restored = await client.put(
        f"{ROOT}/targets/finance/publish",
        headers=admin,
        json={
            "version_id": "v3-finance",
            "expected_active_id": draft["id"],
            "expected_generation": 1,
            "operation_id": "restore-calendar",
            "rollback": True,
        },
    )
    assert restored.status_code == 200, restored.text
    assert (
        await client.post(
            binding,
            headers=viewer,
            json={
                **query,
                "mode": "history",
            },
        )
    ).status_code == 403
    upstream.side_effect = None
    history = await client.post(binding, headers=admin, json={**query, "mode": "history"})
    assert history.status_code == 200, history.text
    assert history.json()["rows"][0]["values"] == {"gross": 110}


@pytest.mark.parametrize("already_archived", [False, True])
async def test_upgrade_removes_retired_experts_and_preserves_current_designs(
    env_with_provider, already_archived
) -> None:
    client, server, admin = env_with_provider
    repo = server.services.repos.agent_repo
    uid = server.user_manager.get("admin").id
    threads = server.app_runtime.gateway.thread_registry
    retired = {
        f"amdesign-{uid}-oil": ("页签设计专家", "amoeba-tab-designer"),
        f"amdesign-{uid}-finance": ("页签设计专家 (2)", "amoeba-tab-designer"),
        f"amoeba-board-maintainer-{uid}": ("旧看板维护", "amoeba-board-maintainer"),
    }
    retired_threads = {}
    for agent_id, (name, template) in retired.items():
        repo.create(
            agent_id=agent_id,
            user_id=uid,
            name=name,
            template_name=template,
        )
        (server.services.paths.ensure_agent_workspace(agent_id) / "retired.txt").write_text(
            "retired", encoding="utf-8"
        )
        retired_threads[agent_id] = threads.create_thread(
            agent_id=agent_id,
            user_id=uid,
            channel_type="dashboard",
            session_key=threads.dashboard_key(agent_id=agent_id, user_id=uid),
        )
    if already_archived:
        for agent_id in retired:
            repo.update_config(agent_id, name=agent_id)
            repo.set_enabled(agent_id, False)
            repo.set_state(agent_id, "archived", error=None)
    frame = await client.post(f"{ROOT}/targets/frame/expert", headers=admin)
    assert frame.status_code == 200
    if already_archived:
        tabs = await client.post(f"{ROOT}/targets/finance/expert", headers=admin)
        assert tabs.status_code == 200, tabs.text
        tab_agent = server.app_runtime.agent_registry.get_agent(tabs.json()["agent_id"])
        await tab_agent.workspace.aupload_bytes("retained.txt", b"keep")
    draft = await client.post(
        f"{ROOT}/targets/finance/versions",
        headers=admin,
        json={"name": "Saved finance draft", "base_version_id": "v3-finance", "config": FINANCE},
    )
    assert draft.status_code == 201, draft.text
    unrelated = "user-maintainer-copy"
    repo.create(
        agent_id=unrelated,
        user_id=uid,
        name="User maintainer copy",
        template_name="amoeba-board-maintainer",
    )
    custom = server.services.paths.root / "user-managed"
    custom.mkdir()
    marker = custom / "retained.txt"
    marker.write_text("keep", encoding="utf-8")
    repo.update_config(
        f"amdesign-{uid}-oil", config_json=json.dumps({"workspace_dir": str(custom)})
    )
    for _ in range(2):
        await remove_retired_design_experts(
            server.services, server.app_runtime.agent_registry, server.expert_catalog
        )
    listed = (await client.get("/api/agents", headers=admin)).json()
    designers = {
        item["agent_id"]: item["name"]
        for item in listed
        if item["agent_id"].startswith("amdesign-")
    }
    assert set(designers) == {f"amdesign-{uid}-tabs", frame.json()["agent_id"]}
    assert designers[f"amdesign-{uid}-tabs"] == "页签设计专家"
    for agent_id in retired:
        assert repo.get(agent_id) is None
        assert threads.get_thread(retired_threads[agent_id]) is None
        assert not server.services.paths.agent_workspace(agent_id).exists()
    if already_archived:
        assert await tab_agent.workspace.aread_text("retained.txt") == "keep"
    assert repo.get(unrelated) is not None
    assert marker.read_text(encoding="utf-8") == "keep"
    restored = await client.get(
        f"{ROOT}/targets/finance/versions/{draft.json()['id']}",
        headers=admin,
    )
    assert restored.json() == draft.json()
    for tab in ("oil", "finance"):
        opened = await client.post(f"{ROOT}/targets/{tab}/expert", headers=admin)
        assert opened.json()["agent_id"] == f"amdesign-{uid}-tabs"


async def test_object_publication_and_rollback_preserve_management(env) -> None:
    client, server, admin = env
    initial = (await client.get(f"{ROOT}/manifest", headers=admin)).json()
    assert [tab["id"] for tab in initial["tabs"]] == [
        "core",
        "oil",
        "nonoil",
        "energy",
        "finance",
        "pay",
    ]
    old_frame = initial["frame_version_id"]
    old_finance = next(
        tab["active_version_id"] for tab in initial["tabs"] if tab["id"] == "finance"
    )

    async def save(target, base, config):
        response = await client.post(
            f"{ROOT}/targets/{target}/versions",
            headers=admin,
            json={"name": "Design", "base_version_id": base, "config": config},
        )
        assert response.status_code == 201, response.text
        version = response.json()
        assert version["target"] == target
        assert version["base_version_id"] == base
        assert version["published"] is False
        return version["id"]

    async def publish(target, version, expected, rollback=False, generation=0):
        return await client.put(
            f"{ROOT}/targets/{target}/publish",
            headers=admin,
            json={
                "version_id": version,
                "expected_active_id": expected,
                "rollback": rollback,
                "expected_generation": generation,
                "expected_revision": 0,
            },
        )

    draft_frame = await save("frame", old_frame, FRAME)
    invalid_frame = await client.post(
        f"{ROOT}/targets/frame/versions",
        headers=admin,
        json={
            "name": "Unsafe accent",
            "base_version_id": old_frame,
            "config": {**FRAME, "accent": "url(https://example.invalid)"},
        },
    )
    assert invalid_frame.status_code == 400
    assert invalid_frame.json()["error"]["details"]["fields"] == ["accent"]
    stale_frame = await save("frame", old_frame, {**FRAME, "title": "另一个标题"})
    assert (await publish("frame", stale_frame, old_frame, rollback=True)).status_code == 409
    draft_finance = await save("finance", old_finance, FINANCE)
    assert (await publish("frame", draft_finance, old_frame)).status_code == 404
    published = await publish("frame", draft_frame, old_frame)
    assert published.json()["published"] is True
    assert (await publish("frame", stale_frame, old_frame)).status_code == 409
    assert (await publish("frame", stale_frame, draft_frame)).status_code == 409
    assert (
        await client.patch(
            f"{ROOT}/tabs/energy", headers=admin, json={"enabled": False, "name": "停用业务"}
        )
    ).status_code == 204
    reordered = ["core", "finance", "oil", "nonoil", "energy", "pay"]
    assert (
        await client.put(f"{ROOT}/order", headers=admin, json={"ids": reordered})
    ).status_code == 204
    assert (await publish("finance", draft_finance, old_finance)).status_code == 200
    assert (
        await publish("frame", old_frame, draft_frame, rollback=True, generation=1)
    ).status_code == 200

    manifest = (await client.get(f"{ROOT}/manifest", headers=admin)).json()
    assert manifest["frame_version_id"] == old_frame
    assert manifest["frame"] == initial["frame"]
    assert [tab["id"] for tab in manifest["tabs"]] == reordered
    assert manifest["tabs"][1]["active_version_id"] == draft_finance
    assert manifest["tabs"][1]["config"]["blocks"] == ["discounts"]
    assert manifest["tabs"][4]["enabled"] is False
    assert manifest["tabs"][4]["name"] == "停用业务"
    events = server.services.repos.audit_repo.query(action="amoeba.design.rollback")
    assert [(row.actor, row.target) for row in events] == [("admin", "frame")]


async def test_bound_sections_round_trip_and_reject_unknown_metrics(env, monkeypatch) -> None:
    client, server, admin = env
    store = AmoebaSourceSettingsStore.from_services(server.services)
    store.save(enabled=True, url="http://example.test/mcp", token="test-token")
    catalog = AsyncMock(return_value={"mcp_only": {}, "gas": {}})
    monkeypatch.setattr(source, "fetch_metric_catalog", catalog)
    path = f"{ROOT}/targets/oil/versions"
    config = {"template": "oil", "heading": "销售", "metrics": [], "blocks": []}
    draft = (
        await client.post(
            path,
            headers=admin,
            json={"name": "销量页", "base_version_id": "v3-oil", "config": config},
        )
    ).json()
    section = {"title": "销量走势", "kind": "trend", "metrics": ["mcp_only"]}
    update = {"base_version_id": "v3-oil", "expected_config": draft["config"]}
    for bindings in (["cng"], ["mcp_only", "gas"]):
        invalid = await client.patch(
            f"{path}/{draft['id']}",
            headers=admin,
            json={**update, "config": {**config, "sections": [{**section, "metrics": bindings}]}},
        )
        assert invalid.status_code == 400
    updated = await client.patch(
        f"{path}/{draft['id']}",
        headers=admin,
        json={**update, "config": {**config, "sections": [section]}},
    )
    assert updated.status_code == 200, updated.text
    revised = updated.json()["config"]
    assert revised["sections"] == [{**section, "width": "full"}]
    catalog.return_value = {"gas": {}}
    failed = await client.put(
        f"{ROOT}/targets/oil/publish",
        headers=admin,
        json={
            "version_id": draft["id"],
            "expected_active_id": "v3-oil",
            "expected_revision": updated.json()["revision"],
            "expected_generation": 0,
        },
    )
    assert failed.status_code == 400
    assert failed.json()["error"]["details"]["metrics"] == ["mcp_only"]
    catalog.return_value = {"mcp_only": {}, "gas": {}}
    assert (
        await client.put(
            f"{ROOT}/targets/oil/publish",
            headers=admin,
            json={
                "version_id": draft["id"],
                "expected_active_id": "v3-oil",
                "expected_config": revised,
                "expected_revision": updated.json()["revision"],
                "expected_generation": 0,
            },
        )
    ).status_code == 200
    manifest = (await client.get(f"{ROOT}/manifest", headers=admin)).json()
    assert next(tab for tab in manifest["tabs"] if tab["id"] == "oil")["config"] == revised


async def test_draft_update_checks_target_permission_config_base_and_publication(env) -> None:
    client, server, admin = env
    viewer = await create_user(client, admin, username="readonlydraft", permissions=["amoeba"])
    path = f"{ROOT}/targets/finance/versions"
    body = {"name": "Finance draft", "base_version_id": "v3-finance", "config": FINANCE}
    draft = (await client.post(path, headers=admin, json=body)).json()
    stale = (await client.post(path, headers=admin, json=body)).json()
    update_path = f"{path}/{draft['id']}"
    request = {
        "expected_config": draft["config"],
        "base_version_id": draft["base_version_id"],
        "config": {**FINANCE, "heading": "New layout"},
    }
    assert (await client.patch(update_path, headers=viewer, json=request)).status_code == 403
    wrong_target = f"{ROOT}/targets/oil/versions/{draft['id']}"
    assert (await client.patch(wrong_target, headers=admin, json=request)).status_code == 404
    wrong_base = {**request, "base_version_id": "v3-oil"}
    assert (await client.patch(update_path, headers=admin, json=wrong_base)).status_code == 409
    updated = await client.patch(update_path, headers=admin, json=request)
    assert updated.status_code == 200, updated.text
    revised = updated.json()
    assert revised == {
        **draft,
        "revision": draft["revision"] + 1,
        "config": {**draft["config"], "heading": "New layout"},
    }
    assert (await client.patch(update_path, headers=admin, json=request)).status_code == 409
    publish_path = f"{ROOT}/targets/finance/publish"
    publication = {
        "version_id": draft["id"],
        "expected_active_id": "v3-finance",
        "expected_config": draft["config"],
        "expected_generation": 0,
        "expected_revision": revised["revision"],
    }
    rejected = await client.put(publish_path, headers=admin, json=publication)
    assert rejected.status_code == 409, rejected.text
    history = (await client.get(path, headers=admin)).json()
    assert history["active_id"] == "v3-finance"
    latest = (await client.get(update_path, headers=admin)).json()
    assert latest == revised
    publish = await client.put(
        publish_path, headers=admin, json={**publication, "expected_config": latest["config"]}
    )
    assert publish.status_code == 200, publish.text
    assert publish.json() == {**revised, "published": True}
    current = {**request, "expected_config": revised["config"], "base_version_id": draft["id"]}
    assert (await client.patch(update_path, headers=admin, json=current)).status_code == 409
    stale_path = f"{path}/{stale['id']}"
    assert (await client.patch(stale_path, headers=admin, json=request)).status_code == 409
    events = server.services.repos.audit_repo.query(action="amoeba.design.update_draft")
    assert [(event.actor, event.target) for event in events] == [("admin", "finance")]


async def test_editors_and_admins_can_only_access_their_own_unpublished_drafts(env) -> None:
    client, server, admin = env
    author = await create_user(client, admin, username="draftauthor", permissions=["amoeba"])
    peer = await create_user(client, admin, username="draftpeer", permissions=["amoeba"])
    accounts = [server.user_manager.get(name).id for name in ("draftauthor", "draftpeer")]
    grant = await client.put(
        f"{ROOT}/tabs/finance/grants", headers=admin, json={"role_ids": [], "user_ids": accounts}
    )
    assert grant.status_code == 204, grant.text
    path = f"{ROOT}/targets/finance/versions"
    publish_path = f"{ROOT}/targets/finance/publish"
    base = "v3-finance"
    submission = {"name": "Private", "config": FINANCE, "base_version_id": base}
    created = await client.post(path, headers=author, json=submission)
    assert created.status_code == 201, created.text
    draft = created.json()
    created = await client.post(path, headers=peer, json=submission)
    assert created.status_code == 201, created.text
    peer_draft = created.json()
    with server.services.repos.db.transaction() as conn:
        conn.execute(
            "INSERT INTO amoeba_design_versions "
            "(version_id, object_id, name, config, created_at) "
            "VALUES ('ownerless', 'finance', 'Orphan', '{}', 0)"
        )

    draft_path = f"{path}/{draft['id']}"
    update = {
        "expected_config": draft["config"],
        "base_version_id": base,
        "config": {**FINANCE, "heading": "Author revision"},
    }
    publish = {
        "version_id": draft["id"],
        "expected_active_id": base,
        "expected_config": draft["config"],
    }
    for headers, visible in (
        (author, {base, draft["id"]}),
        (peer, {base, peer_draft["id"]}),
        (admin, {base}),
    ):
        history = await client.get(path, headers=headers)
        assert history.status_code == 200, history.text
        assert {version["id"] for version in history.json()["versions"]} == visible
        assert (await client.get(f"{path}/ownerless", headers=headers)).status_code == 404
        assert (await client.get(draft_path, headers=headers)).status_code == (
            200 if headers == author else 404
        )
    for headers in (peer, admin):
        assert (await client.patch(draft_path, headers=headers, json=update)).status_code == 404
        assert (await client.put(publish_path, headers=headers, json=publish)).status_code == 404

    edited = await client.patch(draft_path, headers=author, json=update)
    assert edited.status_code == 200, edited.text
    assert (await client.put(publish_path, headers=author, json=publish)).status_code == 409
    published = await client.put(
        publish_path,
        headers=author,
        json={
            **publish,
            "expected_config": edited.json()["config"],
            "expected_generation": 0,
            "expected_revision": edited.json()["revision"],
        },
    )
    assert published.status_code == 200, published.text
    restored = await client.put(
        publish_path,
        headers=peer,
        json={
            "version_id": base,
            "expected_active_id": draft["id"],
            "rollback": True,
            "expected_generation": 1,
        },
    )
    assert restored.status_code == 200, restored.text
    history = (await client.get(path, headers=peer)).json()
    assert {version["id"] for version in history["versions"] if version["published"]} == {
        base,
        draft["id"],
    }
    assert (await client.get(draft_path, headers=peer)).json() == published.json()


async def test_delete_empty_tab_requires_management_and_removes_grants(env) -> None:
    client, server, admin = env
    manager = await create_user(
        client, admin, username="tabmanager", permissions=["amoeba", "amoeba_tab_manage"]
    )
    viewer = await create_user(client, admin, username="tabviewer", permissions=["amoeba"])
    created = await client.post(f"{ROOT}/tabs", headers=manager, json={"name": "Empty tab"})
    assert created.status_code == 201, created.text
    target = created.json()["id"]
    path = f"{ROOT}/tabs/{target}"
    granted = await client.put(
        f"{path}/grants",
        headers=manager,
        json={"role_ids": [], "user_ids": [server.user_manager.get("tabviewer").id]},
    )
    assert granted.status_code == 204, granted.text
    catalog = (await client.get(f"{ROOT}/catalog", headers=manager)).json()
    tabs = {tab["id"]: tab for tab in catalog["tabs"]}
    assert tabs[target]["can_delete"] is True
    assert tabs[target]["active_version_id"] is None
    assert tabs["finance"]["can_delete"] is False
    assert (await client.delete(path, headers=viewer)).status_code == 403
    assert (await client.delete(f"{ROOT}/tabs/frame", headers=manager)).status_code == 404
    deleted = await client.delete(path, headers=manager)
    assert deleted.status_code == 204 and deleted.content == b""
    assert (await client.delete(path, headers=manager)).status_code == 404
    catalog = (await client.get(f"{ROOT}/catalog", headers=manager)).json()
    assert target not in {tab["id"] for tab in catalog["tabs"]}


async def test_delete_tab_preserves_other_users_drafts_and_disabled_publications(env) -> None:
    client, _, admin = env
    manager = await create_user(
        client, admin, username="tabmanager", permissions=["amoeba", "amoeba_tab_manage"]
    )
    created = await client.post(f"{ROOT}/tabs", headers=manager, json={"name": "Used tab"})
    assert created.status_code == 201, created.text
    target = created.json()["id"]
    path = f"{ROOT}/tabs/{target}"
    versions = f"{ROOT}/targets/{target}/versions"
    draft = await client.post(
        versions,
        headers=admin,
        json={"name": "Draft", "base_version_id": None, "config": CUSTOM},
    )
    assert draft.status_code == 201, draft.text
    draft_id = draft.json()["id"]

    async def assert_cannot_delete() -> None:
        catalog = (await client.get(f"{ROOT}/catalog", headers=manager)).json()
        tab = next(tab for tab in catalog["tabs"] if tab["id"] == target)
        assert tab["can_delete"] is False
        assert tab["enabled"] is False
        response = await client.delete(path, headers=manager)
        assert response.status_code == 409, response.text
        assert response.json()["error"]["code"] == "AMOEBA_DESIGN_TAB_IN_USE"

    await assert_cannot_delete()
    assert (await client.get(f"{versions}/{draft_id}", headers=admin)).json() == draft.json()
    published = await client.put(
        f"{ROOT}/targets/{target}/publish",
        headers=admin,
        json={"version_id": draft_id, "expected_active_id": None},
    )
    assert published.status_code == 200, published.text
    await assert_cannot_delete()
    assert (await client.get(versions, headers=admin)).json()["active_id"] == draft_id


async def test_delete_empty_tab_and_create_draft_are_atomic(env) -> None:
    client, _, admin = env
    created = await client.post(f"{ROOT}/tabs", headers=admin, json={"name": "Concurrent tab"})
    assert created.status_code == 201, created.text
    target = created.json()["id"]
    versions = f"{ROOT}/targets/{target}/versions"
    deleted, draft = await asyncio.gather(
        client.delete(f"{ROOT}/tabs/{target}", headers=admin),
        client.post(
            versions,
            headers=admin,
            json={"name": "Draft", "base_version_id": None, "config": CUSTOM},
        ),
    )
    assert (deleted.status_code, draft.status_code) in {(204, 404), (409, 201)}, (
        deleted.text,
        draft.text,
    )
    history = await client.get(versions, headers=admin)
    if draft.status_code == 201:
        assert history.json()["versions"] == [draft.json()]
    else:
        assert history.status_code == 404


async def test_design_capabilities_recheck_role_and_account_grants(env) -> None:
    client, server, admin = env
    manager = await create_user(
        client, admin, username="tabmanager", permissions=["amoeba", "amoeba_tab_manage"]
    )
    frame = await create_user(
        client, admin, username="framedesigner", permissions=["amoeba", "amoeba_frame_design"]
    )
    editor = await create_user(client, admin, username="tabdesigner", permissions=["amoeba"])
    legacy = await create_user(client, admin, username="legacyeditor", permissions=["amoeba_edit"])
    no_view = await create_user(client, admin, username="noview", permissions=[])
    editor_id = server.user_manager.get("tabdesigner").id
    assert (await client.get(f"{ROOT}/manifest")).status_code == 401
    assert (await client.get(f"{ROOT}/catalog", headers=frame)).status_code == 403
    assert (await client.get(f"{ROOT}/targets/frame/versions", headers=manager)).status_code == 403
    assert (await client.get(f"{ROOT}/targets/frame/versions", headers=frame)).status_code == 200
    assert (await client.get(f"{ROOT}/targets/frame/versions", headers=legacy)).status_code == 403

    created = await client.post(
        f"{ROOT}/tabs", headers=manager, json={"name": " 新业务 ", "icon": "📦"}
    )
    assert created.status_code == 201, created.text
    target = created.json()["id"]
    drafts = f"{ROOT}/targets/{target}/versions"
    grants_path = f"{ROOT}/tabs/{target}/grants"
    manifest = (await client.get(f"{ROOT}/manifest", headers=editor)).json()
    assert target not in [tab["id"] for tab in manifest["tabs"]]
    assert (await client.get(drafts, headers=editor)).status_code == 403
    assert (await client.get(drafts, headers=manager)).status_code == 403
    assert (
        await client.put(
            grants_path,
            headers=manager,
            json={"role_ids": ["user"], "user_ids": [editor_id]},
        )
    ).status_code == 204
    catalog = (await client.get(f"{ROOT}/catalog", headers=manager)).json()
    tab = next(tab for tab in catalog["tabs"] if tab["id"] == target)
    assert tab["name"] == "新业务" and tab["enabled"] is False
    assert tab["icon"] == "📦"
    assert tab["grants"] == {"role_ids": ["user"], "user_ids": [editor_id], "department_ids": []}
    tab_url = f"{ROOT}/tabs/{target}"
    assert (await client.patch(tab_url, headers=editor, json={"icon": "🏪"})).status_code == 403
    assert (await client.patch(tab_url, headers=manager, json={"icon": ""})).status_code == 422
    assert (await client.patch(tab_url, headers=manager, json={"icon": "🏪"})).status_code == 204
    refreshed = (await client.get(f"{ROOT}/catalog", headers=manager)).json()
    edited = next(row for row in refreshed["tabs"] if row["id"] == target)
    assert edited == {**tab, "icon": "🏪"}
    assert (await client.patch(tab_url, headers=manager, json={"name": "门店"})).status_code == 204
    candidate = next(account for account in catalog["users"] if account["id"] == editor_id)
    assert candidate == {
        "id": editor_id,
        "name": "tabdesigner",
        "role_id": "user",
        "can_view": True,
        "department_ids": [],
    }
    assert (
        next(account for account in catalog["users"] if account["name"] == "noview")["can_view"]
        is False
    )
    assert (await client.get(drafts, headers=no_view)).status_code == 403
    assert (await client.get(drafts, headers=legacy)).status_code == 200
    editable = (await client.get(f"{ROOT}/manifest", headers=editor)).json()
    disabled = next(tab for tab in editable["tabs"] if tab["id"] == target)
    assert disabled["can_edit"] is True and disabled["enabled"] is False
    assert (disabled["name"], disabled["icon"]) == ("门店", "🏪")
    active = (await client.get(drafts, headers=editor)).json()["active_id"]
    body = {
        "name": "新指标",
        "base_version_id": active,
        "config": {
            "template": "custom",
            "heading": "数据",
            "metrics": [],
            "blocks": ["kpis"],
        },
    }
    invalid = await client.post(
        drafts, headers=editor, json={**body, "config": {**body["config"], "source": "<script>"}}
    )
    assert invalid.status_code == 400
    assert invalid.json()["error"]["code"] == "AMOEBA_DESIGN_INVALID"
    unknown = await client.post(
        drafts,
        headers=editor,
        json={**body, "config": {**body["config"], "metrics": ["unknown_key"]}},
    )
    assert unknown.status_code == 400
    assert unknown.json()["error"]["details"]["metrics"] == ["unknown_key"]
    unsupported = await client.post(
        drafts, headers=editor, json={**body, "config": {**body["config"], "blocks": ["discounts"]}}
    )
    assert unsupported.status_code == 400
    assert unsupported.json()["error"]["details"] == {"template": "custom", "blocks": ["discounts"]}
    assert (
        await client.post(f"{ROOT}/targets/oil/versions", headers=editor, json=body)
    ).status_code == 403
    assert (
        await client.put(
            grants_path,
            headers=manager,
            json={"role_ids": [], "user_ids": [editor_id]},
        )
    ).status_code == 204
    saved = await client.post(drafts, headers=editor, json=body)
    assert saved.status_code == 201, saved.text
    draft_id = saved.json()["id"]
    assert (await client.get(f"{drafts}/{draft_id}", headers=editor)).json() == saved.json()
    assert (await client.get(drafts, headers=legacy)).status_code == 403
    assert (
        await client.put(grants_path, headers=manager, json={"role_ids": [], "user_ids": []})
    ).status_code == 204
    for method, path, payload in [
        ("GET", drafts, None),
        ("GET", f"{drafts}/{draft_id}", None),
        ("POST", drafts, body),
        (
            "PUT",
            f"{ROOT}/targets/{target}/publish",
            {"version_id": draft_id, "expected_active_id": active},
        ),
    ]:
        response = await client.request(method, path, headers=editor, json=payload)
        assert response.status_code == 403, response.text


async def test_tab_view_and_edit_grants_follow_direct_membership_and_independent_audiences(env):
    client, server, admin = env
    departments = server.services.repos.department_repo
    parent = departments.create("Scope Division", None)
    child = departments.create("Scope Station", parent.department_id)
    role = await client.post(
        "/api/users/roles",
        headers=admin,
        json={"user_role_name": "Board Scope Role", "permissions": ["amoeba"]},
    )
    assert role.status_code == 201, role.text
    role_id = role.json()["user_role_id"]
    accounts = {}
    for name, assigned_role, memberships in (
        ("designbranch", "user", [parent.department_id]),
        ("designchild", "user", [child.department_id]),
        ("designrole", role_id, []),
        ("designdirect", "user", []),
    ):
        created = await client.post(
            "/api/users",
            headers=admin,
            json={
                "username": name,
                "password": TEST_PASSWORD,
                "role": assigned_role,
                "department_ids": memberships,
            },
        )
        assert created.status_code == 201, created.text
        accounts[name] = created.json()["id"], await auth_header(client, username=name)

    created = await client.post(f"{ROOT}/tabs", headers=admin, json={"name": "Scoped design"})
    assert created.status_code == 201, created.text
    target = created.json()["id"]
    tab_path = f"{ROOT}/tabs/{target}"
    grants_path = f"{tab_path}/grants"
    history_path = f"{ROOT}/targets/{target}/versions"
    expert_path = f"{ROOT}/targets/{target}/expert"
    empty = {"role_ids": [], "user_ids": [], "department_ids": []}
    lookup = await client.get(f"{ROOT}/catalog", headers=admin)
    ids = [row["id"] for row in lookup.json()["tabs"]]
    assert ids[-1] == target
    base = (await client.get(history_path, headers=admin)).json()["active_id"]
    config = {"template": "custom", "heading": "Scoped", "metrics": [], "blocks": ["kpis"]}
    saved = await client.post(
        history_path,
        headers=admin,
        json={"name": "Scoped", "base_version_id": base, "config": config},
    )
    assert saved.status_code == 201, saved.text
    version_id = saved.json()["id"]
    published = await client.put(
        f"{ROOT}/targets/{target}/publish",
        headers=admin,
        json={"version_id": version_id, "expected_active_id": base},
    )
    assert published.status_code == 200, published.text
    settings = await client.patch(
        tab_path, headers=admin, json={"enabled": True, "view_scope": "selected"}
    )
    assert settings.status_code == 204, settings.text

    async def grant(access, **subjects):
        result = await client.put(
            grants_path, headers=admin, json={**empty, **subjects, "access": access}
        )
        assert result.status_code == 204, result.text

    async def verify(viewers, editors):
        for name, (_, auth) in accounts.items():
            manifest = await client.get(f"{ROOT}/manifest", headers=auth)
            assert manifest.status_code == 200, manifest.text
            row = next((row for row in manifest.json()["tabs"] if row["id"] == target), None)
            if name in viewers:
                assert row is not None
                assert row["can_view"] is True
                assert row["can_edit"] is (name in editors)
                assert row["active_version_id"] == version_id
            else:
                assert row is None
            expected = 200 if name in editors else 403
            assert (await client.get(history_path, headers=auth)).status_code == expected
            assert (
                await client.get(f"{history_path}/{version_id}", headers=auth)
            ).status_code == expected
            if name not in editors:
                assert (await client.post(expert_path, headers=auth)).status_code == 403

    await verify(set(), set())
    await grant("view", role_ids=[role_id], department_ids=[parent.department_id])
    await grant("edit", user_ids=[accounts["designdirect"][0]])
    await verify({"designbranch", "designrole", "designdirect"}, {"designdirect"})
    await grant("edit", role_ids=[role_id], department_ids=[parent.department_id])
    await grant("view", user_ids=[accounts["designdirect"][0]])
    await verify({"designbranch", "designrole", "designdirect"}, {"designbranch", "designrole"})
    updated = await client.patch(tab_path, headers=admin, json={"view_scope": "all"})
    assert updated.status_code == 204, updated.text
    await verify(set(accounts), {"designbranch", "designrole"})
    overview = "/api/amoeba/overview"
    for name, department_id in (
        ("designchild", parent.department_id),
        ("designrole", parent.department_id),
        ("designdirect", child.department_id),
    ):
        result = await client.get(
            overview, params={"dept": department_id}, headers=accounts[name][1]
        )
        assert result.status_code == 403, result.text
    result = await client.get(
        overview, params={"dept": child.department_id}, headers=accounts["designchild"][1]
    )
    assert result.status_code == 200, result.text


async def test_stale_grant_replacement_cannot_restore_a_revoked_account(env) -> None:
    client, server, admin = env
    manager = await create_user(
        client, admin, username="grantmanager", permissions=["amoeba", "amoeba_tab_manage"]
    )
    revoked = await create_user(client, admin, username="revokededitor", permissions=["amoeba"])
    await create_user(client, admin, username="neweditor", permissions=["amoeba"])
    revoked_id = server.user_manager.get("revokededitor").id
    new_id = server.user_manager.get("neweditor").id
    path = f"{ROOT}/tabs/finance/grants"
    previous = {"role_ids": [], "user_ids": [revoked_id]}
    empty = {"role_ids": [], "user_ids": [], "department_ids": []}
    assert (
        await client.put(path, headers=admin, json={**previous, "expected": empty})
    ).status_code == 204
    assert (
        await client.put(path, headers=admin, json={**empty, "expected": previous})
    ).status_code == 204

    stale = await client.put(
        path,
        headers=manager,
        json={"role_ids": [], "user_ids": [revoked_id, new_id], "expected": previous},
    )
    assert stale.status_code == 409, stale.text
    assert stale.json()["error"]["code"] == "AMOEBA_DESIGN_CONFLICT"
    catalog = (await client.get(f"{ROOT}/catalog", headers=manager)).json()
    current = next(row["grants"] for row in catalog["tabs"] if row["id"] == "finance")
    assert current == empty
    assert (
        await client.get(f"{ROOT}/targets/finance/versions", headers=revoked)
    ).status_code == 403

    retried = await client.put(
        path, headers=manager, json={"role_ids": [], "user_ids": [new_id], "expected": current}
    )
    assert retried.status_code == 204, retried.text
    catalog = (await client.get(f"{ROOT}/catalog", headers=manager)).json()
    assert next(row["grants"] for row in catalog["tabs"] if row["id"] == "finance") == {
        "role_ids": [],
        "user_ids": [new_id],
        "department_ids": [],
    }


async def test_static_display_reuses_current_sharing_and_preserves_personal_board(env) -> None:
    client, _, admin = env
    viewer = await create_user(client, admin, username="staticreader", permissions=["amoeba"])
    shared = "/api/amoeba/shared-boards"
    html = b"<!doctype html><html><body>Report</body></html>"
    upload = await client.post(shared, headers=admin, files={"file": ("report.html", html)})
    assert upload.status_code == 201, upload.text
    board_id = upload.json()["id"]
    path = f"{ROOT}/static-boards/{board_id}"
    assert (await client.get(f"{path}/content", headers=viewer)).content == html
    assert (await client.get(f"{shared}/{board_id}", headers=viewer)).content == html
    assert (
        await client.put(f"{path}/content", headers=admin, json={"enabled": False})
    ).status_code == 405
    assert (await client.put(path, headers=admin, json={"enabled": False})).status_code in {
        404,
        405,
    }
    assert (await client.get(f"{path}/content", headers=viewer)).content == html
    assert (
        await client.patch(f"{shared}/{board_id}", headers=admin, json={"visibility": "owner"})
    ).status_code == 200
    assert (await client.get(f"{path}/content", headers=viewer)).status_code == 404
    assert (await client.get(f"{shared}/{board_id}", headers=viewer)).status_code == 404


async def test_design_openapi_has_typed_manifest_and_history(tmp_octop_home: Path) -> None:
    write_octop_config(tmp_octop_home, enable_api_docs=True)
    async with octop_client(tmp_octop_home) as (client, _):
        await bootstrap_admin(client, tmp_octop_home)
        docs = await client.get("/api/docs")
        assert docs.status_code == 200 and "/api/openapi.json" in docs.text
        spec = (await client.get("/api/openapi.json")).json()
        admin = await auth_header(client, username="admin")
        assert (await client.get(f"{ROOT}/entry", headers=admin)).status_code == 404
        assert (
            await client.get("/api/amoeba/board-versions/active", headers=admin)
        ).status_code == 404
        assert (
            await client.post("/api/amoeba/board-versions/maintenance-expert", headers=admin)
        ).status_code in {404, 405}
    assert f"{ROOT}/static-boards/{{board_id}}" not in spec["paths"]
    assert f"{ROOT}/entry" not in spec["paths"]
    assert not any(path.startswith("/api/amoeba/board-versions") for path in spec["paths"])
    for route, model in [
        ("manifest", "DesignManifestResponse"),
        ("targets/{target_id}/versions", "DesignHistoryResponse"),
    ]:
        endpoint = spec["paths"][f"{ROOT}/{route}"]["get"]
        assert endpoint["summary"]
        assert endpoint["responses"]["200"]["content"]["application/json"]["schema"] == {
            "$ref": f"#/components/schemas/{model}"
        }
