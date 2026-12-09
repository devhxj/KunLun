"""MCP client for the amoeba data source (the interface this package defines).

A conforming source is a streamable-HTTP MCP server that implements:

* ``amoeba_board_data``                 → batched board rows and budgets
* ``amoeba_units``                      → organization tree (unit_key/name/parent_key)
* ``amoeba_metrics_data``               → daily per-unit raw metric rows
* ``amoeba_budgets``                    → per-period budget rows
* ``amoeba_meta`` (optional)            → {asof, date_from, source_name}
* ``amoeba_employees`` (optional)       → per-unit employee pay ranking

See ``docs/amoeba-mcp-source.md`` for the full contract. All aggregation and
derived-metric evaluation happens on the Octop side; the source only serves
leaf-unit detail rows.
"""

from __future__ import annotations

import json
import logging
from typing import Any, TypedDict
from urllib.parse import urlsplit

import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

from octop.infra.errors import ErrorCode, OctopError

logger = logging.getLogger(__name__)

TOOL_UNITS = "amoeba_units"
TOOL_METRICS = "amoeba_metrics_data"
TOOL_METRIC_CATALOG = "amoeba_metrics_catalog"
TOOL_BUDGETS = "amoeba_budgets"
TOOL_META = "amoeba_meta"
TOOL_EMPLOYEES = "amoeba_employees"
TOOL_BOARD_DATA = "amoeba_board_data"
TOOL_BOARD_DATA_JSON = "amoeba_board_data_json"
REQUIRED_TOOLS = (TOOL_BOARD_DATA,)

_TIMEOUT_SECONDS = 60.0


def _validate_url(url: str) -> str:
    url = url.strip()
    parts = urlsplit(url)
    if parts.scheme not in {"http", "https"} or not parts.netloc or parts.username:
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, "invalid amoeba source url")
    return url


async def _call_tool(url: str, token: str, name: str, arguments: dict[str, Any]) -> Any:
    url = _validate_url(url)
    try:
        async with (
            httpx.AsyncClient(
                headers={"Authorization": f"Bearer {token}"},
                timeout=_TIMEOUT_SECONDS,
                follow_redirects=False,
                trust_env=False,
            ) as client,
            streamable_http_client(url, http_client=client) as (read, write, _),
            ClientSession(read, write) as session,
        ):
            await session.initialize()
            if name in (TOOL_EMPLOYEES, TOOL_METRIC_CATALOG):
                tools = await session.list_tools()
                if not any(tool.name == name for tool in tools.tools):
                    return None
            if name == TOOL_BOARD_DATA:
                # Large structured results otherwise travel both as text and as structuredContent.
                tools = await session.list_tools()
                if any(tool.name == TOOL_BOARD_DATA_JSON for tool in tools.tools):
                    name = TOOL_BOARD_DATA_JSON
            result = await session.call_tool(name, arguments)
            payload = result.model_dump(mode="json", by_alias=True, exclude_none=True)
    except Exception as exc:
        raise OctopError(ErrorCode.AMOEBA_SYNC_FAILED, f"source tool {name} failed") from exc
    if payload.get("isError"):
        raise OctopError(
            ErrorCode.AMOEBA_SYNC_FAILED,
            f"source tool {name} returned an error: {json.dumps(payload)[:200]}",
        )
    structured = payload.get("structuredContent")
    if isinstance(structured, dict):
        return structured
    text = _first_text(payload.get("content"))
    if text is None:
        raise OctopError(
            ErrorCode.AMOEBA_SYNC_FAILED, f"source tool {name} returned no text content"
        )
    try:
        return json.loads(text)
    except json.JSONDecodeError as exc:
        raise OctopError(
            ErrorCode.AMOEBA_SYNC_FAILED, f"source tool {name} returned non-JSON content"
        ) from exc


def _first_text(content: Any) -> str | None:
    if not isinstance(content, list):
        return None
    for part in content:
        if isinstance(part, dict) and part.get("type") == "text" and part.get("text"):
            return str(part["text"])
    return None


async def probe_source(url: str, token: str) -> dict[str, Any]:
    """Connect and verify the required tools exist. Never raises OctopError."""
    try:
        url = _validate_url(url)
    except OctopError as exc:
        return {"ok": False, "error": exc.message}
    try:
        async with (
            httpx.AsyncClient(
                headers={"Authorization": f"Bearer {token}"},
                timeout=30.0,
                follow_redirects=False,
                trust_env=False,
            ) as client,
            streamable_http_client(url, http_client=client) as (read, write, _),
            ClientSession(read, write) as session,
        ):
            await session.initialize()
            page = await session.list_tools()
            names = sorted(tool.name for tool in page.tools)
        missing = [t for t in REQUIRED_TOOLS if t not in names]
        return {"ok": not missing, "tools": names, "missing": missing}
    except Exception as exc:
        logger.info("amoeba source probe failed: %s", exc)
        return {"ok": False, "error": str(exc)}


async def fetch_units(url: str, token: str) -> list[dict[str, Any]]:
    data = await _call_tool(url, token, TOOL_UNITS, {})
    units = data.get("units") if isinstance(data, dict) else None
    if not isinstance(units, list):
        raise OctopError(ErrorCode.AMOEBA_SYNC_FAILED, "amoeba_units must return {units: [...]}")
    return units


class SourceMetric(TypedDict):
    metric_key: str
    name: str
    unit: str
    aggregation: str
    definition: str


async def fetch_metric_catalog(url: str, token: str) -> dict[str, SourceMetric] | None:
    """Return definitions by metric key, or None if the source has no catalog."""
    data = await _call_tool(url, token, TOOL_METRIC_CATALOG, {})
    if isinstance(data, dict):
        data = data.get("result", data.get("metrics"))
    if not isinstance(data, list):
        return None
    metrics: dict[str, SourceMetric] = {}
    for row in data:
        if not isinstance(row, dict):
            continue
        key, name, unit = row.get("metric_key"), row.get("name"), row.get("unit")
        if not isinstance(key, str) or not key or not isinstance(name, str) or not name:
            continue
        if not isinstance(unit, str):
            continue
        aggregation, definition = row.get("aggregation"), row.get("definition")
        metrics[key] = {
            "metric_key": key,
            "name": name,
            "unit": unit,
            "aggregation": aggregation if isinstance(aggregation, str) else "",
            "definition": definition if isinstance(definition, str) else "",
        }
    return metrics


async def fetch_employee_pay(
    url: str, token: str, unit_keys: list[str], period: str
) -> list[dict[str, Any]] | None:
    data = await _call_tool(url, token, TOOL_EMPLOYEES, {"unit_keys": unit_keys, "period": period})
    if data is None:
        return None
    if not isinstance(data, dict) or not isinstance(data.get("rows"), list):
        raise OctopError(ErrorCode.AMOEBA_SYNC_FAILED, "invalid employee pay response")
    return list(data["rows"])


async def fetch_board_data(
    url: str,
    token: str,
    *,
    unit_keys: list[str],
    metric_keys: list[str],
    date_from: str,
    date_to: str,
) -> dict[str, Any]:
    data = await _call_tool(
        url,
        token,
        TOOL_BOARD_DATA,
        {
            "unit_keys": unit_keys,
            "metric_keys": metric_keys,
            "date_from": date_from,
            "date_to": date_to,
        },
    )
    if not isinstance(data, dict) or not isinstance(data.get("rows"), list):
        raise OctopError(ErrorCode.AMOEBA_SYNC_FAILED, "amoeba_board_data must return rows")
    return data


async def fetch_metrics_data(
    url: str,
    token: str,
    *,
    unit_keys: list[str],
    metric_keys: list[str],
    date_from: str,
    date_to: str,
) -> list[dict[str, Any]]:
    data = await _call_tool(
        url,
        token,
        TOOL_METRICS,
        {
            "unit_keys": unit_keys,
            "metric_keys": metric_keys,
            "date_from": date_from,
            "date_to": date_to,
        },
    )
    rows = data.get("rows") if isinstance(data, dict) else None
    if not isinstance(rows, list):
        raise OctopError(
            ErrorCode.AMOEBA_SYNC_FAILED, "amoeba_metrics_data must return {rows: [...]}"
        )
    return rows


async def fetch_budgets(
    url: str,
    token: str,
    *,
    unit_keys: list[str],
    metric_keys: list[str],
    periods: list[str],
) -> list[dict[str, Any]]:
    data = await _call_tool(
        url,
        token,
        TOOL_BUDGETS,
        {"unit_keys": unit_keys, "metric_keys": metric_keys, "periods": periods},
    )
    rows = data.get("rows") if isinstance(data, dict) else None
    if not isinstance(rows, list):
        raise OctopError(ErrorCode.AMOEBA_SYNC_FAILED, "amoeba_budgets must return {rows: [...]}")
    return rows


async def fetch_meta(url: str, token: str) -> dict[str, Any] | None:
    """Optional tool; returns None when the source does not expose it."""
    try:
        data = await _call_tool(url, token, TOOL_META, {})
    except OctopError:
        return None
    return data if isinstance(data, dict) else None


__all__ = [
    "REQUIRED_TOOLS",
    "TOOL_BUDGETS",
    "TOOL_EMPLOYEES",
    "TOOL_META",
    "TOOL_METRICS",
    "TOOL_UNITS",
    "fetch_budgets",
    "fetch_meta",
    "fetch_metrics_data",
    "fetch_units",
    "probe_source",
]
