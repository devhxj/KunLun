import json

import pytest

from octop.infra.amoeba import design_html
from octop.infra.errors import ErrorCode, OctopError


def test_extracts_chapters_from_layout_literal_without_leaking_demo_data() -> None:
    source = """
    <html><body><div id="grid"></div>
    <script>const DATA = {"secret":"raw-branch-sales"};</script>
    <script>
    const CONFIG = {
      "meta": {"title": "Non-fuel dashboard", "subtitle": "secret-date-data"},
      "blocks": [
        {"type": "section", "title": "Channels"},
        {"type": "table", "title": "Margin", "span": 7,
         "columns": [{"label": "Channel"}, {"header": "Gross profit"}],
         "data": [123987.84], "footNote": "Sort before drilldown: private-instructions"},
        {"type": "section", "title": "Discounts"},
        {"type": "discCalendar", "title": "Calendar", "span": 12,
         "footNote": "点击日期，选择分公司，再回到全省",
         "tabs": [{"label": "Summary"}, {"label": "Branches"}]}
      ]
    };
    window.fetch('https://secret.invalid');
    </script></body></html>
    """
    assert design_html.html_outline(source) == {
        "title": "Non-fuel dashboard",
        "sections": [
            {"id": "section-1", "title": "Channels", "source": "layout_json", "component_count": 1},
            {
                "id": "section-2",
                "title": "Discounts",
                "source": "layout_json",
                "component_count": 1,
            },
        ],
        "warnings": ["script_rendered_sections_or_interactions_may_be_missing"],
    }
    channel = design_html.html_section(source, "section-1")
    assert channel["section"]["components"] == [
        {
            "kind": "table",
            "title": "Margin",
            "span": 7,
            "headers": ["Channel", "Gross profit"],
            "interactions": ["drilldown", "sort"],
        }
    ]
    discounts = design_html.html_section(source, "section-2")
    assert discounts["section"]["components"] == [
        {
            "kind": "discCalendar",
            "title": "Calendar",
            "span": 12,
            "tabs": ["Summary", "Branches"],
            "interactions": ["select_date", "select_site", "reset"],
        }
    ]
    output = json.dumps([channel, discounts])
    for private in (
        "raw-branch-sales",
        "secret-date-data",
        "private-instructions",
        "123987.84",
        "secret.invalid",
    ):
        assert private not in output


def test_reads_visible_markup_without_row_values_or_hidden_and_scripted_content() -> None:
    source = """
    <article>
        <h2>Actuals</h2>
        <table>
            <caption>Revenue by station</caption>
            <thead><tr><th>Station</th><th>Revenue</th></tr></thead>
            <tbody><tr><th>Confidential station</th><td>123456</td></tr></tbody>
        </table>
        <details><summary>Breakdown</summary><p>private numbers</p></details>
        <button onclick="external()">Open detail</button>
        <section hidden><h2>Hidden content</h2></section>
        <div style="visibility:hidden"><h3>Hidden inline content</h3></div>
        <iframe src="https://forbidden.invalid"></iframe>
        <script>const CONFIG = buildConfig();</script>
    </article>
    """
    result = design_html.html_section(source, "section-1")
    assert result == {
        "section": {
            "id": "section-1",
            "title": "Actuals",
            "source": "markup",
            "components": [
                {"kind": "table", "title": "Revenue by station", "headers": ["Station", "Revenue"]},
                {"kind": "details", "title": "Breakdown", "interactions": ["expand"]},
                {"kind": "control", "title": "Open detail", "interactions": ["click"]},
            ],
        },
        "warnings": ["script_rendered_sections_or_interactions_may_be_missing"],
    }


def test_reports_oversize_unknown_section_and_dynamic_only_layout(monkeypatch) -> None:
    with pytest.raises(OctopError) as missing:
        design_html.html_section("<h2>Only section</h2>", "section-2")
    assert missing.value.code == ErrorCode.AMOEBA_DESIGN_INVALID
    assert missing.value.details == {"section_id": "section-2"}
    assert design_html.html_outline('<div id="app"></div><script src="/remote.js"></script>') == {
        "title": "",
        "sections": [],
        "warnings": [
            "script_rendered_sections_or_interactions_may_be_missing",
            "no_static_sections_detected",
        ],
    }

    monkeypatch.setattr(design_html, "MAX_HTML_BYTES", 30)
    with pytest.raises(OctopError) as oversize:
        design_html.html_outline("<h2>中文中文中文中文中文</h2>")
    assert oversize.value.code == ErrorCode.ATTACHMENT_TOO_LARGE
    assert oversize.value.details == {"max_bytes": 30, "size_bytes": 39}


def test_station_sidebar_exposes_only_literal_group_and_view_titles() -> None:
    html = """<title>站级阿米巴经营看板</title><script>
        function otherChart() {
            var groups = [];
        }
        var groups = [
          { k:'biz', t:'01 非油经营', items:[['sale_cum','累计销售'],['sale_day','当日销售']] },
          { k:'inv', t:'02 非油库存', items:[['inventory','整体库存']] }
        ];
        sidebar.innerHTML = groups.map(render);
        window.secretTotals = [345678];
    </script>"""
    assert [section["title"] for section in design_html.html_outline(html)["sections"]] == [
        "01 非油经营",
        "02 非油库存",
    ]
    items = design_html.html_section(html, "section-1")["section"]["components"]
    assert [item["title"] for item in items] == ["累计销售", "当日销售"]
    expression = html.replace("'累计销售'", "getPrivateTitle()")
    assert design_html.html_outline(expression)["sections"] == []
