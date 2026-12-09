"""Declarative configuration consumed by the V3 dashboard renderer."""

from __future__ import annotations

from typing import Any, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from octop.infra.amoeba.design_page import (
    LegacyBlock as TabBlock,
)
from octop.infra.amoeba.design_page import (
    NodeId,
    PageChapter,
    PageLayout,
)
from octop.infra.amoeba.design_page import (
    apply_page_edits as apply_page_edits,
)
from octop.infra.amoeba.design_page import (
    clean_text as clean_text,
)
from octop.infra.amoeba.design_page import (
    component_catalog as component_catalog,
)
from octop.infra.amoeba.design_page import (
    normalize_page as normalize_page,
)
from octop.infra.amoeba.design_presets import REPORT_SECTIONS
from octop.infra.errors import ErrorCode, OctopError

TabTemplate = Literal["core", "oil", "nonoil", "energy", "finance", "pay", "custom"]
_TOPIC_BLOCKS = frozenset({"kpis", "trend", "details", "ranks", "drilldown", "station"})
_TEMPLATE_BLOCKS: dict[TabTemplate, frozenset[str]] = {
    "core": frozenset({"summary", "kpis", "sales", "gross", "trend"}),
    "oil": _TOPIC_BLOCKS,
    "nonoil": _TOPIC_BLOCKS,
    "energy": _TOPIC_BLOCKS,
    "finance": _TOPIC_BLOCKS | {"gross", "discounts"},
    "pay": _TOPIC_BLOCKS,
    "custom": frozenset({"kpis", "trend", "details"}),
}


class FrameConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    title: str = Field(max_length=80)
    accent: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    density: Literal["comfortable", "compact"]
    headerStyle: Literal["plain", "tinted"] = "plain"

    @field_validator("title")
    @classmethod
    def validate_title(cls, title: str) -> str:
        return clean_text(title)


class MetricSection(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    title: str = Field(max_length=80)
    kind: Literal["kpis", "table", "trend", "bars"]
    metrics: list[str] = Field(min_length=1, max_length=12)
    width: Literal["full", "half"] = "full"

    @field_validator("title")
    @classmethod
    def validate_title(cls, title: str) -> str:
        if not (title := clean_text(title)):
            raise ValueError("expected a section title")
        return title

    @model_validator(mode="after")
    def validate_bindings(self) -> Self:
        if len(self.metrics) != len(set(self.metrics)):
            raise ValueError("section metrics must be unique")
        if self.kind in {"trend", "bars"} and len(self.metrics) != 1:
            raise ValueError("a time series binds one metric")
        return self


class TabConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    template: TabTemplate
    heading: str = Field(max_length=80)
    metrics: list[str] = Field(max_length=64)
    blocks: list[TabBlock] = Field(max_length=10)
    chartStyle: Literal["table", "bars"] = "bars"
    sections: list[MetricSection] = Field(default_factory=list, max_length=24)
    schemaVersion: Literal[1] | None = None
    chapters: list[PageChapter] | None = None
    topNavChapterIds: list[NodeId] | None = Field(default=None, max_length=24)

    @model_validator(mode="after")
    def validate_page(self) -> Self:
        if any(
            value is not None
            for value in (self.schemaVersion, self.chapters, self.topNavChapterIds)
        ):
            PageLayout.model_validate(
                {
                    "schemaVersion": self.schemaVersion,
                    "chapters": self.chapters,
                    "topNavChapterIds": self.topNavChapterIds,
                }
            )
        report_sections = REPORT_SECTIONS.get(self.template, {})
        for chapter in self.chapters or []:
            for component in chapter.components:
                if (
                    component.reportSection is not None
                    and component.reportSection not in report_sections
                ):
                    raise ValueError("reportSection must belong to the tab's report template")
        return self

    @field_validator("heading")
    @classmethod
    def validate_heading(cls, heading: str) -> str:
        return clean_text(heading)

    @field_validator("metrics", "blocks")
    @classmethod
    def require_unique(cls, values: list[str]) -> list[str]:
        if len(set(values)) != len(values):
            raise ValueError("values must be unique")
        return values


def validate_config(
    config: dict[str, Any], *, frame: bool, metric_keys: set[str]
) -> FrameConfig | TabConfig:
    try:
        if frame:
            return FrameConfig.model_validate(config)
        tab = TabConfig.model_validate(config)
    except ValidationError as exc:
        raise OctopError(
            ErrorCode.AMOEBA_DESIGN_INVALID,
            "invalid dashboard configuration",
            details={"fields": [".".join(map(str, error["loc"])) for error in exc.errors()]},
        ) from exc
    if unsupported := set(tab.blocks) - _TEMPLATE_BLOCKS[tab.template]:
        raise OctopError(
            ErrorCode.AMOEBA_DESIGN_INVALID,
            "unsupported dashboard blocks for this template",
            details={"template": tab.template, "blocks": sorted(unsupported)},
        )
    bindings = set(tab.metrics)
    if not tab.chapters:
        bindings.update(metric for section in tab.sections for metric in section.metrics)
    if tab.chapters:
        for chapter in tab.chapters:
            for component in chapter.components:
                if (
                    component.legacyBlock
                    and component.legacyBlock not in _TEMPLATE_BLOCKS[tab.template]
                ):
                    raise OctopError(
                        ErrorCode.AMOEBA_DESIGN_INVALID,
                        "unsupported legacy block for this template",
                        details={"template": tab.template, "nodeId": component.id},
                    )
                bindings.update(component.metrics)
    if unknown := bindings - metric_keys:
        raise OctopError(
            ErrorCode.AMOEBA_DESIGN_INVALID,
            "unknown dashboard metric keys",
            details={"metrics": sorted(unknown)},
        )
    return tab
