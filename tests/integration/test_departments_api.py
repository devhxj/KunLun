import json

from tests.support.auth import TEST_PASSWORD, bearer, login

DEPARTMENTS = "/api/departments"


async def test_drag_reorders_siblings_and_moves_subtree_atomically(env_admin_client):
    client, auth = env_admin_client

    async def create(name, parent=None):
        response = await client.post(
            DEPARTMENTS, headers=auth, json={"name": name, "parent_id": parent}
        )
        assert response.status_code == 201
        return response.json()["department_id"]

    async def children(parent):
        rows = (await client.get(DEPARTMENTS, headers=auth)).json()
        return [row["department_id"] for row in rows if row["parent_id"] == parent]

    async def move(node, old, new, target, position):
        return await client.patch(
            f"{DEPARTMENTS}/{node}/position",
            headers=auth,
            json={
                "source_parent_id": old,
                "parent_id": new,
                "target_id": target,
                "position": position,
            },
        )

    hubei = await create("湖北")
    wuhan = await create("武汉", hubei)
    yichang = await create("宜昌", hubei)
    area = await create("片区", wuhan)
    station = await create("站点", area)
    other = await create("另一片区", yichang)
    pp = f"{DEPARTMENTS}/{station}/profile"
    assert (
        await client.put(
            pp,
            headers=auth,
            json={"name": "站点", "data_level": "station", "details": {"code_path": "[external]/"}},
        )
    ).status_code == 200

    assert (await move(yichang, hubei, hubei, wuhan, "before")).status_code == 204
    assert await children(hubei) == [yichang, wuhan]
    assert (await move(yichang, hubei, hubei, wuhan, "after")).status_code == 204
    assert await children(hubei) == [wuhan, yichang]
    assert (await move(area, wuhan, yichang, yichang, "inside")).status_code == 204
    assert await children(wuhan) == []
    assert await children(yichang) == [other, area]
    profile = (await client.get(pp, headers=auth)).json()
    assert profile["name_path"] == "[湖北]/[宜昌]/[片区]/[站点]/"
    assert profile["id_path"] == f"[{hubei}]/[{yichang}]/[{area}]/[{station}]/"
    assert profile["details"]["code_path"] == "[external]/"
    assert profile["data_level"] == "station"
    # A stale same-parent reorder and a cycle must not move anything.
    for result in [
        await move(area, wuhan, wuhan, wuhan, "inside"),
        await move(wuhan, hubei, hubei, area, "after"),
        await move(yichang, hubei, station, station, "inside"),
    ]:
        assert result.status_code == 409
        assert result.json()["error"]["code"] == "DEPARTMENT_MOVE_CONFLICT"
    assert (await client.get(pp, headers=auth)).json() == profile
    assert await children(yichang) == [other, area]
    assert (await move(area, yichang, None, hubei, "before")).status_code == 204
    assert await children(None) == [area, hubei]
    assert (await client.get(pp, headers=auth)).json()["id_path"] == f"[{area}]/[{station}]/"


async def test_department_tree_crud(env_admin_client):
    client, auth = env_admin_client
    assert (await client.get(DEPARTMENTS, headers=auth)).json() == []

    root = await client.post(DEPARTMENTS, headers=auth, json={"name": "  总部  "})
    assert root.status_code == 201, root.text
    root_id = root.json()["department_id"]
    assert root_id == 10000
    assert root.json() == {
        "department_id": root_id,
        "parent_id": None,
        "name": "总部",
        "data_level": None,
        "is_jiaguan": False,
    }

    child = await client.post(
        DEPARTMENTS, headers=auth, json={"name": "工程部", "parent_id": root_id}
    )
    assert child.status_code == 201, child.text
    child_path = f"{DEPARTMENTS}/{child.json()['department_id']}"
    root_path = f"{DEPARTMENTS}/{root_id}"
    assert child.json()["parent_id"] == root_id

    renamed = await client.patch(child_path, headers=auth, json={"name": "研发部"})
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["name"] == "研发部"
    assert renamed.json()["parent_id"] == root_id
    assert (await client.get(DEPARTMENTS, headers=auth)).json() == [root.json(), renamed.json()]
    child_id = child.json()["department_id"]
    renamed_root = await client.patch(root_path, headers=auth, json={"name": "湖北销售"})
    assert renamed_root.status_code == 200, renamed_root.text
    profile = (await client.get(f"{child_path}/profile", headers=auth)).json()
    assert profile["id_path"] == f"[{root_id}]/[{child_id}]/"
    assert profile["name_path"] == "[湖北销售]/[研发部]/"

    blocked = await client.delete(root_path, headers=auth)
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["error"]["code"] == "DEPARTMENT_HAS_CHILDREN"
    assert (await client.delete(child_path, headers=auth)).status_code == 204
    assert (await client.delete(root_path, headers=auth)).status_code == 204
    assert (await client.delete(root_path, headers=auth)).status_code == 404
    missing_parent = await client.post(
        DEPARTMENTS, headers=auth, json={"name": "研发部", "parent_id": root_id}
    )
    assert missing_parent.status_code == 404, missing_parent.text


async def test_department_management_requires_admin(env_admin_client):
    client, auth = env_admin_client
    assert (await client.get(DEPARTMENTS)).status_code == 401
    user = await client.post(
        "/api/users",
        headers=auth,
        json={"username": "orgmember", "password": TEST_PASSWORD, "role": "user"},
    )
    assert user.status_code == 201, user.text
    member_auth = bearer(await login(client, username="orgmember", password=TEST_PASSWORD))
    assert (await client.get(DEPARTMENTS, headers=member_auth)).status_code == 403
    move = {"source_parent_id": None, "parent_id": None, "target_id": 10001, "position": "after"}
    assert (
        await client.patch(f"{DEPARTMENTS}/10000/position", headers=member_auth, json=move)
    ).status_code == 403
    accounts = f"{DEPARTMENTS}/10000/accounts"
    assert (await client.get(accounts, headers=member_auth)).status_code == 403
    for method in ("PUT", "DELETE"):
        assert (
            await client.request(method, f"{accounts}/1", headers=member_auth)
        ).status_code == 403
    forbidden = await client.patch(
        f"{DEPARTMENTS}/10000/data-level", headers=member_auth, json={"data_level": "branch"}
    )
    assert forbidden.status_code == 403
    assert (
        await client.patch(
            f"{DEPARTMENTS}/10000/jiaguan", headers=member_auth, json={"is_jiaguan": True}
        )
    ).status_code == 403
    response = await client.post(DEPARTMENTS, headers=member_auth, json={"name": "总部"})
    assert response.status_code == 403
    blank = await client.post(DEPARTMENTS, headers=auth, json={"name": "   "})
    assert blank.status_code == 422, blank.text


async def test_department_profile_round_trip(env):
    client, server, auth = env
    first = await client.post(DEPARTMENTS, headers=auth, json={"name": "总部"})
    second = await client.post(DEPARTMENTS, headers=auth, json={"name": "分部"})
    first_id = first.json()["department_id"]
    second_id = second.json()["department_id"]
    path = f"{DEPARTMENTS}/{second_id}/profile"

    initial = await client.get(path, headers=auth)
    assert initial.status_code == 200
    assert initial.json()["updated_at"] is None
    assert initial.json()["details"]["enabled"] is True
    assert initial.json()["details"]["source_station_id"] is None
    assert initial.json()["data_level"] is None
    repo = server.services.repos.department_repo
    repo.save_profile(second_id, "分部", None, '{"amoeba_unit_key":"branch-1"}')

    details = {
        "full_name": "分部全称",
        "enabled": False,
        "effective_date": "2024-01-01",
        "code_path": "[532]/[900]/",
        "city_company_code": "0056341",
        "city_company_name": "武汉分公司",
        "area_code": "009",
        "area_name": "汉阳片区",
        "site_code": "010",
        "site_name": "江银站",
        "source_station_record_id": "0000123",
        "source_station_id": "9007199254740993",
        "source_station_updated_at": "2026-11-13 11:04:04.123456",
        "virtual_site": False,
        "business_type_code": "0",
        "service_items": "普通站（10）、便利店（20）",
        "contact_phone": "01234567890",
    }
    saved = await client.put(
        path,
        headers=auth,
        json={"name": "新的简称", "sort_order": 0, "data_level": "branch", "details": details},
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["updated_at"].endswith("Z")
    assert saved.json()["sort_order"] == 0
    assert saved.json()["data_level"] == "branch"
    assert saved.json()["name_path"] == "[新的简称]/"
    assert all(saved.json()["details"][key] == value for key, value in details.items())
    assert (await client.get(path, headers=auth)).json() == saved.json()
    profile = repo.get_profile(second_id)[1]
    assert json.loads(profile.details_json)["amoeba_unit_key"] == "branch-1"
    with server.services.repos.db.connect() as conn:
        row = conn.execute(
            "SELECT data_level, city_company_code, city_company_name, area_code, area_name, "
            "site_code, site_name FROM departments WHERE id = ?",
            (second_id,),
        ).fetchone()
        raw = conn.execute(
            "SELECT details_json FROM department_profiles WHERE department_id = ?", (second_id,)
        ).fetchone()[0]
    assert row["data_level"] == "branch"
    for key in row.keys()[1:]:
        assert row[key] == details[key]
        assert key not in json.loads(raw)

    invalid = await client.put(
        path,
        headers=auth,
        json={"name": "新的简称", "data_level": "office", "details": details},
    )
    assert invalid.status_code == 422, invalid.text
    assert (await client.get(path, headers=auth)).json() == saved.json()

    legacy_save = await client.put(
        path, headers=auth, json={"name": "新的简称", "sort_order": 0, "details": details}
    )
    assert legacy_save.status_code == 200, legacy_save.text
    assert legacy_save.json()["data_level"] == "branch"

    cleared = await client.put(
        path,
        headers=auth,
        json={
            "name": "新的简称",
            "sort_order": 0,
            "data_level": None,
            "details": {**details, "area_code": None},
        },
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["data_level"] is None
    assert cleared.json()["details"]["area_code"] is None
    assert (await client.get(path, headers=auth)).json() == cleared.json()

    rows = (await client.get(DEPARTMENTS, headers=auth)).json()
    assert [row["department_id"] for row in rows] == [second_id, first_id]
    assert rows[0]["name"] == "新的简称"
    assert (await client.delete(f"{DEPARTMENTS}/{second_id}", headers=auth)).status_code == 204
    assert (await client.get(path, headers=auth)).status_code == 404


async def test_jiaguan_flag_marks_and_unmarks_only_selected_department(env_admin_client):
    client, auth = env_admin_client
    root = await client.post(DEPARTMENTS, headers=auth, json={"name": "总部"})
    assert root.status_code == 201
    root_id = root.json()["department_id"]
    child = await client.post(
        DEPARTMENTS, headers=auth, json={"name": "分公司", "parent_id": root_id}
    )
    assert child.status_code == 201
    child_id = child.json()["department_id"]
    root_path = f"{DEPARTMENTS}/{root_id}"

    async def flags():
        response = await client.get(DEPARTMENTS, headers=auth)
        assert response.status_code == 200
        return {row["department_id"]: row["is_jiaguan"] for row in response.json()}

    assert await flags() == {root_id: False, child_id: False}
    assert (
        await client.patch(f"{root_path}/jiaguan", headers=auth, json={"is_jiaguan": True})
    ).status_code == 204
    assert await flags() == {root_id: True, child_id: False}
    profile = await client.get(f"{root_path}/profile", headers=auth)
    assert profile.json()["is_jiaguan"] is True
    saved = await client.put(
        f"{root_path}/profile", headers=auth, json={"name": "新总部", "details": {}}
    )
    assert saved.status_code == 200
    assert saved.json()["is_jiaguan"] is True
    assert (
        await client.patch(f"{root_path}/jiaguan", headers=auth, json={"is_jiaguan": None})
    ).status_code == 422
    assert (
        await client.patch(f"{root_path}/jiaguan", headers=auth, json={"is_jiaguan": False})
    ).status_code == 204
    assert await flags() == {root_id: False, child_id: False}
    assert (
        await client.patch(f"{DEPARTMENTS}/20000/jiaguan", headers=auth, json={"is_jiaguan": True})
    ).status_code == 404


async def test_set_department_data_level_updates_only_selected_department(env_admin_client):
    client, auth = env_admin_client
    root = await client.post(DEPARTMENTS, headers=auth, json={"name": "湖北销售"})
    root_id = root.json()["department_id"]
    child = await client.post(
        DEPARTMENTS, headers=auth, json={"name": "武汉分公司", "parent_id": root_id}
    )
    child_id = child.json()["department_id"]
    path = f"{DEPARTMENTS}/{root_id}"
    child_profile = f"{DEPARTMENTS}/{child_id}/profile"
    before = (await client.get(child_profile, headers=auth)).json()
    response = await client.patch(
        f"{path}/data-level", headers=auth, json={"data_level": "province"}
    )
    assert response.status_code == 204, response.text
    assert (await client.get(f"{path}/profile", headers=auth)).json()["data_level"] == "province"
    rows = (await client.get(DEPARTMENTS, headers=auth)).json()
    assert {row["department_id"]: row["data_level"] for row in rows} == {
        root_id: "province",
        child_id: None,
    }
    assert (await client.get(child_profile, headers=auth)).json() == before
    renamed = await client.patch(path, headers=auth, json={"name": "湖北省公司"})
    assert renamed.json()["data_level"] == "province"
    invalid = await client.patch(f"{path}/data-level", headers=auth, json={"data_level": "office"})
    assert invalid.status_code == 422, invalid.text
    response = await client.patch(f"{path}/data-level", headers=auth, json={"data_level": None})
    assert response.status_code == 204, response.text
    assert (await client.get(f"{path}/profile", headers=auth)).json()["data_level"] is None
    rows = (await client.get(DEPARTMENTS, headers=auth)).json()
    assert {row["department_id"]: row["data_level"] for row in rows} == {
        root_id: None,
        child_id: None,
    }
    missing = await client.patch(
        f"{DEPARTMENTS}/20000/data-level", headers=auth, json={"data_level": "area"}
    )
    assert missing.status_code == 404, missing.text


async def test_terminal_level_round_trips_under_a_station(env_admin_client):
    client, auth = env_admin_client
    station = (await client.post(DEPARTMENTS, headers=auth, json={"name": "示范站"})).json()
    station_id = station["department_id"]
    assert (
        await client.patch(
            f"{DEPARTMENTS}/{station_id}/data-level", headers=auth, json={"data_level": "station"}
        )
    ).status_code == 204
    device = (
        await client.post(
            DEPARTMENTS, headers=auth, json={"name": "一号充电桩", "parent_id": station_id}
        )
    ).json()
    path = f"{DEPARTMENTS}/{device['department_id']}"
    assert (
        await client.patch(f"{path}/data-level", headers=auth, json={"data_level": "terminal"})
    ).status_code == 204
    profile = (await client.get(f"{path}/profile", headers=auth)).json()
    assert profile["data_level"] == "terminal"
    assert profile["parent_id"] == station_id
    saved = await client.put(
        f"{path}/profile",
        headers=auth,
        json={"name": "一号快充桩", "data_level": "terminal", "details": {}},
    )
    assert saved.status_code == 200, saved.text
    rows = (await client.get(DEPARTMENTS, headers=auth)).json()
    assert [(row["name"], row["data_level"]) for row in rows] == [
        ("示范站", "station"),
        ("一号快充桩", "terminal"),
    ]


async def test_create_user_with_multiple_department_memberships(env_admin_client):
    client, auth = env_admin_client
    parent = await client.post(DEPARTMENTS, headers=auth, json={"name": "分公司"})
    assert parent.status_code == 201, parent.text
    parent_id = parent.json()["department_id"]
    child = await client.post(
        DEPARTMENTS, headers=auth, json={"name": "片区", "parent_id": parent_id}
    )
    assert child.status_code == 201, child.text
    child_id = child.json()["department_id"]
    account = {
        "username": "multi-department-user",
        "password": TEST_PASSWORD,
        "role": "user",
    }
    rejected = await client.post(
        "/api/users",
        headers=auth,
        json={**account, "department_ids": [parent_id, 2147483647]},
    )
    assert rejected.status_code == 404, rejected.text
    rows = await client.get(f"{DEPARTMENTS}/{parent_id}/accounts", headers=auth)
    assert rows.status_code == 200, rows.text
    assert all(row["username"] != account["username"] for row in rows.json())

    created = await client.post(
        "/api/users",
        headers=auth,
        json={**account, "department_ids": [parent_id, child_id, parent_id]},
    )
    assert created.status_code == 201, created.text
    user_id = created.json()["id"]
    bindings = await client.get("/api/amoeba/bindings", headers=auth, params={"user_id": user_id})
    assert bindings.status_code == 200, bindings.text
    assert bindings.json()["department_ids"] == [parent_id, child_id]
    for department_id in (parent_id, child_id):
        rows = await client.get(f"{DEPARTMENTS}/{department_id}/accounts", headers=auth)
        assert rows.status_code == 200, rows.text
        assert [row["assigned"] for row in rows.json() if row["id"] == user_id] == [True]


async def test_only_admin_can_assign_departments_when_creating_user(env_admin_client):
    client, auth = env_admin_client
    department = await client.post(DEPARTMENTS, headers=auth, json={"name": "分公司"})
    assert department.status_code == 201, department.text
    department_id = department.json()["department_id"]
    manager = await client.post(
        "/api/users",
        headers=auth,
        json={"username": "user-manager", "password": TEST_PASSWORD, "permissions": ["users"]},
    )
    assert manager.status_code == 201, manager.text
    manager_auth = bearer(await login(client, username="user-manager", password=TEST_PASSWORD))
    account = {"username": "unassigned-user", "password": TEST_PASSWORD, "permissions": []}
    rejected = await client.post(
        "/api/users",
        headers=manager_auth,
        json={**account, "department_ids": [department_id]},
    )
    assert rejected.status_code == 403, rejected.text
    created = await client.post("/api/users", headers=manager_auth, json=account)
    assert created.status_code == 201, created.text
    rows = await client.get(f"{DEPARTMENTS}/{department_id}/accounts", headers=auth)
    assert rows.status_code == 200, rows.text
    assert [row["assigned"] for row in rows.json() if row["id"] == created.json()["id"]] == [False]


async def test_department_accounts_share_bindings_and_preserve_other_memberships(env_admin_client):
    client, auth = env_admin_client
    account = await client.post(
        "/api/users",
        headers=auth,
        json={
            "username": "station-member",
            "display_name": "站点用户",
            "password": TEST_PASSWORD,
            "role": "user",
            "create_default_expert": False,
        },
    )
    assert account.status_code == 201, account.text
    uid = account.json()["id"]
    parent = (await client.post(DEPARTMENTS, headers=auth, json={"name": "分公司"})).json()[
        "department_id"
    ]
    child = (
        await client.post(DEPARTMENTS, headers=auth, json={"name": "站点", "parent_id": parent})
    ).json()["department_id"]
    members = f"{DEPARTMENTS}/{child}/accounts"
    binding = "/api/amoeba/bindings"
    existing = await client.put(
        binding, headers=auth, json={"user_id": uid, "department_ids": [parent]}
    )
    assert existing.status_code == 200, existing.text

    async def member():
        rows = (await client.get(members, headers=auth)).json()
        return next(row for row in rows if row["id"] == uid)

    assert await member() == {
        "id": uid,
        "username": "station-member",
        "display_name": "站点用户",
        "disabled": False,
        "assigned": False,
    }
    for _ in range(2):
        assert (await client.put(f"{members}/{uid}", headers=auth)).status_code == 204
    assert (await member())["assigned"] is True
    assert (await client.get(binding, headers=auth, params={"user_id": uid})).json()[
        "department_ids"
    ] == [parent, child]
    for _ in range(2):
        assert (await client.delete(f"{members}/{uid}", headers=auth)).status_code == 204
    assert (await member())["assigned"] is False
    assert (await client.get(binding, headers=auth, params={"user_id": uid})).json()[
        "department_ids"
    ] == [parent]
    assert (await client.put(f"{members}/2147483647", headers=auth)).status_code == 404
    assert (await client.get(f"{DEPARTMENTS}/2147483647/accounts", headers=auth)).status_code == 404
