"""Target isolation and workspace submissions for design experts."""

from __future__ import annotations

import json
from unittest.mock import AsyncMock

import pytest
from octop_harness.mcp import filter_tools_for_mcp_servers

from octop.infra.agents.security.hitl_session import hitl_thread_scope
from octop.infra.agents.turn_resources import resolve_turn_mcp
from octop.infra.amoeba import source
from octop.infra.amoeba.builtin_metrics import ensure_missing_metrics
from octop.infra.amoeba.design import AmoebaDesign
from octop.infra.amoeba.settings_store import AmoebaSourceSettingsStore
from octop.infra.errors import ErrorCode, OctopError
from tests.support.auth import create_user
from tests.support.http import chat_ws_path, ws_connect

DESIGN = "/api/amoeba/design"
TARGETS = f"{DESIGN}/targets"


@pytest.mark.parametrize(("target", "role"), [("frame", "frame"), ("oil", "tab")])
async def test_design_expert_installs_its_reviewer_on_create_and_restart(
    env_with_provider, target, role
) -> None:
    client, server, admin = env_with_provider
    endpoint = f"{TARGETS}/{target}/expert"
    created = await client.post(endpoint, headers=admin)
    assert created.status_code == 200, created.text
    agent_id = created.json()["agent_id"]
    registry = server.app_runtime.agent_registry
    reviewer = f"amoeba-{role}-reviewer"

    async def installed_reviewers():
        response = await client.get(f"/api/agents/{agent_id}/subagents", headers=admin)
        assert response.status_code == 200, response.text
        return {row["slug"] for row in response.json() if row["slug"].startswith("amoeba-")}

    assert await installed_reviewers() == {reviewer}
    await registry.stop(agent_id)
    workspace = registry.workspace_for_agent(agent_id)
    reviewer_path = f"agents/{reviewer}.md"
    await workspace.adelete(reviewer_path)
    assert not await workspace.aexists(reviewer_path)
    reopened = await client.post(endpoint, headers=admin)
    assert reopened.json()["agent_id"] == agent_id
    assert await installed_reviewers() == {reviewer}


@pytest.mark.parametrize(("target", "role"), [("frame", "frame"), ("oil", "tab")])
async def test_design_role_skill_is_listed_enabled_and_selected_for_board_turn(
    env_with_provider, target, role
) -> None:
    client, server, admin = env_with_provider
    url = f"{TARGETS}/{target}"
    opened = await client.post(f"{url}/expert", headers=admin)
    assert opened.status_code == 200, opened.text
    agent_id = opened.json()["agent_id"]
    skill = f"amoeba-{role}-design"
    skills_url = f"/api/agents/{agent_id}/skills"
    disabled = await client.post(f"{skills_url}/{skill}/disable", headers=admin)
    assert disabled.status_code == 204, disabled.text
    listed = await client.get(skills_url, headers={**admin, "Accept-Language": "zh"})
    assert listed.status_code == 200, listed.text
    rows = {row["slug"]: row for row in listed.json() if row["slug"].startswith("amoeba-")}
    assert list(rows) == [skill]
    assert rows[skill]["kind"] == "builtin"
    assert rows[skill]["enabled"] is True
    assert rows[skill]["name"] == ("公共框架设计" if role == "frame" else "业务页签设计")
    detail = await client.get(f"{skills_url}/{skill}", headers=admin)
    assert detail.status_code == 200, detail.text
    assert f"amoeba-{role}-reviewer" in detail.json()["body"]

    thread = await client.post(f"/api/agents/{agent_id}/threads", headers=admin)
    assert thread.status_code == 201, thread.text
    draft = await client.post(
        f"{url}/versions",
        headers=admin,
        json={
            "name": "Skill verification",
            "base_version_id": f"v3-{target}",
            "config": {"title": "Frame", "accent": "#c8102e", "density": "comfortable"}
            if target == "frame"
            else {"template": "oil", "heading": "Oil", "metrics": [], "blocks": ["trend"]},
        },
    )
    assert draft.status_code == 201, draft.text
    async with ws_connect(client._octop_app, chat_ws_path(agent_id, admin)) as ws:
        await ws.send_json(
            {
                "type": "user_turn",
                "thread_id": thread.json()["thread_id"],
                "text": "Review this design",
                "design_draft_id": draft.json()["id"],
            }
        )
        while (event := await ws.receive_json())["type"] != "done":
            assert event["type"] != "error", event
    agent = server.app_runtime.agent_registry.get_agent(agent_id)
    assert agent.last_request["skills"] == [skill]


async def test_board_turn_selects_only_enabled_mounted_package_skills(env_with_provider) -> None:
    client, server, admin = env_with_provider
    url = f"{TARGETS}/oil"
    response = await client.post(f"{url}/expert", headers=admin)
    assert response.status_code == 200, response.text
    agent_id = response.json()["agent_id"]
    agent_url = f"/api/agents/{agent_id}"
    registry = server.app_runtime.agent_registry
    thread = await client.post(f"{agent_url}/threads", headers=admin)
    assert thread.status_code == 201, thread.text
    draft = await client.post(
        f"{url}/versions",
        headers=admin,
        json={
            "name": "Package skill verification",
            "base_version_id": "v3-oil",
            "config": {"template": "oil", "heading": "Oil", "metrics": [], "blocks": ["trend"]},
        },
    )
    assert draft.status_code == 201, draft.text

    async def make_skill(endpoint: str, slug: str, status: int) -> None:
        response = await client.post(
            endpoint,
            headers=admin,
            json={"name": slug, "content": f"---\nname: {slug}\ndescription: Review\n---\nReview."},
        )
        assert response.status_code == status, response.text

    package = await client.post(
        "/api/skill-packages", headers=admin, json={"name": "Design review"}
    )
    assert package.status_code == 200, package.text
    package_id = package.json()["id"]
    for slug in ("board-review", "disabled-review", "shadowed-review"):
        await make_skill(f"/api/skill-packages/{package_id}/skills", slug, 200)
    for slug in ("workspace-review", "shadowed-review"):
        await make_skill(f"{agent_url}/skills", slug, 201)

    async def selected_skills() -> tuple[list[str], dict[str, str]]:
        async with ws_connect(client._octop_app, chat_ws_path(agent_id, admin)) as ws:
            await ws.send_json(
                {
                    "type": "user_turn",
                    "thread_id": thread.json()["thread_id"],
                    "text": "Review this design",
                    "design_draft_id": draft.json()["id"],
                    "skills": ["disabled-review", "workspace-review", "office-documents"],
                }
            )
            while (event := await ws.receive_json())["type"] != "done":
                assert event["type"] != "error", event
        request = registry.get_agent(agent_id).last_request
        return request["skills"], request.get("configurable", {}).get("design_skill_manifests", {})

    assert await selected_skills() == (["amoeba-tab-design"], {})
    mounted = await client.put(
        f"{agent_url}/skill-packages", headers=admin, json={"package_ids": [package_id]}
    )
    assert mounted.status_code == 200, mounted.text
    disabled = await client.post(f"{agent_url}/skills/disabled-review/disable", headers=admin)
    assert disabled.status_code == 204, disabled.text
    expected = (
        ["amoeba-tab-design", "board-review"],
        {"board-review": f"/.octop-packages/{package_id}/skills/board-review/SKILL.md"},
    )
    assert await selected_skills() == expected

    await registry.stop(agent_id)
    await registry.start(agent_id)
    assert await selected_skills() == expected

    unmounted = await client.put(
        f"{agent_url}/skill-packages", headers=admin, json={"package_ids": []}
    )
    assert unmounted.status_code == 200, unmounted.text
    assert await selected_skills() == (["amoeba-tab-design"], {})


@pytest.mark.parametrize("target", ["frame", "oil"])
async def test_design_expert_answers_require_same_editable_draft(
    env_with_provider, monkeypatch, target
) -> None:
    client, server, admin = env_with_provider
    url = f"{TARGETS}/{target}"
    agent = (await client.post(f"{url}/expert", headers=admin)).json()["agent_id"]
    chat = f"/api/agents/{agent}"
    thread = (await client.post(f"{chat}/threads", headers=admin)).json()["thread_id"]
    response = await client.post(
        f"{url}/versions",
        headers=admin,
        json={
            "name": "Design review",
            "base_version_id": f"v3-{target}",
            "config": {"title": "Frame", "accent": "#c8102e", "density": "comfortable"}
            if target == "frame"
            else {"template": "oil", "heading": "Oil", "metrics": [], "blocks": []},
        },
    )
    assert response.status_code == 201, response.text
    draft = response.json()
    processor = server.app_runtime.gateway.processor
    resumed = []

    async def reply(**kwargs):
        resumed.append(kwargs["thread_id"])
        yield {"type": "token", "content": "design continued"}

    monkeypatch.setattr(processor, "iter_hitl_resume_chunks", reply)
    answer = {"thread_id": thread, "decisions": [{"type": "respond", "message": "Yes"}]}

    async def resume(**context):
        return await client.post(f"{chat}/chat/hitl/resume", headers=admin, json=answer | context)

    assert (await resume(design_draft_id=draft["id"])).status_code == 409
    AmoebaDesign(server.services).bind_expert_thread(
        draft["id"], thread, server.user_manager.get("admin")
    )
    assert (await resume()).json()["error"]["code"] == "AMOEBA_DESIGN_INVALID"
    assert (await resume(design_draft_id="different-draft")).status_code == 409
    assert resumed == []
    allowed = await resume(design_draft_id=draft["id"])
    assert allowed.status_code == 200 and "design continued" in allowed.text
    published = await client.put(
        f"{url}/publish",
        headers=admin,
        json={
            "version_id": draft["id"],
            "expected_active_id": f"v3-{target}",
            "expected_config": draft["config"],
        },
    )
    assert published.status_code == 200, published.text
    assert (await resume(design_draft_id=draft["id"])).status_code == 409
    assert resumed == [thread]


async def test_tab_expert_registers_chapter_menu_in_draft_then_publishes(env_with_provider) -> None:
    client, server, admin = env_with_provider
    path = f"{TARGETS}/oil"
    reader = await create_user(client, admin, username="menureader", permissions=["amoeba"])

    async def reader_tab():
        manifest = await client.get(f"{DESIGN}/manifest", headers=reader)
        assert manifest.status_code == 200, manifest.text
        return next(tab for tab in manifest.json()["tabs"] if tab["id"] == "oil")

    original = await reader_tab()
    expert = await client.post(f"{path}/expert", headers=admin)
    assert expert.status_code == 200, expert.text
    agent_id = expert.json()["agent_id"]
    thread = await client.post(f"/api/agents/{agent_id}/threads", headers=admin)
    assert thread.status_code == 201, thread.text
    thread_id = thread.json()["thread_id"]
    base = original["active_version_id"]
    draft = await client.post(
        f"{path}/versions",
        headers=admin,
        json={
            "name": "Oil topics",
            "base_version_id": base,
            "config": {"template": "oil", "heading": "Summary", "metrics": [], "blocks": []},
        },
    )
    assert draft.status_code == 201, draft.text
    version_id = draft.json()["id"]
    owner = server.user_manager.get("admin")
    AmoebaDesign(server.services).bind_expert_thread(version_id, thread_id, owner)
    agent = server.app_runtime.agent_registry.get_agent(agent_id)
    tools = {tool.name: tool for tool in agent._mcp_tools}
    with hitl_thread_scope(thread_id):
        outline = await tools["amoeba_design_outline"].ainvoke({})
        summary = outline["chapters"][0]["id"]
        order = ["sales", summary]
        result = await tools["amoeba_design_apply_edits"].ainvoke(
            {
                "expected_revision": outline["revision"],
                "operation_id": "register-oil-chapters",
                "operations": [
                    {
                        "op": "add_chapter",
                        "chapter": {"id": "sales", "title": "Sales", "components": []},
                    },
                    {"op": "set_top_nav", "chapterIds": order},
                ],
            }
        )
        assert result["revision"] == outline["revision"] + 1, result
        assert (await tools["amoeba_design_outline"].ainvoke({}))["topNavChapterIds"] == order
    assert (await reader_tab())["config"] == original["config"]
    guard = {
        "version_id": version_id,
        "expected_active_id": base,
        "expected_revision": result["revision"],
        "expected_generation": original["publication_generation"],
        "operation_id": "publish-oil-menu",
    }
    published = await client.put(f"{path}/publish", headers=admin, json=guard)
    assert published.status_code == 200, published.text
    current = await reader_tab()
    assert current["config"]["topNavChapterIds"] == order
    titles = {chapter["id"]: chapter["title"] for chapter in current["config"]["chapters"]}
    assert [titles[key] for key in order] == ["Sales", "Summary"]
    restored = await client.put(
        f"{path}/publish",
        headers=admin,
        json={
            "version_id": base,
            "rollback": True,
            "expected_active_id": version_id,
            "expected_generation": current["publication_generation"],
            "expected_revision": original["active_revision"],
            "operation_id": "restore-oil-menu",
        },
    )
    assert restored.status_code == 200, restored.text
    assert (await reader_tab())["config"] == original["config"]


async def test_tab_expert_chat_checks_draft_before_dispatch_on_each_message(
    env_with_provider, monkeypatch
) -> None:
    client, server, admin = env_with_provider
    finance = f"{TARGETS}/finance"
    agent = await client.post(f"{finance}/expert", headers=admin)
    assert agent.status_code == 200, agent.text
    agent_id = agent.json()["agent_id"]
    oil = f"{TARGETS}/oil"
    assert (await client.post(f"{oil}/expert", headers=admin)).json()["agent_id"] == agent_id
    thread = await client.post(f"/api/agents/{agent_id}/threads", headers=admin)
    assert thread.status_code == 201, thread.text
    thread_id = thread.json()["thread_id"]
    config = {
        "template": "finance",
        "heading": "Discounts",
        "metrics": [],
        "blocks": ["discounts"],
    }
    body = {"name": "Discount layout", "base_version_id": "v3-finance", "config": config}
    first = await client.post(f"{finance}/versions", headers=admin, json=body)
    second = await client.post(
        f"{oil}/versions",
        headers=admin,
        json={
            **body,
            "base_version_id": "v3-oil",
            "config": {**config, "template": "oil", "blocks": []},
        },
    )
    assert first.status_code == second.status_code == 201
    draft = first.json()

    dispatched = []
    manager = server.app_runtime.gateway.channel_manager
    monkeypatch.setattr(manager, "enqueue", lambda _channel, inbound: dispatched.append(inbound))
    turn = {"type": "user_turn", "thread_id": thread_id, "text": "Change the chart"}
    async with ws_connect(client._octop_app, chat_ws_path(agent_id, admin)) as ws:
        await ws.send_json(turn)
        error = await ws.receive_json()
        assert error["type"] == "error"
        assert error["error_code"] == "AMOEBA_DESIGN_INVALID"
        assert (await ws.receive_json())["type"] == "done"
        assert dispatched == []

        await ws.send_json({**turn, "design_draft_id": draft["id"]})
        await ws.send_json({"type": "ping"})
        assert (await ws.receive_json())["type"] == "pong"
        assert len(dispatched) == 1

        await ws.send_json({**turn, "design_draft_id": second.json()["id"]})
        error = await ws.receive_json()
        assert error["type"] == "error"
        assert error["error_code"] == "AMOEBA_DESIGN_CONFLICT"
        assert (await ws.receive_json())["type"] == "done"
        assert len(dispatched) == 1

        reopened = await client.post(f"{finance}/expert", headers=admin)
        assert reopened.json()["agent_id"] == agent_id
        assert (
            await client.get(f"/api/agents/{agent_id}/threads/{thread_id}/history", headers=admin)
        ).status_code == 200
        await ws.send_json({**turn, "design_draft_id": draft["id"]})
        await ws.send_json({"type": "ping"})
        assert (await ws.receive_json())["type"] == "pong"
        assert len(dispatched) == 2

        publication = await client.put(
            f"{finance}/publish",
            headers=admin,
            json={
                "version_id": draft["id"],
                "expected_active_id": "v3-finance",
                "expected_config": draft["config"],
            },
        )
        assert publication.status_code == 200, publication.text
        await ws.send_json({**turn, "design_draft_id": draft["id"], "delivery": "follow_up"})
        error = await ws.receive_json()
        assert error["type"] == "error"
        assert error["error_code"] == "AMOEBA_DESIGN_CONFLICT"
        assert (await ws.receive_json())["type"] == "done"
        assert len(dispatched) == 2


async def test_design_expert_draft_stays_bound_to_its_target_and_owner(
    env_with_provider, monkeypatch
) -> None:
    client, server, admin = env_with_provider
    AmoebaSourceSettingsStore.from_services(server.services).save(
        enabled=True, url="http://example.test/mcp", token="test-token"
    )
    monkeypatch.setattr(source, "fetch_metric_catalog", AsyncMock(return_value={"sales": {}}))
    editor = await create_user(client, admin, username="financeeditor", permissions=["amoeba"])
    owner = server.user_manager.get("financeeditor")
    grant = f"{DESIGN}/tabs/finance/grants"
    granted = await client.put(grant, headers=admin, json={"role_ids": [], "user_ids": [owner.id]})
    assert granted.status_code in (200, 204), granted.text
    response = await client.post(f"{TARGETS}/finance/expert", headers=editor)
    assert response.status_code == 200, response.text
    agent_id = response.json()["agent_id"]
    assert agent_id == f"amdesign-{owner.id}-tabs"
    assert (
        await client.post(f"{TARGETS}/finance/expert", headers=editor)
    ).json() == response.json()
    assert (await client.post(f"{TARGETS}/oil/expert", headers=editor)).status_code == 403

    registry = server.app_runtime.agent_registry
    agent = registry.get_agent(agent_id)
    assert agent.config.mcp_server_configs == {"amoeba_design": {}}
    assert {"execute", "cronjob_create", "browser_use"} <= agent.config.tools_disabled
    assert {"write_file", "edit_file"} <= agent.config.tools_disabled
    threads = f"/api/agents/{agent_id}/threads"
    thread_response = await client.post(threads, headers=editor)
    assert thread_response.status_code == 201, thread_response.text
    thread = thread_response.json()["thread_id"]
    assert (await client.get(threads, headers=admin)).status_code == 403

    body = {
        "name": "Discount layout",
        "base_version_id": "v3-finance",
        "config": {
            "template": "finance",
            "heading": "Discounts",
            "metrics": [],
            "blocks": [],
            "chartStyle": "table",
            "sections": [
                {"title": "Sales", "kind": "table", "metrics": ["sales"], "width": "full"}
            ],
        },
    }
    directory = f"design-drafts/{thread}"
    path = f"{directory}/draft.json"
    await agent.workspace.amkdir(directory)
    await agent.workspace.aupload_bytes(path, json.dumps(body).encode())

    endpoint = f"{DESIGN}/expert-drafts"
    frame_response = await client.post(f"{TARGETS}/frame/expert", headers=admin)
    assert frame_response.status_code == 200, frame_response.text
    assert frame_response.json()["metrics"] == {}
    frame_id = frame_response.json()["agent_id"]
    assert agent_id != frame_id
    assert registry.get_agent(frame_id).config.mcp_server_configs == {"amoeba_design": {}}
    crossed = await client.post(endpoint, headers=admin, json={"agent_id": frame_id, "path": path})
    assert crossed.status_code == 404, crossed.text
    submission = {"agent_id": agent_id, "path": path}
    assert (await client.post(endpoint, headers=admin, json=submission)).status_code == 403
    assert (await client.post(endpoint, headers=editor, json=submission)).status_code == 400
    initial = await client.post(f"{TARGETS}/finance/versions", headers=editor, json=body)
    assert initial.status_code == 201, initial.text
    draft = initial.json()
    update = {**submission, "draft_id": draft["id"], "expected_config": draft["config"]}
    assert (await client.post(endpoint, headers=editor, json=update)).status_code == 409
    AmoebaDesign(server.services).bind_expert_thread(draft["id"], thread, owner)
    await agent.workspace.aupload_bytes(
        path, json.dumps({**body, "config": {**body["config"], "sections": []}}).encode()
    )
    missing_binding = await client.post(endpoint, headers=editor, json=update)
    assert missing_binding.status_code == 400
    assert missing_binding.json()["error"]["details"]["fields"] == ["sections"]
    await agent.workspace.aupload_bytes(path, json.dumps(body).encode())
    submitted = await client.post(endpoint, headers=editor, json=update)
    assert submitted.status_code == 201, submitted.text
    assert submitted.json() == draft
    assert (draft["target"], draft["base_version_id"], draft["config"]) == (
        "finance",
        "v3-finance",
        body["config"],
    )

    revised_config = {**body["config"], "heading": "Revised discounts"}
    revised_file = {**body, "name": "Ignored replacement name", "config": revised_config}
    await agent.workspace.aupload_bytes(path, json.dumps(revised_file).encode())
    history = await client.get(f"{TARGETS}/finance/versions", headers=editor)
    assert history.status_code == 200, history.text
    assert draft in history.json()["versions"]
    assert history.json()["active_id"] == "v3-finance"
    assert (
        await client.post(endpoint, headers=editor, json={**submission, "draft_id": draft["id"]})
    ).status_code == 422
    crossed_draft = await client.post(
        endpoint, headers=editor, json={**update, "draft_id": "v3-oil"}
    )
    assert crossed_draft.status_code == 409, crossed_draft.text
    private = await client.post(f"{TARGETS}/finance/versions", headers=admin, json=body)
    assert private.status_code == 201, private.text
    private_draft = private.json()
    crossed_author = await client.post(
        endpoint,
        headers=editor,
        json={
            **update,
            "draft_id": private_draft["id"],
            "expected_config": private_draft["config"],
        },
    )
    assert crossed_author.status_code == 409, crossed_author.text
    read_private = await client.get(
        f"{TARGETS}/finance/versions/{private_draft['id']}", headers=admin
    )
    assert read_private.json() == private_draft
    replaced = await client.post(endpoint, headers=editor, json=update)
    assert replaced.status_code == 201, replaced.text
    revised = {**draft, "config": revised_config, "revision": draft["revision"] + 1}
    assert replaced.json() == revised
    assert (await client.post(endpoint, headers=editor, json=update)).status_code == 409
    history = await client.get(f"{TARGETS}/finance/versions", headers=editor)
    assert [version for version in history.json()["versions"] if not version["published"]] == [
        revised
    ]

    revoked = await client.put(grant, headers=admin, json={"role_ids": [], "user_ids": []})
    assert revoked.status_code in (200, 204), revoked.text
    assert (await client.post(endpoint, headers=editor, json=update)).status_code == 403
    assert (await client.get(threads, headers=editor)).json() == []
    assert (await client.get(f"{threads}/{thread}/history", headers=editor)).status_code == 403


async def test_tab_expert_uses_scoped_amoeba_source_after_restart(
    env_with_provider, monkeypatch
) -> None:
    client, server, admin = env_with_provider
    editor = await create_user(client, admin, username="sourceeditor", permissions=["amoeba"])
    owner = server.user_manager.get("sourceeditor")
    grant = f"{DESIGN}/tabs/finance/grants"
    granted = await client.put(grant, headers=admin, json={"role_ids": [], "user_ids": [owner.id]})
    assert granted.status_code in (200, 204), granted.text
    endpoint = f"{TARGETS}/finance/expert"
    first = await client.post(endpoint, headers=editor)
    assert first.status_code == 200, first.text
    assert first.json()["metrics"] == {}
    agent_id = first.json()["agent_id"]
    registry = server.app_runtime.agent_registry
    existing = registry.get_agent(agent_id)
    stale_skill = "_builtin_skills/amoeba-tab-design/SKILL.md"
    await existing.workspace.aupload_bytes("SOUL.md", b"Previous file-based instructions")
    await existing.workspace.aupload_bytes(stale_skill, b"Previous skill instructions")
    await registry.stop(agent_id)
    reopened = await client.post(endpoint, headers=editor)
    assert reopened.json()["agent_id"] == agent_id
    agent = registry.get_agent(agent_id)
    assert "amoeba-tab-design" in (await agent.workspace.aread_text("SOUL.md") or "")
    assert "amoeba_design_apply_edits" in (await agent.workspace.aread_text(stale_skill) or "")
    assert agent.config.mcp_server_configs == {"amoeba_design": {}}
    resolved = await resolve_turn_mcp(
        registry, agent_id=agent_id, user_id=owner.id, explicit=["other_connector"]
    )
    assert resolved is not None and resolved.harness == ["amoeba_design"]
    assert resolved.shown == ["amoeba_design"]
    tools = {tool.name: tool for tool in agent._mcp_tools}
    assert set(tools) == {
        "amoeba_design_outline",
        "amoeba_design_read_node",
        "amoeba_design_apply_edits",
        "amoeba_design_undo_edit",
        "amoeba_design_components",
        "amoeba_design_catalog",
        "amoeba_design_dimensions",
        "amoeba_design_query",
        "amoeba_design_html_outline",
        "amoeba_design_html_section",
    }

    repos = server.services.repos
    ensure_missing_metrics(repos.amoeba_repo)
    assert repos.amoeba_repo.get_metric("cng") is not None
    assert repos.amoeba_repo.get_metric("new_source_metric") is None
    region = repos.department_repo.create("Editor region", None)
    visible = repos.department_repo.create("Visible station", region.department_id)
    hidden = repos.department_repo.create("Hidden station", None)
    for department, code in ((visible, "allowed"), (hidden, "hidden")):
        repos.department_repo.save_profile(
            department.department_id, department.name, None, json.dumps({"site_code": code})
        )
    repos.amoeba_repo.set_user_departments(owner.id, [region.department_id])
    thread = await client.post(f"/api/agents/{agent_id}/threads", headers=editor)
    assert thread.status_code == 201, thread.text
    thread_id = thread.json()["thread_id"]
    draft = await client.post(
        f"{TARGETS}/finance/versions",
        headers=editor,
        json={
            "name": "Source test draft",
            "base_version_id": "v3-finance",
            "config": {
                "template": "finance",
                "heading": "Source test",
                "metrics": [],
                "blocks": ["discounts"],
            },
        },
    )
    assert draft.status_code == 201, draft.text
    assert await tools["amoeba_design_catalog"].ainvoke({}) == {"error": "FORBIDDEN"}
    with hitl_thread_scope(thread_id):
        assert await tools["amoeba_design_catalog"].ainvoke({}) == {
            "error": "AMOEBA_DESIGN_CONFLICT"
        }
    AmoebaDesign(server.services).bind_expert_thread(draft.json()["id"], thread_id, owner)

    attachment = "inbound/sample.html"
    await agent.workspace.aupload_bytes(
        attachment, b"<html><title>Fuel board</title><body><h2>Sales</h2></body></html>"
    )
    with hitl_thread_scope(thread_id):
        outline = await tools["amoeba_design_outline"].ainvoke({})
        assert outline["draft_id"] == draft.json()["id"]
        assert outline["target"] == "finance"
        node = await tools["amoeba_design_read_node"].ainvoke({"node_id": "legacy-discounts"})
        assert node["node"]["kind"] == "legacy"
        assert "table" in (await tools["amoeba_design_components"].ainvoke({}))["components"]
        assert await tools["amoeba_design_html_outline"].ainvoke({"path": attachment}) == {
            "error": "NOT_FOUND"
        }
        repos.thread_repo.append_artifacts(thread_id, [attachment], agent_id=agent_id)
        html = await tools["amoeba_design_html_outline"].ainvoke({"path": attachment})
        assert html["sections"][0]["title"] == "Sales"

    async def catalog(arguments):
        with hitl_thread_scope(thread_id):
            return await tools["amoeba_design_catalog"].ainvoke(arguments)

    async def query(arguments):
        with hitl_thread_scope(thread_id):
            return await tools["amoeba_design_query"].ainvoke(arguments)

    arguments = {
        "date_from": "2026-11-01",
        "date_to": "2026-11-02",
        "metric_keys": ["new_source_metric"],
    }
    assert await catalog({}) == {"error": "AMOEBA_SOURCE_NOT_CONFIGURED"}
    assert await query(arguments) == {"error": "AMOEBA_SOURCE_NOT_CONFIGURED"}
    store = AmoebaSourceSettingsStore.from_services(server.services)
    store.save(enabled=True, url="http://source.test/mcp", token="test-token")

    metric = {
        "metric_key": "new_source_metric",
        "name": "New consumption metric",
        "unit": "kWh",
        "definition": "Metered consumption",
        "aggregation": "sum",
    }
    fetch_catalog = AsyncMock(return_value={"new_source_metric": metric})
    monkeypatch.setattr(source, "fetch_metric_catalog", fetch_catalog)
    result = await catalog({"include_units": True})
    assert result["units"] == {"allowed": "Visible station"}
    assert result["metrics"] == {"new_source_metric": metric}
    assert (await catalog({"search": "metered consumption"}))["metrics"] == {
        "new_source_metric": metric
    }
    assert (await catalog({"search": "unrelated"}))["metrics"] == {}
    fetch_catalog.return_value = {"new_source_metric": metric, "another_metric": metric}
    first_page = await catalog({"search": "consumption", "limit": 1})
    assert first_page == {
        "station_count": 1,
        "metrics": {"another_metric": metric},
        "total": 2,
        "truncated": True,
        "next_offset": 1,
    }
    second_page = await catalog({"search": "consumption", "limit": 1, "offset": 1})
    assert second_page["metrics"] == {"new_source_metric": metric}
    assert second_page["next_offset"] is None and second_page["truncated"] is False

    second_station = repos.department_repo.create("Second visible station", region.department_id)
    repos.department_repo.save_profile(
        second_station.department_id,
        second_station.name,
        None,
        json.dumps({"site_code": "second"}),
    )
    monkeypatch.setattr(
        source, "fetch_meta", AsyncMock(return_value={"asof": "2026-11-02", "unrelated": "omit"})
    )
    with hitl_thread_scope(thread_id):
        dimensions = tools["amoeba_design_dimensions"]
        unit_page = await dimensions.ainvoke({"search": "station", "limit": 1})
        assert unit_page["units"] == {"allowed": "Visible station"}
        assert unit_page["total"] == 2 and unit_page["truncated"] is True
        assert unit_page["coverage"] == {"asof": "2026-11-02", "date_from": None}
        next_page = await dimensions.ainvoke(
            {"search": "station", "limit": 1, "offset": unit_page["next_offset"]}
        )
        assert next_page["units"] == {"second": "Second visible station"}
        assert next_page["next_offset"] is None
        assert (await dimensions.ainvoke({"search": "hidden"}))["units"] == {}
    arguments["unit_keys"] = ["allowed"]
    row = {
        "unit_key": "allowed",
        "metric_key": "new_source_metric",
        "date": "2026-11-01",
        "value": 42.0,
    }
    fetch = AsyncMock(
        return_value={
            "rows": [row, {**row, "unit_key": "hidden"}, {**row, "metric_key": "die"}],
        }
    )
    monkeypatch.setattr(source, "fetch_board_data", fetch)
    assert await query({**arguments, "unit_keys": ["hidden"]}) == {"error": "FORBIDDEN"}
    assert await query({**arguments, "date_to": "2026-12-02"}) == {"error": "AMOEBA_DESIGN_INVALID"}
    assert await query({**arguments, "metric_keys": ["cng"]}) == {
        "error": "AMOEBA_DESIGN_INVALID",
        "unknown_metrics": ["cng"],
    }
    fetch.assert_not_awaited()
    assert await query(arguments) == {"rows": [row]}
    fetch.assert_awaited_once_with("http://source.test/mcp", "test-token", **arguments)

    fetch_catalog.return_value = None
    missing = {"error": "AMOEBA_SYNC_FAILED", "reason": "metric_catalog_unavailable"}
    assert await catalog({}) == missing
    assert await query(arguments) == missing
    fetch_catalog.side_effect = OctopError.localized(ErrorCode.AMOEBA_SYNC_FAILED)
    assert await catalog({}) == {"error": "AMOEBA_SYNC_FAILED"}
    assert await query(arguments) == {"error": "AMOEBA_SYNC_FAILED"}
    assert fetch.await_count == 1

    async with ws_connect(client._octop_app, chat_ws_path(agent_id, editor)) as ws:
        await ws.send_json(
            {
                "type": "user_turn",
                "thread_id": thread_id,
                "text": "Check gasoline data",
                "design_draft_id": draft.json()["id"],
            }
        )
        while True:
            event = await ws.receive_json()
            assert event["type"] != "error", event
            if event["type"] == "done":
                break
    assert agent.last_request["mcp_servers"] == ["amoeba_design"]
    assert agent.last_request["skills"] == ["amoeba-tab-design"]
    model_tools = filter_tools_for_mcp_servers(
        agent._mcp_tools,
        mcp_tool_names=agent._mcp_tool_name_set,
        server_names=agent.config.mcp_server_configs.keys(),
        active_servers=agent.last_request["mcp_servers"],
    )
    assert {tool.name for tool in model_tools} == set(tools)
    fetch_catalog.side_effect = None
    fetch_catalog.return_value = {"new_source_metric": metric}

    async def remove_visible_station(*args, **kwargs):
        repos.amoeba_repo.set_user_departments(owner.id, [])
        return {"rows": [row]}

    fetch.side_effect = remove_visible_station
    assert await query(arguments) == {"error": "FORBIDDEN"}
    repos.amoeba_repo.set_user_departments(owner.id, [region.department_id])

    async def revoke_edit_access(*args, **kwargs):
        revoked = await client.put(grant, headers=admin, json={"role_ids": [], "user_ids": []})
        assert revoked.status_code in (200, 204), revoked.text
        return {"rows": [row]}

    fetch.side_effect = revoke_edit_access
    assert await query(arguments) == {"error": "FORBIDDEN"}
    assert await query(arguments) == {"error": "FORBIDDEN"}
    assert fetch.await_count == 3


async def test_frame_expert_edits_only_its_bound_unpublished_draft(env_with_provider) -> None:
    client, server, admin = env_with_provider
    owner = server.user_manager.get("admin")
    opened = await client.post(f"{TARGETS}/frame/expert", headers=admin)
    assert opened.status_code == 200, opened.text
    agent_id = opened.json()["agent_id"]
    registry = server.app_runtime.agent_registry
    agent = registry.get_agent(agent_id)
    tools = {tool.name: tool for tool in agent._mcp_tools}
    assert set(tools) == {
        "amoeba_design_outline",
        "amoeba_design_read_node",
        "amoeba_design_apply_edits",
        "amoeba_design_undo_edit",
    }
    resolved = await resolve_turn_mcp(registry, agent_id=agent_id, user_id=owner.id, explicit=[])
    assert resolved and resolved.harness == ["amoeba_design"]
    thread = await client.post(f"/api/agents/{agent_id}/threads", headers=admin)
    assert thread.status_code == 201, thread.text
    thread_id = thread.json()["thread_id"]
    draft = await client.post(
        f"{TARGETS}/frame/versions",
        headers=admin,
        json={
            "name": "Frame draft",
            "base_version_id": "v3-frame",
            "config": {"title": "Initial", "accent": "#c8102e", "density": "comfortable"},
        },
    )
    assert draft.status_code == 201, draft.text
    row = draft.json()
    assert await tools["amoeba_design_outline"].ainvoke({}) == {"error": "FORBIDDEN"}
    service = AmoebaDesign(server.services)
    service.bind_expert_thread(row["id"], thread_id, owner, expected_target="frame")
    edits = {
        "expected_revision": row["revision"],
        "operation_id": "frame-title",
        "operations": [{"op": "setFrame", "changes": {"title": "Revised"}}],
    }
    with hitl_thread_scope(thread_id):
        outline = await tools["amoeba_design_outline"].ainvoke({})
        assert outline["frame"]["title"] == "Initial"
        for mode in ("ask", "plan"):
            assert await tools["amoeba_design_apply_edits"].ainvoke(
                edits, config={"configurable": {"conversation_mode": mode}}
            ) == {"error": "FORBIDDEN"}
        result = await tools["amoeba_design_apply_edits"].ainvoke(edits)
        assert result == {
            "draft_id": row["id"],
            "revision": row["revision"] + 1,
            "operation_id": "frame-title",
        }
        assert await tools["amoeba_design_apply_edits"].ainvoke(edits) == result
        node = await tools["amoeba_design_read_node"].ainvoke({"node_id": "frame"})
        assert node["node"]["title"] == "Revised"
        undo = {
            "expected_revision": result["revision"],
            "operation_id": "undo-frame-title",
            "edit_operation_id": result["operation_id"],
        }
        assert await tools["amoeba_design_undo_edit"].ainvoke(
            undo, config={"configurable": {"conversation_mode": "ask"}}
        ) == {"error": "FORBIDDEN"}
        undone = await tools["amoeba_design_undo_edit"].ainvoke(undo)
        assert undone == {
            "draft_id": row["id"],
            "revision": result["revision"] + 1,
            "operation_id": "undo-frame-title",
        }
        assert await tools["amoeba_design_undo_edit"].ainvoke(undo) == undone
        node = await tools["amoeba_design_read_node"].ainvoke({"node_id": "frame"})
        assert node["node"]["title"] == "Initial"
    assert service.get_version("frame", "v3-frame", owner).config["title"] != "Revised"


async def test_tab_expert_builds_and_publishes_linked_discount_page_for_scoped_viewers(
    env_with_provider, monkeypatch
) -> None:
    client, server, admin = env_with_provider
    owner = server.user_manager.get("admin")
    viewer_headers = await create_user(
        client, admin, username="discountviewer", permissions=["amoeba"]
    )
    viewer = server.user_manager.get("discountviewer")
    repos = server.services.repos
    visible = repos.department_repo.create("Station A", None)
    hidden = repos.department_repo.create("Station B", None)
    for unit, code in ((visible, "A"), (hidden, "B")):
        repos.department_repo.save_profile(
            unit.department_id, unit.name, None, json.dumps({"site_code": code})
        )
    repos.amoeba_repo.set_user_departments(viewer.id, [visible.department_id])

    catalog = {
        "fixture_discount": {
            "metric_key": "fixture_discount",
            "name": "Discount amount",
            "unit": "CNY",
            "definition": "Daily promotional spend",
            "aggregation": "sum",
        }
    }
    rows = [
        {"unit_key": unit, "metric_key": "fixture_discount", "date": day, "value": value}
        for unit, day, value in [
            ("A", "2026-11-01", 0),
            ("A", "2026-11-02", 12),
            ("B", "2026-11-02", 90),
        ]
    ]
    store = AmoebaSourceSettingsStore.from_services(server.services)
    store.save(enabled=True, url="http://source.test/mcp", token="test-token")
    monkeypatch.setattr(source, "fetch_metric_catalog", AsyncMock(return_value=catalog))
    monkeypatch.setattr(source, "fetch_meta", AsyncMock(return_value={"row_count": len(rows)}))
    fetch = AsyncMock(return_value={"rows": rows})
    monkeypatch.setattr(source, "fetch_board_data", fetch)

    created = await client.post(f"{DESIGN}/tabs", headers=admin, json={"name": "Discount lab"})
    assert created.status_code == 201, created.text
    target = created.json()["id"]
    path = f"{TARGETS}/{target}"
    history = await client.get(f"{path}/versions", headers=admin)
    assert history.status_code == 200, history.text
    base = history.json()["active_id"]
    manifest = await client.get(f"{DESIGN}/manifest", headers=admin)
    generation = next(
        tab["publication_generation"] for tab in manifest.json()["tabs"] if tab["id"] == target
    )
    expert = await client.post(f"{path}/expert", headers=admin)
    assert expert.status_code == 200, expert.text
    agent_id = expert.json()["agent_id"]
    tools = {
        tool.name.removeprefix("amoeba_design_"): tool
        for tool in server.app_runtime.agent_registry.get_agent(agent_id)._mcp_tools
    }
    thread = await client.post(f"/api/agents/{agent_id}/threads", headers=admin)
    assert thread.status_code == 201, thread.text
    thread_id = thread.json()["thread_id"]
    version = await client.post(
        f"{path}/versions",
        headers=admin,
        json={
            "name": "Discount lab",
            "base_version_id": base,
            "config": {
                "template": "custom",
                "heading": "Discount lab",
                "metrics": [],
                "blocks": [],
            },
        },
    )
    assert version.status_code == 201, version.text
    version_id = version.json()["id"]
    AmoebaDesign(server.services).bind_expert_thread(version_id, thread_id, owner)

    reference = await client.post(
        f"/api/agents/{agent_id}/upload",
        headers=admin,
        files={
            "file": (
                "站级经营看板--非油（V2）.html",
                "<script>/*" + "x" * (12 * 1024 * 1024) + "*/</script>"
                "<title>Discount demo</title><h1>Discounts</h1><section><h2>Monthly promotion</h2>"
                "<table><caption>Station spend</caption><tr><th>Station</th><th>Amount</th></tr>"
                "<tr><td>Sample station</td><td>987654</td></tr></table>"
                "<script>globalThis.shouldNotRun = true</script></section>",
                "text/html",
            )
        },
    )
    assert reference.status_code == 200, reference.text
    repos.thread_repo.append_artifacts(
        thread_id, [reference.json()["workspace_path"]], agent_id=agent_id
    )
    with hitl_thread_scope(thread_id):
        attachment = {"path": reference.json()["workspace_path"]}
        html_outline = await tools["html_outline"].ainvoke(attachment)
        sectional = next(
            section
            for section in html_outline["sections"]
            if section["title"] == "Monthly promotion"
        )
        html_node = await tools["html_section"].ainvoke(
            {**attachment, "section_id": sectional["id"]}
        )
        table = next(item for item in html_node["section"]["components"] if item["kind"] == "table")
        assert table["headers"] == ["Station", "Amount"]
        assert "987654" not in json.dumps(html_node)
        outline = await tools["outline"].ainvoke({})
        assert outline["target"] == target and outline["draft_id"] == version_id
        chapter_id = outline["chapters"][0]["id"]
        capabilities = await tools["components"].ainvoke({})
        assert {"calendar", "ranking", "table"} <= capabilities["components"].keys()
        candidates = await tools["catalog"].ainvoke({"search": "promotional spend"})
        assert candidates["metrics"] == catalog
        dimensions = await tools["dimensions"].ainvoke({})
        assert dimensions["dimensions"] == ["date", "site", "department"]
        assert set(dimensions["units"]) == {"A", "B"}

        edits = {
            "expected_revision": outline["revision"],
            "operation_id": "compose-linked-discount-page",
            "operations": [
                {"op": "add_component", "chapterId": chapter_id, "component": component}
                for component in [
                    {
                        "id": "calendar",
                        "title": "Daily discounts",
                        "kind": "calendar",
                        "metrics": ["fixture_discount"],
                        "binding": {
                            "id": "daily",
                            "dimension": "date",
                            "period": "monthToDate",
                            "filters": {"site": "picked-site"},
                        },
                        "emit": {"date": "picked-day"},
                    },
                    {
                        "id": "rank",
                        "title": "Station ranking",
                        "kind": "ranking",
                        "metrics": ["fixture_discount"],
                        "binding": {
                            "id": "ranked",
                            "dimension": "site",
                            "filters": {"date": "picked-day"},
                        },
                        "emit": {"site": "picked-site"},
                    },
                    {
                        "id": "detail",
                        "title": "Selected station and date",
                        "kind": "table",
                        "metrics": ["fixture_discount"],
                        "binding": {
                            "id": "details",
                            "dimension": "site",
                            "filters": {"date": "picked-day", "site": "picked-site"},
                        },
                    },
                ]
            ],
        }
        saved = await tools["apply_edits"].ainvoke(edits)
        assert saved == {
            "draft_id": version_id,
            "revision": outline["revision"] + 1,
            "operation_id": edits["operation_id"],
        }
        assert await tools["apply_edits"].ainvoke(edits) == saved
        node = await tools["read_node"].ainvoke({"node_id": "detail"})
        assert node["revision"] == saved["revision"]
        assert node["node"]["binding"]["filters"] == {"date": "picked-day", "site": "picked-site"}

    tab_path = f"{DESIGN}/tabs/{target}"
    assert (
        await client.patch(
            tab_path, headers=admin, json={"enabled": True, "view_scope": "selected"}
        )
    ).status_code == 204
    assert (
        await client.put(
            f"{tab_path}/grants",
            headers=admin,
            json={"access": "view", "user_ids": [viewer.id], "role_ids": [], "department_ids": []},
        )
    ).status_code == 204
    request_body = {
        "mode": "draft",
        "revision": saved["revision"],
        "date_from": "2026-11-01",
        "date_to": "2026-11-02",
    }
    binding = f"{path}/versions/{version_id}/bindings"
    rejected = await client.post(
        f"{binding}/daily/query", headers=viewer_headers, json=request_body
    )
    assert rejected.status_code == 403, rejected.text
    preview = await client.post(f"{binding}/daily/query", headers=admin, json=request_body)
    assert preview.status_code == 200, preview.text
    assert [row["values"]["fixture_discount"] for row in preview.json()["rows"]] == [0, 102]
    assert fetch.await_args.kwargs["unit_keys"] == ["A", "B"]

    published = await client.put(
        f"{path}/publish",
        headers=admin,
        json={
            "version_id": version_id,
            "expected_active_id": base,
            "expected_revision": saved["revision"],
            "expected_generation": generation,
            "operation_id": "publish-discount-lab",
        },
    )
    assert published.status_code == 200, published.text
    assert published.json()["config"]["chapters"][0]["components"][1]["id"] == "rank"
    manifest = await client.get(f"{DESIGN}/manifest", headers=viewer_headers)
    assert any(
        tab["active_version_id"] == version_id and not tab["can_edit"]
        for tab in manifest.json()["tabs"]
    )
    request_body.update(
        mode="published", filters={"date": "2026-11-02", "site": visible.department_id}
    )
    reported = await client.post(
        f"{binding}/details/query", headers=viewer_headers, json=request_body
    )
    assert reported.status_code == 200, reported.text
    assert [(row["name"], row["values"]) for row in reported.json()["rows"]] == [
        ("Station A", {"fixture_discount": 12})
    ]
    assert fetch.await_args.kwargs["unit_keys"] == ["A"]
    request_body["filters"]["site"] = hidden.department_id
    denied = await client.post(
        f"{binding}/details/query", headers=viewer_headers, json=request_body
    )
    assert denied.status_code == 403, denied.text
