"""HTTP behavior of versioned three-level dashboards."""

from __future__ import annotations

import json
from asyncio import gather
from hashlib import sha256
from pathlib import Path

import pytest

from octop.infra.agents.experts.amoeba_maintainer import (
    AMOEBA_BOARD_MAINTAINER_TEMPLATE,
    amoeba_board_maintainer_id,
)
from octop.infra.amoeba.board_versions import seed_bundled_boards
from tests.support.app import octop_client, write_octop_config
from tests.support.auth import TEST_PASSWORD, bearer, bootstrap_admin, create_user, login

VERSIONS = "/api/amoeba/board-versions"
ACTIVE = f"{VERSIONS}/active"
MAINTENANCE = f"{VERSIONS}/maintenance-expert"
SOURCE = "export default function Board() { return <main>看板</main>; }\n"
CREATE = {"name": "Quarterly board", "sdk_version": 1, "source": SOURCE}


async def test_board_version_lifecycle_and_audit(env) -> None:
    client, server, admin = env
    assert (await client.get(ACTIVE)).status_code == 401
    builtin = await client.get(ACTIVE, headers=admin)
    assert builtin.status_code == 200
    assert builtin.json() == {"version": None}
    assert "no-cache" in builtin.headers["cache-control"]

    reader = await client.post(
        "/api/users",
        headers=admin,
        json={"username": "boardreader", "password": TEST_PASSWORD, "role": "user"},
    )
    assert reader.status_code == 201, reader.text
    reader_auth = bearer(await login(client, username="boardreader"))
    assert (await client.get(ACTIVE, headers=reader_auth)).json() == {"version": None}

    bundled = (await client.get(VERSIONS, headers=admin)).json()["versions"]
    assert {version["name"] for version in bundled} == {
        "V2 · 四级经营看板（日期区间版）",
        "V3 · 经营驾驶舱",
    }
    created = await client.post(VERSIONS, headers=admin, json=CREATE)
    assert created.status_code == 201, created.text
    version = created.json()
    version_id = version["id"]
    digest = sha256(SOURCE.encode("utf-8")).hexdigest()
    assert version["source_sha256"] == digest
    assert version["source"] == SOURCE
    assert version["created_by"] == server.user_manager.get("admin").id
    assert version["archived"] is False
    path = f"{VERSIONS}/{version_id}"
    assert (await client.get(path, headers=admin)).json() == version
    listing = (await client.get(VERSIONS, headers=admin)).json()
    assert listing == {
        "versions": [{key: value for key, value in version.items() if key != "source"}, *bundled],
        "active_id": None,
    }
    for method, url, body in [
        ("GET", VERSIONS, None),
        ("GET", path, None),
        ("POST", VERSIONS, CREATE),
        ("PATCH", path, {"archived": True}),
        ("PUT", ACTIVE, {"version_id": version_id}),
        ("POST", MAINTENANCE, None),
    ]:
        denied = await client.request(method, url, headers=reader_auth, json=body)
        assert denied.status_code == 403, (method, denied.text)
    assert (await client.get(ACTIVE, headers=reader_auth)).json() == {"version": None}

    published = await client.put(ACTIVE, headers=admin, json={"version_id": version_id})
    assert published.json() == {"version": version}
    assert (await client.get(ACTIVE, headers=reader_auth)).json() == published.json()
    assert (await client.get(VERSIONS, headers=admin)).json()["active_id"] == version_id
    archive = await client.patch(path, headers=admin, json={"archived": True})
    assert archive.status_code == 409
    assert archive.json()["error"]["code"] == "AMOEBA_BOARD_ACTIVE_ARCHIVE"

    denied = await client.patch(
        f"/api/users/{reader.json()['id']}", headers=admin, json={"permissions": []}
    )
    assert denied.status_code == 200, denied.text
    assert (await client.get(ACTIVE, headers=reader_auth)).status_code == 403
    rolled_back = await client.put(ACTIVE, headers=admin, json={"version_id": None})
    assert rolled_back.json() == {"version": None}
    assert (await client.get(ACTIVE, headers=admin)).json() == {"version": None}
    assert (await client.get(VERSIONS, headers=admin)).json()["active_id"] is None

    updated = await client.patch(
        path, headers=admin, json={"name": "Archived board", "note": "Retired", "archived": True}
    )
    assert updated.json() == {
        **listing["versions"][0],
        "name": "Archived board",
        "note": "Retired",
        "archived": True,
    }
    assert (await client.get(path, headers=admin)).json() == {**updated.json(), "source": SOURCE}
    archived_publish = await client.put(ACTIVE, headers=admin, json={"version_id": version_id})
    assert archived_publish.status_code == 409
    assert archived_publish.json()["error"]["code"] == "AMOEBA_BOARD_ARCHIVED_PUBLISH"

    audit = server.services.repos.audit_repo
    event = audit.query(action="amoeba.board_version.publish")[0]
    assert event.actor == "admin"
    assert event.target == version_id
    assert json.loads(event.payload) == {
        "source_sha256": digest,
        "version_id": version_id,
        "active_id": version_id,
        "previous_active_id": None,
    }


@pytest.mark.parametrize(
    ("field", "value", "code"),
    [
        ("name", "   ", "SLASH_BAD_ARGS"),
        ("name", "名" * 81, "SLASH_BAD_ARGS"),
        ("note", "說" * 501, "SLASH_BAD_ARGS"),
        ("source", "\n ", "SLASH_BAD_ARGS"),
        ("sdk_version", 2, "AMOEBA_BOARD_SDK_UNSUPPORTED"),
    ],
)
async def test_board_version_rejects_invalid_drafts(env, field, value, code) -> None:
    client, _, admin = env
    initial = (await client.get(VERSIONS, headers=admin)).json()
    invalid = await client.post(VERSIONS, headers=admin, json={**CREATE, field: value})
    assert invalid.status_code == 400, invalid.text
    assert invalid.json()["error"]["code"] == code
    assert (await client.get(VERSIONS, headers=admin)).json() == initial


@pytest.mark.parametrize(
    ("family", "name"), [("v2", "V2 · 四级经营看板（日期区间版）"), ("v3", "V3 · 经营驾驶舱")]
)
async def test_bundled_preset_preview_publish_and_restore(env, family: str, name: str) -> None:
    client, server, admin = env
    listing = (await client.get(VERSIONS, headers=admin)).json()
    assert listing["active_id"] is None
    [preset] = [version for version in listing["versions"] if version["name"] == name]
    version_id = preset["id"]
    source = (await client.get(f"{VERSIONS}/{version_id}", headers=admin)).json()["source"]
    expected = (
        Path(__file__).resolve().parents[2]
        / "dashboard/src/pages/Amoeba/versions"
        / f"Board{family.upper()}.tsx"
    )
    assert source == expected.read_text(encoding="utf-8")
    assert sha256(source.encode()).hexdigest() == preset["source_sha256"]
    assert version_id == f"{family}-{preset['source_sha256'][:24]}"
    assert (await client.get(ACTIVE, headers=admin)).json() == {"version": None}
    published = await client.put(ACTIVE, headers=admin, json={"version_id": version_id})
    assert published.json()["version"]["source"] == source
    repo = server.services.repos.amoeba_board_version_repo
    seed_bundled_boards(repo)
    assert (await client.get(ACTIVE, headers=admin)).json() == published.json()
    assert (await client.put(ACTIVE, headers=admin, json={"version_id": None})).json() == {
        "version": None
    }
    await client.patch(f"{VERSIONS}/{version_id}", headers=admin, json={"archived": True})
    seed_bundled_boards(repo)
    assert (await client.get(VERSIONS, headers=admin)).json() == {
        "versions": [{**v, "archived": True} if v == preset else v for v in listing["versions"]],
        "active_id": None,
    }


async def test_board_version_utf8_limit_and_source_immutability(env) -> None:
    client, _, admin = env
    limit = 2_097_152
    draft = SOURCE + "// " + "é" * ((limit - len(SOURCE.encode("utf-8")) - 3) // 2)
    draft += " " * (limit - len(draft.encode("utf-8")))
    assert len(draft.encode("utf-8")) == limit
    too_large = await client.post(VERSIONS, headers=admin, json={**CREATE, "source": draft + "é"})
    assert too_large.status_code == 400
    assert too_large.json()["error"]["details"]["max_bytes"] == limit
    created = await client.post(VERSIONS, headers=admin, json={**CREATE, "source": draft})
    assert created.status_code == 201
    version = created.json()
    assert version["source"] == draft
    path = f"{VERSIONS}/{version['id']}"
    patch = await client.patch(path, headers=admin, json={"source": SOURCE})
    assert patch.status_code == 422
    assert (await client.get(path, headers=admin)).json() == version


async def test_granted_board_editor_can_manage_versions_until_revoked(env_with_provider) -> None:
    client, server, admin = env_with_provider
    editor = await create_user(client, admin, username="boardeditor", permissions=["amoeba_edit"])
    owner = server.user_manager.get("boardeditor")
    assert set((await client.get("/api/auth/me", headers=editor)).json()["permissions"]) == {
        "amoeba",
        "amoeba_edit",
    }
    assert (await client.get(ACTIVE, headers=editor)).status_code == 200
    assert (await client.get("/api/amoeba/hierarchy", headers=editor)).status_code == 200
    assert (await client.get("/api/amoeba/source", headers=editor)).status_code == 403
    expert = await client.post(MAINTENANCE, headers=editor)
    assert expert.status_code == 200, expert.text
    assert expert.json()["agent_id"] == amoeba_board_maintainer_id(owner.id)
    assert (await client.get(VERSIONS, headers=editor)).status_code == 200
    created = await client.post(VERSIONS, headers=editor, json=CREATE)
    assert created.status_code == 201, created.text
    version = created.json()
    assert version["created_by"] == owner.id
    path = f"{VERSIONS}/{version['id']}"
    assert (await client.get(path, headers=editor)).json() == version
    published = await client.put(ACTIVE, headers=editor, json={"version_id": version["id"]})
    assert published.json() == {"version": version}
    assert (await client.patch(path, headers=editor, json={"name": "Revised"})).json()[
        "name"
    ] == "Revised"
    assert (await client.put(ACTIVE, headers=editor, json={"version_id": None})).status_code == 200
    assert (await client.patch(path, headers=editor, json={"archived": True})).json()["archived"]
    revoked = await client.patch(
        f"/api/users/{owner.id}", headers=admin, json={"permissions": ["amoeba"]}
    )
    assert revoked.status_code == 200
    assert (await client.get(ACTIVE, headers=editor)).status_code == 200
    assert (await client.get(VERSIONS, headers=editor)).status_code == 403
    assert (await client.put(ACTIVE, headers=editor, json={"version_id": None})).status_code == 403
    assert (await client.post(MAINTENANCE, headers=editor)).status_code == 403


async def test_board_version_missing_ids(env) -> None:
    client, _, admin = env
    unknown_id = "01ARZ3NDEKTSV4RRFFQ69G5FAV"
    path = f"{VERSIONS}/{unknown_id}"
    for method, url, body in [
        ("GET", path, None),
        ("PATCH", path, {"name": "Missing"}),
        ("PUT", ACTIVE, {"version_id": unknown_id}),
    ]:
        missing = await client.request(method, url, headers=admin, json=body)
        assert missing.status_code == 404
        assert missing.json()["error"]["code"] == "NOT_FOUND"
    assert (await client.get(ACTIVE, headers=admin)).json() == {"version": None}


async def test_board_version_openapi(tmp_octop_home: Path) -> None:
    write_octop_config(tmp_octop_home, enable_api_docs=True)
    async with octop_client(tmp_octop_home) as (client, _):
        await bootstrap_admin(client, tmp_octop_home)
        docs = await client.get("/api/docs")
        assert docs.status_code == 200 and "/api/openapi.json" in docs.text
        spec = (await client.get("/api/openapi.json")).json()
        active_get = spec["paths"][ACTIVE]["get"]
        assert active_get["summary"] == "Read the published dashboard version"
        assert active_get["responses"]["200"]["content"]["application/json"]["schema"] == {
            "$ref": "#/components/schemas/ActiveBoardVersion"
        }
        assert spec["paths"][MAINTENANCE]["post"]["responses"]["200"]["content"][
            "application/json"
        ]["schema"] == {"$ref": "#/components/schemas/MaintenanceExpert"}


async def test_board_maintenance_expert_provisions_and_reuses_private_instances(
    env_with_provider,
) -> None:
    client, server, admin = env_with_provider
    registry = server.app_runtime.agent_registry
    owner = server.user_manager.get("admin")
    expected_id = amoeba_board_maintainer_id(owner.id)
    assert registry.get_row(expected_id) is None
    reserved = await client.post(
        "/api/agents/from-expert/general-assistant",
        headers=admin,
        json={"agent_id": expected_id, "name": "Impostor"},
    )
    assert reserved.status_code == 400, reserved.text

    template = server.expert_catalog.get(AMOEBA_BOARD_MAINTAINER_TEMPLATE)
    common_name = template.summary.label_zh if owner.locale == "zh" else template.summary.label_en
    duplicate_name = await client.post("/api/agents", headers=admin, json={"name": common_name})
    assert duplicate_name.status_code == 201, duplicate_name.text

    initial = await gather(
        client.post(MAINTENANCE, headers=admin, params={"start": False}),
        client.post(MAINTENANCE, headers=admin, params={"start": False}),
    )
    for response in initial:
        assert response.status_code == 200, response.text
        assert response.json() == {"agent_id": expected_id}
    row = registry.get_row(expected_id)
    assert row.template_name == AMOEBA_BOARD_MAINTAINER_TEMPLATE
    assert row.user_id == owner.id
    assert row.name != common_name
    assert row.last_state == "stopped"
    assert not row.is_shared
    assert json.loads(row.config_json)["backend"] == {"type": "filesystem", "virtual_mode": True}

    started = await client.post(MAINTENANCE, headers=admin)
    assert started.status_code == 200, started.text
    assert started.json() == {"agent_id": expected_id}
    assert registry.get_row(expected_id).last_state == "running"
    assert registry.get_agent(expected_id) is not None
    forbidden = await client.patch(
        f"/api/agents/{expected_id}", headers=admin, json={"visibility": "all"}
    )
    assert forbidden.status_code == 403, forbidden.text

    second = await client.post(
        "/api/users",
        headers=admin,
        json={"username": "admin2", "password": TEST_PASSWORD, "role": "admin"},
    )
    assert second.status_code == 201, second.text
    second_auth = bearer(await login(client, username="admin2"))
    other = await client.post(MAINTENANCE, headers=second_auth, params={"start": False})
    assert other.status_code == 200, other.text
    other_id = other.json()["agent_id"]
    assert other_id != expected_id
    assert registry.get_row(other_id).user_id == second.json()["id"]
