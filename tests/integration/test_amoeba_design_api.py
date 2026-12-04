"""HTTP behavior of independently versioned V3 dashboard designs."""

from __future__ import annotations

from pathlib import Path

import pytest

from tests.support.app import octop_client, write_octop_config
from tests.support.auth import TEST_PASSWORD, auth_header, bootstrap_admin, create_user

ROOT = "/api/amoeba/design"
FRAME = {"title": "经营驾驶舱", "accent": "#c8102e", "density": "compact"}
FINANCE = {"template": "finance", "heading": "折扣", "metrics": [], "blocks": ["discounts"]}


@pytest.mark.parametrize("entry", ["legacy", "design"])
async def test_dashboard_entry_uses_deployment_config_and_requires_view(
    tmp_octop_home: Path, monkeypatch: pytest.MonkeyPatch, entry: str
) -> None:
    monkeypatch.delenv("OCTOP_AMOEBA_DESIGN_ENTRY", raising=False)
    if entry == "design":
        write_octop_config(tmp_octop_home, amoeba_design_entry="design")
    async with octop_client(tmp_octop_home) as (client, _):
        await bootstrap_admin(client, tmp_octop_home)
        admin = await auth_header(client, username="admin")
        viewer = await create_user(client, admin, username="boardviewer", permissions=["amoeba"])
        nonviewer = await create_user(client, admin, username="blockedviewer", permissions=[])
        path = f"{ROOT}/entry"
        assert (await client.get(path)).status_code == 401
        assert (await client.get(path, headers=nonviewer)).status_code == 403
        allowed = await client.get(path, headers=viewer)
        assert allowed.status_code == 200
        assert allowed.json() == {"entry": entry}
        assert "no-store" in allowed.headers["cache-control"]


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

    async def publish(target, version, expected, rollback=False):
        return await client.put(
            f"{ROOT}/targets/{target}/publish",
            headers=admin,
            json={"version_id": version, "expected_active_id": expected, "rollback": rollback},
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
    assert (await publish("frame", old_frame, draft_frame, rollback=True)).status_code == 200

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
    assert revised == {**draft, "config": {**draft["config"], "heading": "New layout"}}
    assert (await client.patch(update_path, headers=admin, json=request)).status_code == 409
    publish_path = f"{ROOT}/targets/finance/publish"
    publication = {
        "version_id": draft["id"],
        "expected_active_id": "v3-finance",
        "expected_config": draft["config"],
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
        publish_path, headers=author, json={**publish, "expected_config": edited.json()["config"]}
    )
    assert published.status_code == 200, published.text
    restored = await client.put(
        publish_path,
        headers=peer,
        json={"version_id": base, "expected_active_id": draft["id"], "rollback": True},
    )
    assert restored.status_code == 200, restored.text
    history = (await client.get(path, headers=peer)).json()
    assert {version["id"] for version in history["versions"] if version["published"]} == {
        base,
        draft["id"],
    }
    assert (await client.get(draft_path, headers=peer)).json() == published.json()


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

    created = await client.post(f"{ROOT}/tabs", headers=manager, json={"name": " 新业务 "})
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
    assert tab["grants"] == {"role_ids": ["user"], "user_ids": [editor_id], "department_ids": []}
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
    assert f"{ROOT}/static-boards/{{board_id}}" not in spec["paths"]
    for route, model in [
        ("manifest", "DesignManifestResponse"),
        ("targets/{target_id}/versions", "DesignHistoryResponse"),
    ]:
        endpoint = spec["paths"][f"{ROOT}/{route}"]["get"]
        assert endpoint["summary"]
        assert endpoint["responses"]["200"]["content"]["application/json"]["schema"] == {
            "$ref": f"#/components/schemas/{model}"
        }
