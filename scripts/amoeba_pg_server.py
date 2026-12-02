"""Serve the hub_ai operating data over Streamable HTTP MCP."""

from __future__ import annotations

import argparse
import os
from datetime import date
from secrets import compare_digest
from typing import Annotated, Any

import psycopg
from mcp.server.auth.provider import AccessToken
from mcp.server.auth.settings import AuthSettings
from mcp.server.fastmcp import FastMCP
from mcp.types import ToolAnnotations
from pydantic import AnyHttpUrl, BaseModel, Field

_STATIONS = """
    SELECT station_code, station_name, city_code, city_name, business_day
      FROM public.s3_oil_sales_daily_gun_out
    UNION ALL
    SELECT station_code, station_name, city_code, city_name, business_day
      FROM public.s3_gas_sales_daily
    UNION ALL
    SELECT station_code, station_name, city_code, city_name, business_day
      FROM public.s3_customer_count_by_period
    UNION ALL
    SELECT site_code, site_name, city_code, city_name, business_day
      FROM public.s3_nonoil_inventory_sum
"""

_METRICS = (
    (
        ("gas", "die"),
        """
        SELECT station_code, business_day,
               CASE WHEN COUNT(*) FILTER (WHERE category = '汽油' AND sale_qty_ton IS NULL) = 0
                    THEN SUM(sale_qty_ton) FILTER (WHERE category = '汽油') END,
               CASE WHEN COUNT(*) FILTER (WHERE category = '柴油' AND sale_qty_ton IS NULL) = 0
                    THEN SUM(sale_qty_ton) FILTER (WHERE category = '柴油') END
          FROM public.s3_oil_sales_daily_gun_out
         WHERE station_code = ANY(%s) AND business_day BETWEEN %s AND %s
           AND category IN ('汽油', '柴油')
         GROUP BY station_code, business_day
        """,
    ),
    (
        ("lng",),
        """
        SELECT station_code, business_day, SUM(sales_qty) / 1000
          FROM public.s3_gas_sales_daily
         WHERE station_code = ANY(%s) AND business_day BETWEEN %s AND %s
           AND gas_name = 'LNG' AND UPPER(unit_name) = 'KG'
         GROUP BY station_code, business_day
        HAVING COUNT(*) = COUNT(sales_qty)
        """,
    ),
    (
        ("oilcust", "noncust"),
        """
        SELECT station_code, business_day,
               CASE WHEN COUNT(oil_customers) = COUNT(*) THEN SUM(oil_customers) END,
               CASE WHEN COUNT(nonoil_customers) = COUNT(*) THEN SUM(nonoil_customers) END
          FROM public.s3_customer_count_by_period
         WHERE station_code = ANY(%s) AND business_day BETWEEN %s AND %s
         GROUP BY station_code, business_day
        """,
    ),
    (
        ("rev", "nonoilgp", "invcost"),
        """
        SELECT site_code, business_day,
               CASE WHEN COUNT(income) = COUNT(*) THEN SUM(income) END,
               CASE WHEN COUNT(gross_profit) = COUNT(*) THEN SUM(gross_profit) END,
               CASE WHEN COUNT(end_inv_amt) = COUNT(*) THEN SUM(end_inv_amt) END
          FROM public.s3_nonoil_inventory_sum
         WHERE site_code = ANY(%s) AND business_day BETWEEN %s AND %s
         GROUP BY site_code, business_day
        """,
    ),
)

_CATALOG = {
    "gas": ("汽油销量", "吨", "sum", "油品日报销售吨数，按汽油筛选"),
    "die": ("柴油销量", "吨", "sum", "油品日报销售吨数，按柴油筛选"),
    "lng": ("LNG销量", "吨", "sum", "天然气日报 LNG 销售量，从千克换算成吨"),
    "oilcust": ("油品顾客数", "人", "sum", "客流日报中的油品顾客数"),
    "noncust": ("非油顾客数", "人", "sum", "客流日报中的非油顾客数"),
    "rev": ("非油收入", "元", "sum", "非油进销存收入，不等同于便利店支付实收"),
    "nonoilgp": ("非油毛利", "元", "sum", "非油进销存毛利，与非油收入同口径"),
    "invcost": ("期末库存金额", "元", "last", "先取各站在区间内最后一笔期末快照，再按站相加"),
}
_READ = ToolAnnotations(
    readOnlyHint=True, destructiveHint=False, idempotentHint=True, openWorldHint=False
)


StationKeys = Annotated[list[str], Field(description="站点编码列表，通过 amoeba_units 查询。")]
MetricKeys = Annotated[
    list[str], Field(description="指标键列表，通过 amoeba_metrics_catalog 查询。")
]
StartDay = Annotated[date, Field(description="营业日起始日期 YYYY-MM-DD，包含当天。")]
EndDay = Annotated[date, Field(description="营业日截止日期 YYYY-MM-DD，包含当天。")]


class MetricInfo(BaseModel):
    metric_key: str
    name: str
    unit: str
    aggregation: str
    definition: str


class OrganizationUnit(BaseModel):
    unit_key: str
    name: str
    parent_key: str | None
    site_code: str | None = None


class UnitResult(BaseModel):
    units: list[OrganizationUnit]


class MetricRow(BaseModel):
    unit_key: str
    date: date
    metric_key: str
    value: float


class MetricResult(BaseModel):
    rows: list[MetricRow]
    metrics: list[MetricInfo]
    unsupported_metric_keys: list[str]
    no_data_metric_keys: list[str]


class BoardResult(BaseModel):
    rows: list[MetricRow]
    source_name: str = "hub_ai"
    asof: date | None
    budgets: list[dict[str, Any]] = Field(default_factory=list)


class SourceMeta(BaseModel):
    source_name: str = "hub_ai"
    asof: date | None
    date_from: date | None


class BudgetResult(BaseModel):
    rows: list[dict[str, Any]]
    available: bool


class MetricTotal(BaseModel):
    metric_key: str
    name: str
    unit: str
    value: float | None
    station_count: int
    reported_day_count: int


class SummaryResult(BaseModel):
    metrics: list[MetricTotal]
    unsupported_metric_keys: list[str]


def _catalog(keys: set[str]) -> list[MetricInfo]:
    return [
        MetricInfo(metric_key=key, name=name, unit=unit, aggregation=agg, definition=definition)
        for key, (name, unit, agg, definition) in _CATALOG.items()
        if key in keys
    ]


class _BearerToken:
    def __init__(self, token: str) -> None:
        self.token = token.encode()

    async def verify_token(self, token: str) -> AccessToken | None:
        if not compare_digest(token.encode(), self.token):
            return None
        return AccessToken(token=token, client_id="octop", scopes=[])


def build_server(dsn: str, token: str, port: int) -> FastMCP:
    origin = AnyHttpUrl(f"http://127.0.0.1:{port}")
    mcp = FastMCP(
        "amoeba-hub-ai",
        host="127.0.0.1",
        port=port,
        json_response=True,
        stateless_http=True,
        auth=AuthSettings(issuer_url=origin, resource_server_url=AnyHttpUrl(f"{origin}mcp")),
        token_verifier=_BearerToken(token),
    )

    def connect() -> psycopg.Connection[tuple[Any, ...]]:
        return psycopg.connect(
            dsn,
            connect_timeout=5,
            options="-c default_transaction_read_only=on -c statement_timeout=45000",
        )

    @mcp.tool(annotations=_READ)
    def amoeba_units(
        query: Annotated[str, Field(description="站点名称、站点编码或城市名称片段。")] = "",
    ) -> UnitResult:
        """查找有数据的站点，返回取数所需的站点编码及组织路径。空查询列出所有站点。"""
        with connect() as conn:
            stations = conn.execute(f"""
                SELECT DISTINCT ON (station_code)
                       station_code, station_name, city_code, city_name
                  FROM ({_STATIONS}) AS stations
                 WHERE NULLIF(station_code, '') IS NOT NULL
                   AND NULLIF(station_name, '') IS NOT NULL
                 ORDER BY station_code, business_day DESC NULLS LAST,
                          city_code NULLS LAST, city_name NULLS LAST, station_name
            """).fetchall()
        root = "hub_ai:hubei"
        units = {root: OrganizationUnit(unit_key=root, name="湖北销售", parent_key=None)}
        needle = query.strip().casefold()
        for code, name, city_code, city_name in stations:
            if needle and not any(
                needle in (item or "").casefold() for item in (code, name, city_name)
            ):
                continue
            parent = root
            if city_code and city_name:
                parent = f"hub_ai:city:{city_code}"
                units.setdefault(
                    parent, OrganizationUnit(unit_key=parent, name=city_name, parent_key=root)
                )
            units[code] = OrganizationUnit(
                unit_key=code, name=name, parent_key=parent, site_code=code
            )
        return UnitResult(units=list(units.values()))

    @mcp.tool(annotations=_READ)
    def amoeba_metrics_catalog() -> list[MetricInfo]:
        """列出 hub_ai 已接入的指标、指标键、单位、数据口径和跨日汇总方式。取数前可先查目录。"""
        return _catalog(set(_CATALOG))

    @mcp.tool(annotations=_READ)
    def amoeba_metrics_data(
        unit_keys: StationKeys, metric_keys: MetricKeys, date_from: StartDay, date_to: EndDay
    ) -> MetricResult:
        """按站点和营业日查询实绩。每个站点、日期、指标至多一行。缺报没有记录，明确记录的零仍返回。"""
        if date_from > date_to:
            raise ValueError("date_from must be on or before date_to")
        requested = set(metric_keys)
        supported = requested.intersection(_CATALOG)
        rows: list[MetricRow] = []
        if unit_keys and supported:
            with connect() as conn:
                for keys, statement in _METRICS:
                    if requested.isdisjoint(keys):
                        continue
                    for unit, day, *values in conn.execute(
                        statement, (unit_keys, date_from, date_to)
                    ):
                        rows.extend(
                            MetricRow(unit_key=unit, date=day, metric_key=key, value=float(value))
                            for key, value in zip(keys, values, strict=True)
                            if key in requested and value is not None
                        )
        rows.sort(key=lambda row: (row.unit_key, row.date, row.metric_key))
        return MetricResult(
            rows=rows,
            metrics=_catalog(supported),
            unsupported_metric_keys=sorted(requested - supported),
            no_data_metric_keys=sorted(supported - {row.metric_key for row in rows}),
        )

    @mcp.tool(annotations=_READ)
    def amoeba_metric_totals(
        unit_keys: StationKeys, metric_keys: MetricKeys, date_from: StartDay, date_to: EndDay
    ) -> SummaryResult:
        """汇总所选站点在区间内的实绩，并报告有数据的站点数和营业日数。库存按各站最后一笔快照汇总。"""
        detail = amoeba_metrics_data(unit_keys, metric_keys, date_from, date_to)
        totals = []
        for metric in detail.metrics:
            rows = [row for row in detail.rows if row.metric_key == metric.metric_key]
            values = [row.value for row in rows]
            if metric.aggregation == "last":
                latest_by_station = {row.unit_key: row.value for row in rows}
                values = list(latest_by_station.values())
            totals.append(
                MetricTotal(
                    metric_key=metric.metric_key,
                    name=metric.name,
                    unit=metric.unit,
                    value=sum(values) if values else None,
                    station_count=len({row.unit_key for row in rows}),
                    reported_day_count=len({row.date for row in rows}),
                )
            )
        return SummaryResult(metrics=totals, unsupported_metric_keys=detail.unsupported_metric_keys)

    @mcp.tool(annotations=_READ)
    def amoeba_board_data(
        unit_keys: StationKeys, metric_keys: MetricKeys, date_from: StartDay, date_to: EndDay
    ) -> BoardResult:
        """查询看板日实绩和所选站点的最新营业日。轻量批量接口，适合程序直接读取。"""
        detail = amoeba_metrics_data(unit_keys, metric_keys, date_from, date_to)
        return BoardResult(
            rows=detail.rows, asof=max((row.date for row in detail.rows), default=None)
        )

    @mcp.tool(annotations=_READ, structured_output=False)
    def amoeba_board_data_json(
        unit_keys: StationKeys, metric_keys: MetricKeys, date_from: StartDay, date_to: EndDay
    ) -> str:
        """看板批量取数。将同一份已校验的看板数据作为单个 JSON 文本返回。"""
        return amoeba_board_data(unit_keys, metric_keys, date_from, date_to).model_dump_json()

    @mcp.tool(annotations=_READ)
    def amoeba_budgets(
        unit_keys: list[str], metric_keys: list[str], periods: list[str]
    ) -> BudgetResult:
        """查询站点月度或年度预算。hub_ai 当前没有预算数据，返回空行。"""
        return BudgetResult(rows=[], available=False)

    @mcp.tool(annotations=_READ)
    def amoeba_meta() -> SourceMeta:
        """查看数据源名称与已接入实绩最早、最晚营业日。按站点查询时具体覆盖范围以返回记录为准。"""
        with connect() as conn:
            first, last = conn.execute("""
                SELECT min(first_day), max(last_day) FROM (
                    SELECT min(business_day) AS first_day, max(business_day) AS last_day
                    FROM public.s3_oil_sales_daily_gun_out
                    WHERE station_code <> '' AND category IN ('汽油', '柴油') AND sale_qty_ton IS NOT NULL
                    UNION ALL
                    SELECT min(business_day), max(business_day) FROM public.s3_gas_sales_daily
                    WHERE station_code <> '' AND gas_name = 'LNG' AND UPPER(unit_name) = 'KG' AND sales_qty IS NOT NULL
                    UNION ALL
                    SELECT min(business_day), max(business_day) FROM public.s3_customer_count_by_period
                    WHERE station_code <> '' AND (oil_customers IS NOT NULL OR nonoil_customers IS NOT NULL)
                    UNION ALL
                    SELECT min(business_day), max(business_day) FROM public.s3_nonoil_inventory_sum
                    WHERE site_code <> '' AND (income IS NOT NULL OR gross_profit IS NOT NULL OR end_inv_amt IS NOT NULL)
                ) AS coverage
            """).fetchone() or (None, None)
        return SourceMeta(date_from=first, asof=last)

    return mcp


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    dsn = os.environ.get("AMOEBA_POSTGRES_DSN")
    token = os.environ.get("AMOEBA_MCP_TOKEN")
    if not dsn or not token:
        parser.error("Set AMOEBA_POSTGRES_DSN and AMOEBA_MCP_TOKEN")
    build_server(dsn, token, args.port).run(transport="streamable-http")


if __name__ == "__main__":
    main()
