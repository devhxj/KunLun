"""Target isolation and workspace submissions for design experts."""

from __future__ import annotations

import json

from tests.support.auth import create_user
from tests.support.http import chat_ws_path, ws_connect

DESIGN = "/api/amoeba/design"
TARGETS = f"{DESIGN}/targets"


async def test_tab_expert_chat_checks_draft_before_dispatch_on_each_message(
    env_with_provider, monkeypatch
) -> None:
    client, server, admin = env_with_provider
    finance = f"{TARGETS}/finance"
    agent = await client.post(f"{finance}/expert", headers=admin)
    assert agent.status_code == 200, agent.text
    agent_id = agent.json()["agent_id"]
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
    second = await client.post(f"{finance}/versions", headers=admin, json=body)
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
        assert len(dispatched) == 1


async def test_design_expert_draft_stays_bound_to_its_target_and_owner(env_with_provider) -> None:
    client, server, admin = env_with_provider
    editor = await create_user(client, admin, username="financeeditor", permissions=["amoeba"])
    owner = server.user_manager.get("financeeditor")
    grant = f"{DESIGN}/tabs/finance/grants"
    granted = await client.put(grant, headers=admin, json={"role_ids": [], "user_ids": [owner.id]})
    assert granted.status_code in (200, 204), granted.text
    response = await client.post(f"{TARGETS}/finance/expert", headers=editor)
    assert response.status_code == 200, response.text
    agent_id = response.json()["agent_id"]
    assert (
        await client.post(f"{TARGETS}/finance/expert", headers=editor)
    ).json() == response.json()
    assert (await client.post(f"{TARGETS}/oil/expert", headers=editor)).status_code == 403

    registry = server.app_runtime.agent_registry
    agent = registry.get_agent(agent_id)
    assert agent.config.mcp_server_configs == {}
    assert {"execute", "cronjob_create", "browser_use"} <= agent.config.tools_disabled
    assert "write_file" not in agent.config.tools_disabled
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
            "blocks": ["discounts"],
            "chartStyle": "table",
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
    crossed = await client.post(endpoint, headers=admin, json={"agent_id": frame_id, "path": path})
    assert crossed.status_code == 404, crossed.text
    submission = {"agent_id": agent_id, "path": path}
    assert (await client.post(endpoint, headers=admin, json=submission)).status_code == 403
    submitted = await client.post(endpoint, headers=editor, json=submission)
    assert submitted.status_code == 201, submitted.text
    draft = submitted.json()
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
    update = {**submission, "draft_id": draft["id"], "expected_config": draft["config"]}
    assert (
        await client.post(endpoint, headers=editor, json={**submission, "draft_id": draft["id"]})
    ).status_code == 422
    crossed_draft = await client.post(
        endpoint, headers=editor, json={**update, "draft_id": "v3-oil"}
    )
    assert crossed_draft.status_code == 404, crossed_draft.text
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
    assert crossed_author.status_code == 404, crossed_author.text
    read_private = await client.get(
        f"{TARGETS}/finance/versions/{private_draft['id']}", headers=admin
    )
    assert read_private.json() == private_draft
    replaced = await client.post(endpoint, headers=editor, json=update)
    assert replaced.status_code == 201, replaced.text
    revised = {**draft, "config": revised_config}
    assert replaced.json() == revised
    assert (await client.post(endpoint, headers=editor, json=update)).status_code == 409
    history = await client.get(f"{TARGETS}/finance/versions", headers=editor)
    assert [version for version in history.json()["versions"] if not version["published"]] == [
        revised
    ]

    revoked = await client.put(grant, headers=admin, json={"role_ids": [], "user_ids": []})
    assert revoked.status_code in (200, 204), revoked.text
    assert (await client.post(endpoint, headers=editor, json=submission)).status_code == 403
    assert (await client.post(endpoint, headers=editor, json=update)).status_code == 403
    assert (await client.get(threads, headers=editor)).status_code == 403
