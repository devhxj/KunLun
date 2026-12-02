"""Import stations from a station master export into the departments tree.

The export is the station list of the station management system (the
``s3_station_info_*.json`` shape: one object per station with ``code``,
``city_org_code``, ``region_name``, flags and contact details). Each station
becomes a department whose profile mirrors the record.

Placement
---------
* ``city_org_code`` selects the branch node of this deployment's tree (see
  ``PLANS``); some companies hand their stations to a dedicated company node.
* A physical station goes to the area (片区) that covers its administrative
  district. ``region_name`` is the primary source; when it is missing or only
  says ``市辖区`` the district is inferred from the address, then the name.
* A station whose district has no area — or none at all — goes to the
  branch's default area, so every physical station ends up under an area.
  Exception: a station sitting in another branch's area (a 江汉 branch station
  inside 武汉) hangs directly under its own branch instead of a random area.
* Virtual stations (批零一体站, 网上充值点, …) hang directly under the branch:
  they have no location and would distort area roll-ups.

The default run only prints the plan (``--report`` also writes it as CSV).
Pass ``--apply`` to write. A station whose ``site_code`` already exists in
the tree is skipped. Use ``--backfill`` to fill missing fields on existing
stations, without creating or moving departments. Back up the database before
applying a backfill.

    uv run python -I scripts/import_station_departments.py stations.json \\
        --service-types service_types.json --octop-home ~/.octop [--backfill] [--apply]
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import sqlite3
from collections import Counter, defaultdict
from contextlib import closing
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from octop.api.routers.departments import (
    CreateDepartmentBody,
    DepartmentProfileBody,
    DepartmentProfileDetails,
)
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.departments import DEPARTMENT_BUSINESS_FIELDS, DepartmentRepo

ROOT = ("湖北销售",)
JUNK_VALUES = {"", "0"}

# Districts of the station export: canonical name -> stem used for inference.
DISTRICTS: dict[str, str] = {
    "武昌区": "武昌",
    "江岸区": "江岸",
    "江汉区": "江汉",
    "硚口区": "硚口",
    "汉阳区": "汉阳",
    "洪山区": "洪山",
    "东西湖区": "东西湖",
    "江夏区": "江夏",
    "蔡甸区": "蔡甸",
    "汉南区": "汉南",
    "黄陂区": "黄陂",
    "新洲区": "新洲",
    "青山区": "青山",
    "鄂城区": "鄂城",
    "华容区": "华容",
    "梁子湖区": "梁子湖",
    "咸安区": "咸安",
    "赤壁市": "赤壁",
    "嘉鱼县": "嘉鱼",
    "通山县": "通山",
    "崇阳县": "崇阳",
    "通城县": "通城",
    "黄州区": "黄州",
    "团风县": "团风",
    "黄梅县": "黄梅",
    "武穴市": "武穴",
    "麻城市": "麻城",
    "红安县": "红安",
    "浠水县": "浠水",
    "蕲春县": "蕲春",
    "英山县": "英山",
    "罗田县": "罗田",
    "龙感湖管理区": "龙感湖",
    "大冶市": "大冶",
    "下陆区": "下陆",
    "阳新县": "阳新",
    "西塞山区": "西塞山",
    "铁山区": "铁山",
    "黄石港区": "黄石港",
    "钟祥市": "钟祥",
    "掇刀区": "掇刀",
    "沙洋县": "沙洋",
    "东宝区": "东宝",
    "京山市": "京山",
    "沙市区": "沙市",
    "松滋市": "松滋",
    "荆州区": "荆州",
    "监利市": "监利",
    "洪湖市": "洪湖",
    "公安县": "公安",
    "石首市": "石首",
    "江陵县": "江陵",
    "荆州经济技术开发区": "荆州经济技术开发区",
    "曾都区": "曾都",
    "广水市": "广水",
    "随县": "随县",
    "孝南区": "孝南",
    "安陆市": "安陆",
    "应城市": "应城",
    "大悟县": "大悟",
    "云梦县": "云梦",
    "孝昌县": "孝昌",
    "汉川市": "汉川",
    "襄州区": "襄州",
    "樊城区": "樊城",
    "襄城区": "襄城",
    "南漳县": "南漳",
    "宜城市": "宜城",
    "枣阳市": "枣阳",
    "谷城县": "谷城",
    "老河口市": "老河口",
    "保康县": "保康",
    "当阳市": "当阳",
    "夷陵区": "夷陵",
    "伍家岗区": "伍家岗",
    "猇亭区": "猇亭",
    "枝江市": "枝江",
    "宜都市": "宜都",
    "西陵区": "西陵",
    "远安县": "远安",
    "点军区": "点军",
    "长阳土家族自治县": "长阳",
    "五峰土家族自治县": "五峰",
    "兴山县": "兴山",
    "秭归县": "秭归",
    "仙桃市": "仙桃",
    "天门市": "天门",
    "潜江市": "潜江",
    "茅箭区": "茅箭",
    "张湾区": "张湾",
    "郧阳区": "郧阳",
    "丹江口市": "丹江口",
    "郧西县": "郧西",
    "竹山县": "竹山",
    "竹溪县": "竹溪",
    "房县": "房县",
    "神农架林区": "神农架",
    "恩施市": "恩施",
    "建始县": "建始",
    "利川市": "利川",
    "咸丰县": "咸丰",
    "巴东县": "巴东",
    "宣恩县": "宣恩",
    "鹤峰县": "鹤峰",
}
# Stems that are ordinary words too: only trusted inside a station name.
WEAK_STEMS = {"公安", "荆州"}
# Company / brand prefix of a station name, before the district token.
NAME_PREFIX = re.compile(
    r"^(?:湖北|中石油|中国石油|昆仑网电|武汉)(?:销售)?"
    r"(?:武汉|宜昌|黄冈|荆州|襄阳|襄樊|孝感|黄石|荆门|咸宁|恩施|江汉|十堰|随州|鄂州|高速)?"
)
# Tokens that put a 洪山区 station in the 东湖高新 area rather than 武昌.
EAST_HIGH_TECH = (
    "东湖高新",
    "光谷",
    "九峰",
    "流芳",
    "长咀",
    "左岭",
    "花山",
    "佛祖岭",
    "藏龙岛",
    "高新",
)
HIGHWAY = ("高速", "停车区", "服务区")


@dataclass(frozen=True)
class Plan:
    """Where the stations of one city company go."""

    node: str  # branch (or company) node, as a "/" name path under the root
    container: str = ""  # node holding the areas; empty = the node itself
    fallback: str = ""  # default area for stations without an area of their own
    areas: dict[str, str] = field(default_factory=dict)  # district -> area
    direct: bool = False  # everything hangs off the container / node
    named: str = ""  # stations whose name contains this go to that child node
    existing: dict[str, str] = field(default_factory=dict)  # station no. -> node
    highway: str = ""  # area for stations named after a highway service area


PLANS: dict[str, Plan] = {
    "C001": Plan(
        "武汉分公司",
        "所属加油站",
        "武昌片区",
        named="阳光生活馆",
        areas={
            "武昌区": "武昌片区",
            "江岸区": "汉口片区",
            "江汉区": "汉口片区",
            "硚口区": "汉口片区",
            "汉阳区": "汉阳片区",
            "洪山区": "武昌片区",
            "东西湖区": "东西湖片区",
            "江夏区": "江夏片区",
            "蔡甸区": "汉蔡片区",
            "汉南区": "汉蔡片区",
            "黄陂区": "黄陂片区",
            "新洲区": "新洲片区",
            "青山区": "青山片区",
        },
    ),
    "C002": Plan(  # 鄂州 sits with 黄石 in this tree
        "黄石分公司",
        "所属加油站",
        "鄂城片区",
        areas={"鄂城区": "鄂城片区", "华容区": "鄂城片区", "梁子湖区": "鄂城片区"},
    ),
    "C003": Plan(
        "咸宁分公司",
        "所属加油站",
        "通崇片区（第二党支部）",
        areas={
            "通城县": "通崇片区（第二党支部）",
            "崇阳县": "通崇片区（第二党支部）",
            "赤壁市": "赤壁嘉鱼片区（第三党支部）",
            "嘉鱼县": "赤壁嘉鱼片区（第三党支部）",
        },
    ),
    "C004": Plan(
        "黄冈分公司",
        "所属加油站",
        "黄州团风片区",
        areas={
            "黄州区": "黄州团风片区",
            "团风县": "黄州团风片区",
            "罗田县": "罗田英山片区",
            "英山县": "罗田英山片区",
            "麻城市": "麻城红安片区",
            "红安县": "麻城红安片区",
            "蕲春县": "蕲春浠水片区",
            "浠水县": "蕲春浠水片区",
            "黄梅县": "黄梅片区",
            "龙感湖管理区": "黄梅片区",
            "武穴市": "武穴片区",
        },
    ),
    "C005": Plan(
        "黄石分公司",
        "所属加油站",
        "黄石片区",
        areas={
            "大冶市": "大冶片区",
            "阳新县": "大冶片区",
            "下陆区": "黄石片区",
            "西塞山区": "黄石片区",
            "铁山区": "黄石片区",
            "黄石港区": "黄石片区",
        },
    ),
    "C006": Plan(
        "荆门分公司",
        "所属加油站",
        "荆门片区",
        highway="高速片区",
        areas={
            "掇刀区": "荆门片区",
            "东宝区": "荆门片区",
            "钟祥市": "钟祥片区",
            "沙洋县": "沙洋京山片区",
            "京山市": "沙洋京山片区",
        },
    ),
    "C007": Plan(
        "荆州分公司",
        "所属加油站",
        "荆州片区",
        areas={
            "荆州区": "荆州片区",
            "荆州经济技术开发区": "荆州片区",
            "沙市区": "沙市江陵片区",
            "江陵县": "沙市江陵片区",
            "公安县": "公安石首片区",
            "石首市": "公安石首片区",
            "松滋市": "松滋片区",
            "监利市": "监利片区",
            "洪湖市": "洪湖片区",
        },
    ),
    "C008": Plan(  # 随州 sits with 孝感 in this tree
        "孝感分公司",
        "所属加油站",
        "曾都片区",
        areas={"曾都区": "曾都片区", "广水市": "广水片区", "随县": "随县片区"},
    ),
    "C009": Plan(
        "孝感分公司",
        "所属加油站",
        "孝南国道片区",
        areas={
            "孝南区": "孝南国道片区",
            "安陆市": "安陆云梦片区",
            "云梦县": "安陆云梦片区",
            "大悟县": "大悟孝昌片区",
            "孝昌县": "大悟孝昌片区",
            "汉川市": "汉川应城片区",
            "应城市": "汉川应城片区",
        },
    ),
    "C010": Plan(
        "襄阳分公司",
        "所属加油站",
        "城区片区",
        areas={
            "樊城区": "城区片区",
            "襄城区": "城区片区",
            "襄州区": "襄州片区",
            "宜城市": "宜城片区",
            "老河口市": "老河口片区",
            "谷城县": "老河口片区",
            "枣阳市": "枣阳片区",
            "南漳县": "襄南片区",
            "保康县": "襄南片区",
        },
    ),
    "C011": Plan(
        "宜昌分公司",
        "所属加油站",
        "城区片区",
        areas={
            "西陵区": "城区片区",
            "伍家岗区": "城区片区",
            "猇亭区": "城区片区",
            "点军区": "城区片区",
            "夷陵区": "夷陵片区",
            "远安县": "夷陵片区",
            "兴山县": "夷陵片区",
            "秭归县": "夷陵片区",
            "枝江市": "枝江片区",
            "宜都市": "宜五长片区",
            "长阳土家族自治县": "宜五长片区",
            "五峰土家族自治县": "宜五长片区",
            "当阳市": "当阳片区",
        },
    ),
    "C012": Plan(
        "江汉分公司",
        "加油站",
        "仙桃片区",
        named="阳光生活馆",
        areas={"仙桃市": "仙桃片区", "天门市": "天门片区", "潜江市": "潜江片区"},
    ),
    "C013": Plan(
        "十堰分公司",
        "所属加油站",
        "城东片区",
        areas={
            "茅箭区": "城东片区",
            "张湾区": "城北片区",
            "郧阳区": "直属片区",
            "丹江口市": "直属片区",
            "郧西县": "直属片区",
            "竹山县": "直属片区",
            "竹溪县": "直属片区",
            "房县": "直属片区",
            "神农架林区": "直属片区",
        },
    ),
    "C014": Plan(
        "恩施分公司",
        "所属加油站",
        "恩施片区",
        areas={
            "恩施市": "恩施片区",
            "建始县": "建始巴东片区",
            "巴东县": "建始巴东片区",
            "利川市": "利川片区",
            "咸丰县": "南四县片区",
            "宣恩县": "南四县片区",
            "鹤峰县": "南四县片区",
        },
    ),
    "C016": Plan("武汉分公司/中油丰泰公司", direct=True),
    "C017": Plan("武汉分公司/中油昌佶公司", direct=True),
    "C018": Plan(
        "十堰分公司",
        "所属加油站",
        "城东片区",
        areas={"茅箭区": "城东片区", "张湾区": "城北片区"},
    ),
    "C019": Plan("荆门分公司", "所属加油站", "高速片区"),
    "C020": Plan("黄石分公司/黄石中油交投能源有限责任公司", direct=True),
    "C021": Plan("非油分公司", direct=True),
    "C023": Plan("武汉分公司/中油智全公司", direct=True),
    "C024": Plan("宜昌分公司/中油交运能源有限公司", direct=True),
    "C025": Plan("武汉分公司/中油铭诚公司", direct=True),
    "C030": Plan("全资子公司/中国石油物资武汉有限公司", direct=True),
    "C031": Plan(
        "宜化能源",
        "所属加油站",
        direct=True,
        # These two stations already exist as hand-created nodes.
        existing={"S001": "宜化磷化站", "S002": "宜化矿业站"},
    ),
    "C032": Plan("宜昌分公司", "所属加油站", "城区片区"),
    "C033": Plan("武汉分公司/首义昆仑新能源", direct=True),
}

# Districts with an area somewhere, and the city companies that cover them.
COVERAGE: dict[str, set[str]] = defaultdict(set)
for _tag, _plan in PLANS.items():
    for _district in _plan.areas:
        COVERAGE[_district].add(_tag)

SKIPPED = {"already-exists", "exists"}


@dataclass(frozen=True)
class Node:
    department_id: int
    parent_id: int | None
    name: str
    details: dict[str, Any]


class Tree:
    """Departments of one Octop instance, addressed by "/"-joined name path."""

    def __init__(self, conn: Any) -> None:
        rows = conn.execute(
            "SELECT d.*, p.details_json "
            "FROM departments d LEFT JOIN department_profiles p "
            "ON p.department_id = d.id ORDER BY d.id"
        ).fetchall()
        self.nodes: dict[int, Node] = {}
        for row in rows:
            loaded = json.loads(row["details_json"] if row["details_json"] is not None else "{}")
            if not isinstance(loaded, dict):
                raise SystemExit(f"invalid profile for department {row['id']}")
            loaded.update({field: row[field] for field in DEPARTMENT_BUSINESS_FIELDS})
            self.nodes[row["id"]] = Node(row["id"], row["parent_id"], row["name"], loaded)
        self._children: dict[int | None, list[Node]] = defaultdict(list)
        for node in self.nodes.values():
            self._children[node.parent_id].append(node)
        roots = self._children[None]
        if len(roots) != 1:
            raise SystemExit(f"expected one root department, found {len(roots)}")
        self.paths: dict[tuple[str, ...], list[int]] = defaultdict(list)
        self._walk(roots[0], ())
        self.site_codes = {
            node.details["site_code"]
            for node in self.nodes.values()
            if isinstance(node.details.get("site_code"), str)
        }

    def _walk(self, node: Node, prefix: tuple[str, ...]) -> None:
        path = (*prefix, node.name)
        self.paths[path].append(node.department_id)
        for child in self._children[node.department_id]:
            self._walk(child, path)

    def id_of(self, path: tuple[str, ...]) -> int:
        matches = self.paths.get(path, [])
        if len(matches) == 1:
            return matches[0]
        reason = "duplicate department path" if matches else "department not found"
        raise SystemExit(f"{reason}: {'/'.join(path)}")

    def has(self, path: tuple[str, ...]) -> bool:
        return path in self.paths


@dataclass
class Placed:
    record: dict[str, Any]
    parent: tuple[str, ...]
    area: str | None
    how: str
    district: str | None = None
    note: str = ""
    details_json: str | None = None
    department_id: int | None = None


def city_tag(record: dict[str, Any]) -> str:
    return str(record.get("city_org_code") or "").rsplit("-", 1)[-1]


def station_no(record: dict[str, Any]) -> int:
    match = re.search(r"-S(\d+)$", str(record.get("code") or ""))
    return int(match[1]) if match else 0


def _by_length(names: list[str]) -> list[str]:
    return sorted(names, key=len, reverse=True)


def _district_of(stem: str) -> str:
    return next(name for name, value in DISTRICTS.items() if value == stem)


def infer_district(record: dict[str, Any]) -> tuple[str | None, str]:
    """Best guess of the station's district, and where it came from."""
    full = _by_length(list(DISTRICTS))
    region = str(record.get("region_name") or "")
    for name in full:
        if region.endswith(name):
            return name, "region"
    address = str(record.get("address") or "")
    for name in full:
        if name in address:
            return name, "address"
    stems = _by_length(list(set(DISTRICTS.values())))
    for stem in stems:
        if stem in address and stem not in WEAK_STEMS:
            return _district_of(stem), "address"
    name = NAME_PREFIX.sub("", str(record.get("short_name") or ""), count=1)
    for stem in stems:
        if stem in name:
            return _district_of(stem), "name"
    return None, "none"


def place(record: dict[str, Any], tag: str, plan: Plan, tree: Tree) -> Placed:
    """Decide where one station goes."""
    branch = (*ROOT, *plan.node.split("/"))
    base = (*branch, plan.container) if plan.container else branch
    name = str(record.get("short_name") or "").strip()
    code = str(record.get("code") or "")
    if code in tree.site_codes:
        return Placed(record, base, None, "exists")
    for number, node in plan.existing.items():
        if code.endswith(f"-{number}"):
            target = (*base, node)
            if not tree.has(target):
                raise SystemExit(f"department not found: {'/'.join(target)}")
            return Placed(record, target, None, "already-exists")
    if plan.direct:
        return Placed(record, base, None, "company")
    if str(record.get("virtual_flag") or "0") == "1":
        return Placed(record, branch, None, "virtual")
    if plan.named and plan.named in name and tree.has((*base, plan.named)):
        return Placed(record, (*base, plan.named), plan.named, "named")
    district, source = infer_district(record)
    if district is None or district not in plan.areas:
        if plan.areas and district in COVERAGE and tag not in COVERAGE[district]:
            return Placed(record, branch, None, "out-of-area", district)
        return Placed(record, (*base, plan.fallback), plan.fallback, "fallback", district)
    area, note = plan.areas[district], ""
    text = str(record.get("address") or "") + name
    if (
        plan.node == "武汉分公司"
        and district == "洪山区"
        and any(t in text for t in EAST_HIGH_TECH)
    ):
        area, note = "东湖高新片区", "东湖高新地址"
    elif plan.highway and any(token in name for token in HIGHWAY):
        area, note = plan.highway, "高速站名"
    return Placed(record, (*base, area), area, source, district, note)


def service_items(codes: str, names: dict[str, str]) -> str:
    parts = [code.strip() for code in codes.split(",") if code.strip()]
    return "、".join(f"{names[code]}（{code}）" if code in names else code for code in parts)


def code_path(record: dict[str, Any]) -> str:
    match = re.fullmatch(r"(.+)-(C\d+)-(S\d+)", str(record.get("code") or ""))
    if match:
        return f"[{match[1]}]/[{match[2]}]/[{match[3]}]/"
    return (
        f"[{record.get('province_org_code')}]/[{record.get('city_org_code')}]/[{record['code']}]/"
    )


def build_details(
    record: dict[str, Any], area: str | None, names: dict[str, str]
) -> dict[str, Any]:
    text = {
        "full_name": record.get("full_name"),
        "hos_code": record.get("hos_code"),
        "province_company_code": record.get("province_org_code"),
        "province_company_name": record.get("province_org_name"),
        "city_company_code": record.get("city_org_code"),
        "city_company_name": record.get("city_org_name"),
        "site_name": record.get("short_name"),
        "source_station_record_id": record.get("id"),
        "source_station_id": record.get("station_id"),
        "source_station_updated_at": record.get("update_time"),
        "administrative_region": record.get("region_name"),
        "address": record.get("address"),
        "contact_name": record.get("contacter_name"),
        "contact_phone": record.get("contacter_phone"),
        "contact_email": record.get("contacter_email"),
        "area_name": area,
    }
    details: dict[str, Any] = {
        key: str(value).strip()
        for key, value in text.items()
        if value is not None and str(value).strip() not in JUNK_VALUES
    }
    details.update(
        enabled=str(record.get("disable_flag")) != "1",
        code_path=code_path(record),
        site_code=record["code"],
        source_site_status=record.get("disable_flag"),
        virtual_site=str(record.get("virtual_flag")) == "1",
        business_type_code=record.get("station_business_type"),
        management_type_code=record.get("manage_type"),
        service_items=service_items(str(record.get("service_contents") or ""), names),
    )
    return details


def build_plan(records: list[dict[str, Any]], tree: Tree, names: dict[str, str]) -> list[Placed]:
    placed: list[Placed] = []
    for record in records:
        plan = PLANS.get(city_tag(record))
        if plan is None:
            raise SystemExit(
                f"no placement rule for city company "
                f"{record.get('city_org_code')} {record.get('city_org_name')}"
            )
        item = place(record, city_tag(record), plan, tree)
        if item.how not in SKIPPED:
            name = str(record.get("short_name") or "").strip()
            CreateDepartmentBody(name=name, parent_id=tree.id_of(item.parent))
            details = DepartmentProfileDetails(**build_details(record, item.area, names))
            item.details_json = DepartmentProfileBody(
                name=name, sort_order=None, details=details
            ).details.model_dump_json(exclude_none=True)
        placed.append(item)
    placed.sort(key=lambda item: (item.parent, station_no(item.record)))
    return placed


def _save_business_fields(conn: Any, department_id: int, details: dict[str, Any]) -> str:
    assignments = ", ".join(f"{field} = ?" for field in DEPARTMENT_BUSINESS_FIELDS)
    values = [details.pop(field, None) for field in DEPARTMENT_BUSINESS_FIELDS]
    conn.execute(f"UPDATE departments SET {assignments} WHERE id = ?", [*values, department_id])
    return json.dumps(details, ensure_ascii=False)


def apply_plan(pool: SqlitePool, placed: list[Placed], tree: Tree) -> int:
    """Create the stations, one transaction per parent node."""
    groups: dict[tuple[str, ...], list[Placed]] = defaultdict(list)
    for item in placed:
        if item.how not in SKIPPED:
            groups[item.parent].append(item)
    created = 0
    for parent, items in groups.items():
        parent_id = tree.id_of(parent)
        with pool.transaction() as conn:
            for item in items:
                assert item.details_json is not None
                department = DepartmentRepo.insert_department(
                    conn, item.record["short_name"].strip(), parent_id
                )
                item.department_id = department.department_id
                payload = _save_business_fields(conn, item.department_id, json.loads(item.details_json))
                conn.execute(
                    "INSERT INTO department_profiles(department_id, sort_order, details_json, updated_at) "
                    "VALUES (?, ?, ?, ?) ON CONFLICT(department_id) DO UPDATE SET "
                    "sort_order = EXCLUDED.sort_order, details_json = EXCLUDED.details_json, "
                    "updated_at = EXCLUDED.updated_at",
                    (item.department_id, None, payload, datetime.now(UTC).isoformat()),
                )
                created += 1
    return created


def backfill_profiles(
    db_path: Path, records: list[dict[str, Any]], names: dict[str, str], *, apply: bool
) -> None:
    """Fill missing profile fields without altering the department tree."""
    uri = f"{db_path.as_uri()}?mode={'rw' if apply else 'ro'}"
    with closing(sqlite3.connect(uri, uri=True)) as conn, conn:
        conn.row_factory = sqlite3.Row
        conn.execute("BEGIN IMMEDIATE" if apply else "BEGIN")
        tree = Tree(conn)
        by_code: dict[str, list[int]] = defaultdict(list)
        for node in tree.nodes.values():
            code = node.details.get("site_code")
            if isinstance(code, str) and code:
                by_code[code].append(node.department_id)

        targets: set[int] = set()
        changes: dict[int, dict[str, Any]] = {}
        fields: Counter[str] = Counter()
        for record in records:
            code = record["code"]
            matches = by_code.get(code, [])
            plan = PLANS.get(city_tag(record))
            manual_name = plan.existing.get(code.rsplit("-", 1)[-1]) if plan else None
            if plan and manual_name:
                branch = (*ROOT, *plan.node.split("/"))
                base = (*branch, plan.container) if plan.container else branch
                target = tree.id_of((*base, manual_name))
                saved_code = tree.nodes[target].details.get("site_code")
                if saved_code not in (None, "", code) or (matches and matches != [target]):
                    raise SystemExit(f"conflicting department for station {code}")
            elif len(matches) == 1:
                target = matches[0]
            else:
                raise SystemExit(
                    f"expected one department for station {code}, found {len(matches)}"
                )
            if target in targets:
                raise SystemExit(f"more than one record for department {target}")
            targets.add(target)

            current = tree.nodes[target].details
            source = DepartmentProfileDetails(**build_details(record, None, names))
            additions = {
                key: value
                for key, value in source.model_dump(mode="json", exclude_none=True).items()
                if value != ""
                and (current.get(key) is None or (key == "site_code" and current[key] == ""))
            }
            if additions:
                merged = current | additions
                DepartmentProfileDetails.model_validate(merged)
                changes[target] = merged
                fields.update(additions.keys())

        print(f"matched: {len(targets)}; profiles to update: {len(changes)}; conflicts: 0")
        print("fields to fill:", dict(sorted(fields.items())))
        if apply and changes:
            now = datetime.now(UTC).isoformat()
            conn.executemany(
                "INSERT INTO department_profiles(department_id, details_json, updated_at) "
                "VALUES (?, ?, ?) ON CONFLICT(department_id) DO UPDATE SET "
                "details_json = EXCLUDED.details_json, updated_at = EXCLUDED.updated_at",
                [
                    (target, _save_business_fields(conn, target, details), now)
                    for target, details in changes.items()
                ],
            )
    if apply:
        print(f"updated {len(changes)} department profiles")


def print_summary(placed: list[Placed]) -> None:
    active = [item for item in placed if item.how not in SKIPPED]
    print(f"stations: {len(placed)}  to create: {len(active)}")
    flags = Counter(
        ("停用" if item.record.get("disable_flag") == "1" else "在用")
        + ("·虚拟" if item.record.get("virtual_flag") == "1" else "")
        for item in active
    )
    print("flags:", dict(flags))
    print("by rule:", dict(sorted(Counter(item.how for item in placed).items())))
    per_branch: dict[str, Counter[str]] = defaultdict(Counter)
    for item in active:
        per_branch[item.parent[1]]["/".join(item.parent[2:]) or "(分公司直属)"] += 1
    direct: dict[str, Counter[str]] = defaultdict(Counter)
    for item in active:
        if item.how in ("virtual", "out-of-area"):
            direct[item.parent[1]][item.how] += 1
    for branch, parents in per_branch.items():
        print(f"{branch} ({sum(parents.values())}):")
        for parent, count in sorted(parents.items()):
            label = parent
            if parent == "(分公司直属)":
                label += "  " + " · ".join(f"{name} {n}" for name, n in direct[branch].items())
            print(f"    {label}: {count}")
    fallback: Counter[tuple[str, str]] = Counter(
        (item.parent[1], item.district or "(无法判断区县)")
        for item in active
        if item.how == "fallback"
    )
    print(f"fallback total: {sum(fallback.values())}")
    for (branch, district), count in fallback.most_common():
        print(f"    {branch} / {district}: {count}")
    names = Counter((item.parent, item.record["short_name"].strip()) for item in active)
    same = [count for count in names.values() if count > 1]
    print(f"same-name stations under one parent: {len(same)} names, {sum(same)} stations")


def write_report(path: Path, placed: list[Placed]) -> None:
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(
            [
                "station_id",
                "code",
                "hos_code",
                "short_name",
                "disable_flag",
                "virtual_flag",
                "region_name",
                "district",
                "rule",
                "branch",
                "parent",
                "department_id",
            ]
        )
        for item in placed:
            record = item.record
            rule = item.how + (f" ({item.note})" if item.note else "")
            writer.writerow(
                [
                    record.get("station_id"),
                    record.get("code"),
                    record.get("hos_code"),
                    record.get("short_name"),
                    record.get("disable_flag"),
                    record.get("virtual_flag"),
                    record.get("region_name"),
                    item.district or "",
                    rule,
                    item.parent[1],
                    "/".join(item.parent[2:]) or "",
                    item.department_id or "",
                ]
            )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("stations", type=Path, help="station export (s3_station_info_*.json)")
    parser.add_argument(
        "--service-types", type=Path, help="service type dictionary, to name the service codes"
    )
    parser.add_argument("--octop-home", type=Path, default=Path.home() / ".octop")
    parser.add_argument("--report", type=Path, help="write the creation plan / result as CSV")
    parser.add_argument(
        "--backfill", action="store_true", help="fill missing fields on existing station profiles"
    )
    parser.add_argument(
        "--apply", action="store_true", help="write to the database (default: dry run)"
    )
    args = parser.parse_args(argv)
    if args.backfill and args.report:
        parser.error("--report is only available for station creation")

    records = json.loads(args.stations.read_text(encoding="utf-8-sig"))
    names: dict[str, str] = {}
    if args.service_types:
        rows = json.loads(args.service_types.read_text(encoding="utf-8"))
        names = {str(row["code"]): str(row["name"]).strip() for row in rows}
    db_path = (args.octop_home / "octop.db").resolve()
    if args.backfill:
        backfill_profiles(db_path, records, names, apply=args.apply)
        return 0

    pool = SqlitePool(db_path) if args.apply else None
    if pool is None:
        conn = sqlite3.connect(f"{db_path.as_uri()}?mode=ro", uri=True)
        conn.row_factory = sqlite3.Row
        tree = Tree(conn)
        conn.close()
    else:
        with pool.connect() as conn:
            tree = Tree(conn)
    placed = build_plan(records, tree, names)
    if pool is not None:
        created = apply_plan(pool, placed, tree)
        pool.close()
        print(f"created {created} departments")
    print_summary(placed)
    if args.report:
        write_report(args.report, placed)
        print(f"report: {args.report}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
