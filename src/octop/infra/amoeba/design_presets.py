"""Chapter layouts for the built-in Amoeba business reports."""

from __future__ import annotations

from typing import Any

from octop.infra.amoeba.design_page import ReportSection, normalize_page

REPORT_SECTIONS: dict[str, dict[ReportSection, str]] = {
    "oil": {
        "overview": "经营综述",
        "sales": "销售分析",
        "budget": "预算分析",
        "discount": "折扣分析",
        "customers": "客户分析",
        "operations": "运营分析",
        "benchmark": "对标分析",
    },
    "energy": {
        "overview": "经营综述",
        "assets": "设备与站数",
        "charging-volume": "充电量分析",
        "service-fees": "服务费分析",
        "discount-profit": "折扣与毛利",
    },
}


def upgrade_preset_config(
    target_id: str, version_id: str | None, config: dict[str, Any]
) -> dict[str, Any]:
    sections = REPORT_SECTIONS.get(target_id)
    if sections is None or version_id != f"v3-{target_id}":
        return config
    # Match the original seed, including its optional API defaults when present.
    defaults: dict[str, Any] = {"chartStyle": "bars", "sections": []}
    if (defaults | config) != {
        **defaults,
        "template": target_id,
        "heading": "",
        "metrics": [],
        "blocks": ["kpis", "trend", "details", "ranks", "drilldown", "station"],
    }:
        return config
    return normalize_page(
        {
            **config,
            "schemaVersion": 1,
            "topNavChapterIds": list(sections),
            "chapters": [
                {
                    "id": section_id,
                    "title": title,
                    "components": [
                        {
                            "id": f"report-{section_id}",
                            "kind": "businessReport",
                            "title": title,
                            "reportSection": section_id,
                        }
                    ],
                }
                for section_id, title in sections.items()
            ],
        }
    )
