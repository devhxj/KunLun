"""Verify both board result encodings over the dashboard's HTTP MCP client."""

import json
from contextlib import nullcontext
from datetime import date
from unittest.mock import Mock

import httpx
import pytest
from scripts import amoeba_pg_server

from octop.infra.amoeba import source


@pytest.mark.parametrize("single_json", [True, False], ids=["json-text", "legacy-structured"])
async def test_board_transport_preserves_rows_and_selects_advertised_tool(
    monkeypatch: pytest.MonkeyPatch, single_json: bool
) -> None:
    server = amoeba_pg_server.build_server("unused", "test-token", 8765)
    if not single_json:
        server.remove_tool("amoeba_board_data_json")
    app = server.streamable_http_app()
    day = date(2026, 12, 1)
    conn = Mock()
    conn.execute.return_value = [("A", day, 0, None), ("B", day, None, 3.5)]
    monkeypatch.setattr(amoeba_pg_server.psycopg, "connect", lambda *a, **kw: nullcontext(conn))
    calls = []
    tool_results = []

    async def record_tool(request: httpx.Request) -> None:
        if request.method == "POST":
            message = json.loads(request.content)
            if message.get("method") == "tools/call":
                calls.append(message["params"]["name"])

    async def record_result(response: httpx.Response) -> None:
        if response.request.method == "POST" and response.status_code == 200:
            result = json.loads(await response.aread()).get("result", {})
            if "content" in result:
                tool_results.append(result)

    client = httpx.AsyncClient
    monkeypatch.setattr(
        source.httpx,
        "AsyncClient",
        lambda **kw: client(
            transport=httpx.ASGITransport(app=app),
            event_hooks={"request": [record_tool], "response": [record_result]},
            **kw,
        ),
    )
    async with server.session_manager.run():
        result = await source.fetch_board_data(
            "http://127.0.0.1:8765/mcp",
            "test-token",
            unit_keys=["A", "B"],
            metric_keys=["gas", "die"],
            date_from=day.isoformat(),
            date_to=day.isoformat(),
        )

    assert calls == ["amoeba_board_data_json" if single_json else "amoeba_board_data"]
    (wire_result,) = tool_results
    (content,) = wire_result["content"]
    assert content["type"] == "text" and json.loads(content["text"]) == result
    if single_json:
        assert "structuredContent" not in wire_result
    else:
        assert wire_result["structuredContent"] == result
    assert conn.execute.call_args.args[1] == (["A", "B"], day, day)
    assert result == {
        "rows": [
            {"unit_key": "A", "date": "2026-12-01", "metric_key": "gas", "value": 0.0},
            {"unit_key": "B", "date": "2026-12-01", "metric_key": "die", "value": 3.5},
        ],
        "asof": "2026-12-01",
        "source_name": "hub_ai",
        "budgets": [],
    }


@pytest.mark.parametrize("has_catalog", [True, False], ids=["catalog", "optional"])
async def test_source_metric_catalog_over_mcp(
    monkeypatch: pytest.MonkeyPatch, has_catalog: bool
) -> None:
    server = amoeba_pg_server.build_server("unused", "test-token", 8765)
    if not has_catalog:
        server.remove_tool("amoeba_metrics_catalog")
    app = server.streamable_http_app()
    client = httpx.AsyncClient
    monkeypatch.setattr(
        source.httpx,
        "AsyncClient",
        lambda **kw: client(transport=httpx.ASGITransport(app=app), **kw),
    )
    async with server.session_manager.run():
        metrics = await source.fetch_metric_catalog("http://127.0.0.1:8765/mcp", "test-token")
    if has_catalog:
        assert metrics is not None and {"gas", "die"} <= metrics.keys() and "cng" not in metrics
        assert metrics["gas"]["metric_key"] == "gas"
        assert metrics["gas"]["name"] and metrics["gas"]["definition"]
        assert metrics["gas"]["unit"] == "吨"
    else:
        assert metrics is None
