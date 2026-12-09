from copy import deepcopy

import pytest

from octop.infra.amoeba.design_config import validate_config
from octop.infra.amoeba.design_page import apply_page_edits, normalize_page
from octop.infra.errors import ErrorCode, OctopError


def test_renames_one_native_block_and_keeps_neighbor_layout_and_id() -> None:
    old = {
        "template": "finance",
        "heading": "Finance",
        "blocks": ["gross", "trend", "discounts", "ranks", "drilldown"],
        "metrics": ["gas"],
        "chartStyle": "bars",
    }
    expected = normalize_page(old)
    expected["chapters"][0]["components"][1]["title"] = "Daily finance trend"
    edited = apply_page_edits(
        old,
        [
            {
                "op": "update_component",
                "id": "legacy-trend",
                "changes": {"title": "Daily finance trend"},
            }
        ],
    )
    assert edited == expected
    assert "chapters" not in old
    assert [node["id"] for node in edited["chapters"][0]["components"]] == [
        f"legacy-{block}" for block in old["blocks"]
    ]
    validate_config(edited, frame=False, metric_keys={"gas"})


def test_legacy_custom_sections_keep_precedence_when_reordered_between_chapters() -> None:
    old = {
        "template": "custom",
        "heading": "Fuel",
        "blocks": ["kpis"],
        "metrics": [],
        "sections": [
            {"title": "KPI", "kind": "kpis", "metrics": ["gas"], "width": "full"},
            {"title": "Trend", "kind": "trend", "metrics": ["die"], "width": "half"},
        ],
    }
    edited = apply_page_edits(
        old,
        [
            {"op": "add_chapter", "chapter": {"id": "detail", "title": "Detail", "components": []}},
            {"op": "move_component", "id": "section-2", "chapterId": "detail", "index": 0},
            {"op": "move_chapter", "id": "detail", "index": 0},
            {"op": "set_heading", "heading": "Fuel performance"},
        ],
    )
    assert edited["heading"] == "Fuel performance"
    assert edited["sections"] == old["sections"]
    assert [
        [chapter["id"], chapter["title"], chapter["components"]] for chapter in edited["chapters"]
    ] == [
        ["detail", "Detail", [{"id": "section-2", **old["sections"][1]}]],
        ["main", "Fuel", [{"id": "section-1", **old["sections"][0]}]],
    ]


def _calendar_and_ranking() -> dict:
    return {
        "template": "custom",
        "heading": "Fuel",
        "blocks": [],
        "metrics": [],
        "schemaVersion": 1,
        "chapters": [
            {
                "id": "main",
                "title": "Fuel",
                "components": [
                    {
                        "id": "calendar",
                        "title": "Calendar",
                        "kind": "calendar",
                        "metrics": ["gas"],
                        "binding": {
                            "id": "daily-fuel",
                            "dimension": "date",
                            "period": "monthToDate",
                            "filters": {"site": "selected-site"},
                        },
                        "emit": {"date": "selected-day"},
                    },
                    {
                        "id": "ranking",
                        "title": "Ranking",
                        "kind": "ranking",
                        "metrics": ["gas"],
                        "binding": {
                            "id": "site-fuel",
                            "dimension": "site",
                            "filters": {"date": "selected-day"},
                        },
                        "emit": {"site": "selected-site"},
                    },
                ],
            }
        ],
    }


def test_linked_filter_removal_requires_fixing_references_in_the_same_batch() -> None:
    page = _calendar_and_ranking()
    original = deepcopy(page)
    remove = {"op": "remove_component", "id": "calendar"}

    with pytest.raises(OctopError) as error:
        apply_page_edits(page, [remove])
    assert error.value.code == ErrorCode.AMOEBA_DESIGN_INVALID
    assert page == original

    result = apply_page_edits(
        page,
        [
            remove,
            {
                "op": "update_component",
                "id": "ranking",
                "changes": {
                    "binding": {"id": "site-fuel", "dimension": "site"},
                },
            },
        ],
    )
    assert result["chapters"][0]["components"] == [
        {
            "id": "ranking",
            "title": "Ranking",
            "kind": "ranking",
            "metrics": ["gas"],
            "width": "full",
            "binding": {"id": "site-fuel", "dimension": "site", "period": "selected"},
            "emit": {"site": "selected-site"},
        }
    ]


def test_unavailable_dimensions_and_unknown_mcp_keys_are_rejected() -> None:
    page = _calendar_and_ranking()
    with pytest.raises(OctopError) as error:
        apply_page_edits(
            page,
            [
                {
                    "op": "update_component",
                    "id": "ranking",
                    "changes": {
                        "binding": {"id": "channel-fuel", "dimension": "channel"},
                    },
                }
            ],
        )
    assert error.value.code == ErrorCode.AMOEBA_DESIGN_INVALID
    valid = validate_config(page, frame=False, metric_keys={"gas"})
    assert valid.model_dump()["chapters"][0]["components"][1]["metrics"] == ["gas"]
    with pytest.raises(OctopError) as error:
        validate_config(page, frame=False, metric_keys={"die"})
    assert error.value.details == {"metrics": ["gas"]}


def test_top_navigation_is_ordered_version_scoped_and_uses_first_chapter_as_default() -> None:
    page = {
        "template": "custom",
        "heading": "Fuel",
        "blocks": [],
        "metrics": [],
        "schemaVersion": 1,
        "chapters": [
            {"id": "main", "title": "Main", "components": []},
            {"id": "detail", "title": "Detail", "components": []},
        ],
    }
    edited = apply_page_edits(page, [{"op": "set_top_nav", "chapterIds": ["detail", "main"]}])
    assert edited["topNavChapterIds"] == ["detail", "main"]
    assert normalize_page(edited)["topNavChapterIds"][0] == "detail"
    assert "topNavChapterIds" not in normalize_page(page)
    assert "topNavChapterIds" not in validate_config(
        page, frame=False, metric_keys=set()
    ).model_dump(exclude_none=True)


@pytest.mark.parametrize("chapter_ids", [["main", "main"], ["missing"], ["untitled"]])
def test_top_navigation_rejects_duplicate_missing_or_untitled_chapters(
    chapter_ids: list[str],
) -> None:
    page = {
        "template": "custom",
        "heading": "Fuel",
        "blocks": [],
        "metrics": [],
        "schemaVersion": 1,
        "chapters": [
            {"id": "main", "title": "Main", "components": []},
            {"id": "untitled", "title": "  ", "components": []},
        ],
    }
    with pytest.raises(OctopError):
        apply_page_edits(page, [{"op": "set_top_nav", "chapterIds": chapter_ids}])


def test_removing_chapter_prunes_its_top_navigation_registration() -> None:
    page = {
        "template": "custom",
        "heading": "Fuel",
        "blocks": [],
        "metrics": [],
        "schemaVersion": 1,
        "chapters": [
            {"id": "main", "title": "Main", "components": []},
            {"id": "detail", "title": "Detail", "components": []},
        ],
        "topNavChapterIds": ["detail", "main"],
    }
    edited = apply_page_edits(page, [{"op": "remove_chapter", "id": "detail"}])
    assert edited["topNavChapterIds"] == ["main"]


@pytest.mark.parametrize(
    "changes",
    [
        {"reportSection": None},
        {"reportSection": "missing"},
        {"reportSection": "charging-volume"},
        {"kind": "notice", "text": "Notice"},
        {"metrics": ["gas"]},
        {"binding": {"id": "days", "dimension": "date"}},
    ],
    ids=["required", "unknown", "wrong-template", "wrong-kind", "metrics", "binding"],
)
def test_business_report_component_rejects_invalid_section_or_binding(changes: dict) -> None:
    config = {
        "template": "oil",
        "heading": "",
        "blocks": [],
        "metrics": [],
        "schemaVersion": 1,
        "chapters": [
            {
                "id": "overview",
                "title": "Overview",
                "components": [
                    {
                        "id": "report-overview",
                        "title": "Overview",
                        "kind": "businessReport",
                        "reportSection": "overview",
                        **changes,
                    }
                ],
            }
        ],
    }
    with pytest.raises(OctopError) as error:
        validate_config(config, frame=False, metric_keys={"gas"})
    assert error.value.code == ErrorCode.AMOEBA_DESIGN_INVALID
