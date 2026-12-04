"""Declarative configuration consumed by the V3 dashboard renderer."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from octop.infra.errors import ErrorCode, OctopError

TabTemplate = Literal["core", "oil", "nonoil", "energy", "finance", "pay", "custom"]
TabBlock = Literal[
    "summary",
    "kpis",
    "sales",
    "gross",
    "trend",
    "details",
    "discounts",
    "ranks",
    "drilldown",
    "station",
]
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


class TabConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    template: TabTemplate
    heading: str = Field(max_length=80)
    metrics: list[str] = Field(max_length=64)
    blocks: list[TabBlock] = Field(max_length=10)
    chartStyle: Literal["table", "bars"] = "bars"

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


def clean_text(value: str) -> str:
    if any(ord(char) < 32 or 0xD800 <= ord(char) <= 0xDFFF for char in value):
        raise ValueError("expected single-line UTF-8 text")
    return value.strip()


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
    if unknown := set(tab.metrics) - metric_keys:
        raise OctopError(
            ErrorCode.AMOEBA_DESIGN_INVALID,
            "unknown dashboard metric keys",
            details={"metrics": sorted(unknown)},
        )
    return tab
