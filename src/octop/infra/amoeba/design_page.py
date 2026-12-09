"""Schema and atomic in-memory edits for declarative Amoeba pages."""

from __future__ import annotations

from copy import deepcopy
from typing import Annotated, Any, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from octop.infra.errors import ErrorCode, OctopError

NodeId = Annotated[str, Field(pattern=r"^[a-zA-Z][a-zA-Z0-9_-]{0,63}$")]
Title = Annotated[str, Field(max_length=80)]
Dimension = Literal["date", "site", "department"]
ReportSection = Literal[
    "overview",
    "sales",
    "budget",
    "discount",
    "customers",
    "operations",
    "benchmark",
    "assets",
    "charging-volume",
    "service-fees",
    "discount-profit",
]
ComponentKind = Literal[
    "legacy",
    "businessReport",
    "kpis",
    "table",
    "trend",
    "bars",
    "calendar",
    "ranking",
    "comparison",
    "cards",
    "notice",
    "summary",
]
LegacyBlock = Literal[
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

# Each entry describes the combinations implemented by the shared renderer.
# An empty dimension list means a component consumes no grouped binding.
_COMPONENTS: dict[ComponentKind, tuple[int, int, tuple[Dimension, ...]]] = {
    "legacy": (0, 0, ()),
    "businessReport": (0, 0, ()),
    "notice": (0, 0, ()),
    "kpis": (1, 12, ()),
    "summary": (1, 12, ()),
    "cards": (1, 12, ()),
    "table": (1, 12, ("date", "site", "department")),
    "trend": (1, 1, ("date",)),
    "bars": (1, 1, ("date",)),
    "calendar": (1, 1, ("date",)),
    "ranking": (1, 1, ("site", "department")),
    "comparison": (1, 12, ("site", "date", "department")),
}


def component_catalog() -> dict[str, Any]:
    return {
        kind: {
            "minMetrics": minimum,
            "maxMetrics": maximum,
            "dimensions": list(dimensions),
            "emit": list(dimensions),
        }
        for kind, (minimum, maximum, dimensions) in _COMPONENTS.items()
    }


def clean_text(value: str) -> str:
    if any(ord(char) < 32 or 0xD800 <= ord(char) <= 0xDFFF for char in value):
        raise ValueError("expected single-line UTF-8 text")
    return value.strip()


class PageModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class FilterRefs(PageModel):
    date: NodeId | None = None
    site: NodeId | None = None
    department: NodeId | None = None


class ComponentBinding(PageModel):
    id: NodeId
    dimension: Dimension
    period: Literal["selected", "monthToDate"] = "selected"
    filters: FilterRefs | None = None


class PageComponent(PageModel):
    id: NodeId
    title: Title
    kind: ComponentKind
    width: Literal["full", "half"] = "full"
    metrics: list[str] = Field(default_factory=list, max_length=12)
    legacyBlock: LegacyBlock | None = None
    reportSection: ReportSection | None = Field(
        default=None, description="Built-in report section ID, required for businessReport"
    )
    binding: ComponentBinding | None = None
    emit: FilterRefs | None = None
    text: str | None = Field(default=None, max_length=1000)

    @field_validator("title")
    @classmethod
    def validate_title(cls, title: str) -> str:
        return clean_text(title)

    @model_validator(mode="after")
    def validate_capability(self) -> Self:
        minimum, maximum, dimensions = _COMPONENTS[self.kind]
        if not minimum <= len(self.metrics) <= maximum:
            raise ValueError(f"{self.kind} requires {minimum} to {maximum} metrics")
        if len(set(self.metrics)) != len(self.metrics):
            raise ValueError("component metrics must be unique")
        if (self.legacyBlock is not None) != (self.kind == "legacy"):
            raise ValueError("legacyBlock is required only for the legacy component")
        if (self.reportSection is not None) != (self.kind == "businessReport"):
            raise ValueError("reportSection is required only for the businessReport component")
        if self.kind != "legacy" and not self.title:
            raise ValueError("expected a component title")
        if self.kind == "notice":
            if not self.text or not self.text.strip():
                raise ValueError("a notice requires explanatory text")
        elif self.text is not None:
            raise ValueError("text is supported only by notices")
        if self.binding and self.binding.dimension not in dimensions:
            raise ValueError(f"{self.kind} does not support {self.binding.dimension} bindings")
        if self.kind in {"calendar", "ranking", "comparison"} and self.binding is None:
            raise ValueError(f"{self.kind} requires an explicit binding")
        if self.emit:
            dimension = self.binding.dimension if self.binding else None
            for key, _ in self.emit.model_dump(exclude_none=True).items():
                if key != dimension:
                    raise ValueError(f"{self.kind} cannot emit {key} without that binding")
        return self


class PageChapter(PageModel):
    id: NodeId
    title: Title
    components: list[PageComponent] = Field(max_length=48)

    @field_validator("title")
    @classmethod
    def validate_title(cls, title: str) -> str:
        return clean_text(title)


class PageLayout(PageModel):
    schemaVersion: Literal[1]
    chapters: list[PageChapter] = Field(min_length=1, max_length=24)
    topNavChapterIds: list[NodeId] | None = Field(default=None, max_length=24)

    @model_validator(mode="after")
    def validate_references(self) -> Self:
        ids: set[str] = set()
        filters: dict[str, str] = {}
        references: list[tuple[str, str, str]] = []
        for chapter in self.chapters:
            if chapter.id in ids:
                raise ValueError(f"duplicate node ID {chapter.id}")
            ids.add(chapter.id)
            for component in chapter.components:
                if component.id in ids:
                    raise ValueError(f"duplicate node ID {component.id}")
                ids.add(component.id)
                if component.emit:
                    for dimension, key in component.emit.model_dump(exclude_none=True).items():
                        if filters.setdefault(key, dimension) != dimension:
                            raise ValueError(f"filter {key} has inconsistent dimensions")
                if component.binding:
                    binding = component.binding
                    if binding.id in ids:
                        raise ValueError(f"duplicate node ID {binding.id}")
                    ids.add(binding.id)
                    if binding.filters:
                        references.extend(
                            (component.id, dimension, key)
                            for dimension, key in binding.filters.model_dump(
                                exclude_none=True
                            ).items()
                        )
        if self.topNavChapterIds is not None:
            if len(self.topNavChapterIds) != len(set(self.topNavChapterIds)):
                raise ValueError("top navigation chapter IDs must be unique")
            titled_ids = {chapter.id for chapter in self.chapters if chapter.title}
            if not titled_ids.issuperset(self.topNavChapterIds):
                raise ValueError("top navigation IDs must reference titled chapters")
        for component_id, dimension, key in references:
            if filters.get(key) != dimension:
                raise ValueError(
                    f"component {component_id} references unknown {dimension} filter {key}"
                )
        return self


def _invalid(message: str, **details: Any) -> OctopError:
    return OctopError(ErrorCode.AMOEBA_DESIGN_INVALID, message, details=details)


def _validated_page(config: dict[str, Any]) -> dict[str, Any]:
    try:
        page = PageLayout.model_validate(
            {
                "schemaVersion": config.get("schemaVersion"),
                "chapters": config.get("chapters"),
                "topNavChapterIds": config.get("topNavChapterIds"),
            }
        )
    except ValidationError as exc:
        raise _invalid(
            "invalid dashboard page",
            fields=[
                {"path": ".".join(map(str, error["loc"])), "message": error["msg"]}
                for error in exc.errors()
            ],
        ) from exc
    config.update(page.model_dump(exclude_none=True))
    if page.topNavChapterIds is None:
        config.pop("topNavChapterIds", None)
    return config


def normalize_page(config: dict[str, Any]) -> dict[str, Any]:
    page = deepcopy(config)
    if "schemaVersion" in page or "chapters" in page or "topNavChapterIds" in page:
        return _validated_page(page)
    components = [
        {"id": f"section-{index}", **section}
        for index, section in enumerate(page.get("sections", []), 1)
    ] or [
        {
            "id": f"legacy-{block}",
            "title": "",
            "kind": "legacy",
            "legacyBlock": block,
            "width": "full",
        }
        for block in page.get("blocks", [])
    ]
    page.update(
        schemaVersion=1,
        chapters=[
            {"id": "main", "title": page.get("heading", ""), "components": components},
        ],
    )
    return _validated_page(page)


def _find(nodes: list[dict[str, Any]], node_id: str) -> dict[str, Any]:
    for node in nodes:
        if node["id"] == node_id:
            return node
    raise _invalid("dashboard node does not exist", id=node_id)


def _component(
    chapters: list[dict[str, Any]], node_id: str
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    for chapter in chapters:
        nodes = chapter["components"]
        for node in nodes:
            if node["id"] == node_id:
                return nodes, node
    raise _invalid("dashboard component does not exist", id=node_id)


def _insert(nodes: list[dict[str, Any]], index: int, node: dict[str, Any]) -> None:
    if not 0 <= index <= len(nodes):
        raise _invalid("dashboard node position is out of range", index=index)
    nodes.insert(index, node)


class ChapterChanges(PageModel):
    title: Title


class ComponentChanges(PageModel):
    title: Title | None = None
    kind: ComponentKind | None = None
    width: Literal["full", "half"] | None = None
    metrics: list[str] | None = None
    legacyBlock: LegacyBlock | None = None
    reportSection: ReportSection | None = None
    binding: ComponentBinding | None = None
    emit: FilterRefs | None = None
    text: str | None = None


class SetHeading(PageModel):
    op: Literal["set_heading"]
    heading: Title


class AddChapter(PageModel):
    op: Literal["add_chapter"]
    chapter: PageChapter
    index: int | None = None


class UpdateChapter(PageModel):
    op: Literal["update_chapter"]
    id: NodeId
    changes: ChapterChanges


class MoveChapter(PageModel):
    op: Literal["move_chapter"]
    id: NodeId
    index: int


class RemoveChapter(PageModel):
    op: Literal["remove_chapter"]
    id: NodeId


class SetTopNav(PageModel):
    op: Literal["set_top_nav"]
    chapterIds: list[NodeId] = Field(
        max_length=24,
        description="Complete menu in display order. The first chapter opens by default. Use [] to clear it.",
    )


class AddComponent(PageModel):
    op: Literal["add_component"]
    chapterId: NodeId
    component: PageComponent
    index: int | None = None


class UpdateComponent(PageModel):
    op: Literal["update_component"]
    id: NodeId
    changes: ComponentChanges


class MoveComponent(PageModel):
    op: Literal["move_component"]
    id: NodeId
    chapterId: NodeId
    index: int


class RemoveComponent(PageModel):
    op: Literal["remove_component"]
    id: NodeId


PageEdit = Annotated[
    SetHeading
    | AddChapter
    | UpdateChapter
    | MoveChapter
    | RemoveChapter
    | SetTopNav
    | AddComponent
    | UpdateComponent
    | MoveComponent
    | RemoveComponent,
    Field(discriminator="op"),
]


class PageEdits(PageModel):
    operations: list[PageEdit] = Field(min_length=1, max_length=50)


def apply_page_edits(config: dict[str, Any], operations: list[dict[str, Any]]) -> dict[str, Any]:
    """Apply a batch to a copy; validate references against the final layout."""
    try:
        edits = PageEdits.model_validate({"operations": operations}).operations
    except ValidationError as exc:
        raise _invalid(
            "invalid dashboard page edits",
            fields=[
                {"path": ".".join(map(str, error["loc"])), "message": error["msg"]}
                for error in exc.errors()
            ],
        ) from exc
    page = normalize_page(config)
    chapters = page["chapters"]
    for edit in edits:
        if isinstance(edit, SetHeading):
            try:
                page["heading"] = clean_text(edit.heading)
            except ValueError as exc:
                raise _invalid(str(exc), path="heading") from exc
        elif isinstance(edit, AddChapter):
            _insert(
                chapters,
                len(chapters) if edit.index is None else edit.index,
                edit.chapter.model_dump(exclude_none=True),
            )
        elif isinstance(edit, UpdateChapter):
            _find(chapters, edit.id).update(edit.changes.model_dump())
        elif isinstance(edit, (MoveChapter, RemoveChapter)):
            chapter = _find(chapters, edit.id)
            chapters.remove(chapter)
            if isinstance(edit, MoveChapter):
                _insert(chapters, edit.index, chapter)
            elif "topNavChapterIds" in page:
                page["topNavChapterIds"] = [
                    chapter_id for chapter_id in page["topNavChapterIds"] if chapter_id != edit.id
                ]
        elif isinstance(edit, SetTopNav):
            page["topNavChapterIds"] = edit.chapterIds
        elif isinstance(edit, AddComponent):
            nodes = _find(chapters, edit.chapterId)["components"]
            _insert(
                nodes,
                len(nodes) if edit.index is None else edit.index,
                edit.component.model_dump(exclude_none=True),
            )
        elif isinstance(edit, UpdateComponent):
            _, component = _component(chapters, edit.id)
            component.update(edit.changes.model_dump(exclude_unset=True))
        elif isinstance(edit, (MoveComponent, RemoveComponent)):
            nodes, component = _component(chapters, edit.id)
            nodes.remove(component)
            if isinstance(edit, MoveComponent):
                _insert(_find(chapters, edit.chapterId)["components"], edit.index, component)
    return _validated_page(page)
