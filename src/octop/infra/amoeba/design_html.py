"""Bounded, static inspection of a user-provided HTML layout reference."""

from __future__ import annotations

import json
import re
from collections.abc import Iterator
from dataclasses import dataclass, field
from html.parser import HTMLParser
from typing import Any

from octop.config import DEFAULT_MAX_UPLOAD_MB, upload_mb_to_bytes
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.migration.relaxed_json import loads as load_literal

MAX_HTML_BYTES = upload_mb_to_bytes(DEFAULT_MAX_UPLOAD_MB)
_MAX_LAYOUT_JSON = 256 * 1024
_MAX_SECTIONS = 32
_MAX_COMPONENTS = 32
_MAX_HEADERS = 16
_MAX_LABEL = 100
_DEFINITION = re.compile(r"(?m)^[ \t]*(?:const|let|var)[ \t]+CONFIG[ \t]*=[ \t]*(?=\{)")
_NAV_DEFINITION = re.compile(r"(?m)^[ \t]*(?:const|let|var)[ \t]+groups[ \t]*=[ \t]*(?=\[\s*\{)")
_ARRAY_END = re.compile(r"\]\s*;")
_KIND = re.compile(r"[A-Za-z][A-Za-z0-9_-]{0,37}\Z")
_VOID = frozenset(
    {
        "area",
        "base",
        "br",
        "col",
        "embed",
        "hr",
        "img",
        "input",
        "link",
        "meta",
        "param",
        "source",
        "track",
        "wbr",
    }
)
_SKIP = frozenset({"style", "noscript", "template", "iframe", "svg", "textarea", "td"})
_HIDDEN_STYLE = re.compile(r"\b(?:display\s*:\s*none|visibility\s*:\s*hidden)\b", re.I)
_INTERACTIONS = {
    "select_date": re.compile(
        r"(?:点击|选择|点任一)[^。；;]{0,20}(?:日期|日历)|date.{0,12}(?:select|click)", re.I
    ),
    "select_site": re.compile(
        r"(?:点击|选择|点一下)[^。；;]{0,20}(?:分公司|站点|公司)|site.{0,12}(?:select|click)", re.I
    ),
    "drilldown": re.compile(r"下钻|穿透|drill.?down", re.I),
    "sort": re.compile(r"排序|\bsort", re.I),
    "filter": re.compile(r"筛选|\bfilter", re.I),
    "expand": re.compile(r"展开|折叠|\bexpand|\bcollapse", re.I),
    "reset": re.compile(r"重置|回到全省|\breset", re.I),
}


def _label(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    return " ".join(value[: _MAX_LABEL * 2].split())[:_MAX_LABEL]


def _hints(value: str) -> list[str]:
    return [name for name, pattern in _INTERACTIONS.items() if pattern.search(value)]


def _layout_blocks(source: str) -> Iterator[tuple[str, list[Any]]]:
    """Recognize strict JSON design metadata; JavaScript expressions are ignored."""
    decoder = json.JSONDecoder()
    for index, match in enumerate(_DEFINITION.finditer(source)):
        if index >= 8:
            break
        try:
            layout, end = decoder.raw_decode(source[match.end() : match.end() + _MAX_LAYOUT_JSON])
        except (ValueError, RecursionError):
            continue
        # Only accept a complete literal declaration. Ignore trailing expressions.
        tail = source[match.end() + end : match.end() + end + 40].lstrip()
        if not tail.startswith(";") or not isinstance(layout, dict):
            continue
        blocks = layout.get("blocks")
        if isinstance(blocks, list):
            meta = layout.get("meta")
            yield _label(meta.get("title") if isinstance(meta, dict) else None), blocks


@dataclass
class _Section:
    title: str
    source: str
    components: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class _Element:
    tag: str
    skipped: bool
    section: _Section | None = None
    component: dict[str, Any] | None = None
    text: str | None = None


class _ReferenceParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.title = ""
        self.dynamic = False
        self.truncated = False
        self.stack: list[_Element] = []
        self.markup: list[_Section] = []
        self.layout: list[_Section] = []

    def _chapter(self, title: str, source: str) -> _Section:
        section = _Section(title, source)
        sections = self.markup if source == "markup" else self.layout
        if len(sections) < _MAX_SECTIONS:
            sections.append(section)
        else:
            self.truncated = True
        return section

    def _component(self, section: _Section, **component: Any) -> dict[str, Any]:
        if len(section.components) < _MAX_COMPONENTS:
            section.components.append(component)
        else:
            self.truncated = True
        return component

    def _current_chapter(self) -> _Section:
        for element in reversed(self.stack):
            if element.section:
                return element.section
        return self.markup[-1] if self.markup else self._chapter("", "markup")

    def _layout(self, source: str) -> None:
        for title, blocks in _layout_blocks(source):
            if not blocks or not any(
                isinstance(block, dict) and block.get("type") == "section" for block in blocks
            ):
                continue
            if title:
                self.title = title
            section = None
            for block in blocks:
                if not isinstance(block, dict):
                    continue
                kind = block.get("type")
                if not isinstance(kind, str) or not _KIND.fullmatch(kind):
                    continue
                label = _label(block.get("title")) or _label(block.get("label"))
                if kind == "section":
                    section = self._chapter(label, "layout_json")
                    continue
                if section is None:
                    section = self._chapter("", "layout_json")
                component = self._component(section, kind=kind, title=label)
                span = block.get("span")
                if type(span) is int and 1 <= span <= 12:
                    component["span"] = span
                for source_key, output_key in (("columns", "headers"), ("tabs", "tabs")):
                    items = block.get(source_key)
                    if isinstance(items, list):
                        labels = [
                            _label(item.get("label") or item.get("title") or item.get("header"))
                            if isinstance(item, dict)
                            else _label(item)
                            for item in items[:_MAX_HEADERS]
                        ]
                        if labels := [label for label in labels if label]:
                            component[output_key] = labels
                notes = block.get("footNote")
                if isinstance(notes, str) and (hints := _hints(notes[:2000])):
                    component["interactions"] = hints
            return
        # Some references build a sidebar from a literal array instead of CONFIG.
        if "groups.map" not in source:
            return
        match = _NAV_DEFINITION.search(source)
        if not match:
            return
        end = _ARRAY_END.search(source, match.end(), match.end() + _MAX_LAYOUT_JSON)
        if not end:
            return
        try:
            groups = load_literal(source[match.end() : end.start() + 1])
        except (ValueError, RecursionError):
            return
        if not isinstance(groups, list):
            return
        for group in groups:
            if not isinstance(group, dict) or not isinstance(group.get("items"), list):
                continue
            title = _label(group.get("t"))
            items = [
                _label(item[1])
                for item in group["items"]
                if isinstance(item, list) and len(item) == 2 and isinstance(item[0], str)
            ]
            if title and any(items):
                chapter = self._chapter(title, "navigation")
                for label in items:
                    if label:
                        self._component(
                            chapter, kind="control", title=label, interactions=["click"]
                        )

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if len(self.stack) >= 128:
            self.truncated = True
            return
        attributes = dict(attrs)
        hidden = (
            "hidden" in attributes
            or attributes.get("aria-hidden") == "true"
            or (tag == "input" and attributes.get("type") == "hidden")
            or _HIDDEN_STYLE.search(attributes.get("style") or "") is not None
        )
        skipped = tag in _SKIP or hidden or bool(self.stack and self.stack[-1].skipped)
        element = _Element(tag, skipped)
        if tag == "script":
            self.dynamic = True
            element.skipped = True
            script_type = (attributes.get("type") or "").lower()
            if (
                not self.layout
                and "src" not in attributes
                and script_type in {"", "text/javascript", "application/javascript", "module"}
            ):
                element.text = ""
        elif not skipped:
            if tag in {"section", "article"} or attributes.get("role") == "tabpanel":
                element.section = self._chapter(_label(attributes.get("aria-label")), "markup")
            if tag in {
                "title",
                "h1",
                "h2",
                "h3",
                "h4",
                "h5",
                "h6",
                "th",
                "caption",
                "summary",
                "button",
            } and (tag != "th" or not any(parent.tag == "tbody" for parent in self.stack)):
                element.text = ""
            if tag in {"table", "canvas", "details", "select", "input"}:
                element.component = self._component(
                    self._current_chapter(),
                    kind=tag,
                    title=_label(attributes.get("aria-label")),
                )
                if tag in {"select", "input"}:
                    element.component["interactions"] = ["filter"]
                elif tag == "details":
                    element.component["interactions"] = ["expand"]
            if "onclick" in attributes or attributes.get("role") == "button":
                element.component = element.component or self._component(
                    self._current_chapter(),
                    kind="control",
                    title=_label(attributes.get("aria-label")),
                )
                element.component.setdefault("interactions", ["click"])
        if tag not in _VOID:
            self.stack.append(element)

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.handle_starttag(tag, attrs)
        if tag not in _VOID:
            self.handle_endtag(tag)

    def handle_data(self, data: str) -> None:
        if not self.stack:
            return
        if self.stack[-1].tag == "script":
            if self.stack[-1].text is not None:
                self._layout(data)
            return
        if self.stack[-1].skipped:
            return
        for element in reversed(self.stack):
            if element.text is not None:
                element.text += data[: max(0, _MAX_LABEL * 2 - len(element.text))]
                return

    def handle_endtag(self, tag: str) -> None:
        for index in range(len(self.stack) - 1, -1, -1):
            if self.stack[index].tag == tag:
                break
        else:
            return
        elements = self.stack[index:]
        for element in reversed(elements):
            self.stack.pop()
            text = _label(element.text)
            if element.skipped or not text:
                continue
            if element.tag in {"title", "h1"}:
                if not self.title:
                    self.title = text
            elif element.tag in {"h2", "h3", "h4", "h5", "h6"}:
                chapter = self._current_chapter()
                if not chapter.title:
                    chapter.title = text
                elif element.tag == "h2" and not any(item.section for item in self.stack):
                    self._chapter(text, "markup")
                else:
                    self._component(chapter, kind="heading", title=text)
            elif element.tag in {"th", "caption", "summary"}:
                container = next(
                    (item.component for item in reversed(self.stack) if item.component), None
                )
                if container:
                    if element.tag == "th":
                        headers = container.setdefault("headers", [])
                        if text not in headers and len(headers) < _MAX_HEADERS:
                            headers.append(text)
                    else:
                        container["title"] = container["title"] or text
            elif element.tag == "button":
                control = element.component or self._component(
                    self._current_chapter(),
                    kind="control",
                    title=text,
                )
                control["title"] = control["title"] or text
                control.setdefault("interactions", ["click"])


def check_html_size(size: int) -> None:
    if size > MAX_HTML_BYTES:
        raise OctopError.localized(
            ErrorCode.ATTACHMENT_TOO_LARGE,
            max_mb=MAX_HTML_BYTES // (1024 * 1024),
            details={"max_bytes": MAX_HTML_BYTES, "size_bytes": size},
        )


def _parse(source: str) -> tuple[str, list[dict[str, Any]], list[str]]:
    if len(source) * 4 > MAX_HTML_BYTES:
        check_html_size(len(source.encode("utf-8")))
    parser = _ReferenceParser()
    parser.feed(source)
    parser.close()
    sections = [
        {
            "id": f"section-{index}",
            "title": section.title,
            "source": section.source,
            "components": section.components,
        }
        for index, section in enumerate(
            [
                section
                for section in parser.layout or parser.markup
                if section.title or section.components
            ],
            1,
        )
    ]
    warnings = []
    if parser.dynamic:
        warnings.append("script_rendered_sections_or_interactions_may_be_missing")
    if parser.truncated:
        warnings.append("layout_outline_truncated")
    if not sections:
        warnings.append("no_static_sections_detected")
    return parser.title, sections, warnings


def html_outline(source: str) -> dict[str, Any]:
    title, sections, warnings = _parse(source)
    return {
        "title": title,
        "sections": [
            {
                "id": section["id"],
                "title": section["title"],
                "source": section["source"],
                "component_count": len(section["components"]),
            }
            for section in sections
        ],
        "warnings": warnings,
    }


def html_section(source: str, section_id: str) -> dict[str, Any]:
    _, sections, warnings = _parse(source)
    for section in sections:
        if section["id"] == section_id:
            return {"section": section, "warnings": warnings}
    raise OctopError(
        ErrorCode.AMOEBA_DESIGN_INVALID,
        "HTML section does not exist",
        details={"section_id": section_id},
    )
