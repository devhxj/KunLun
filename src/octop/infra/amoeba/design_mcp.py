"""Draft-bound structured tools for private Amoeba design experts."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from datetime import date
from math import isfinite
from pathlib import PurePosixPath
from typing import TYPE_CHECKING, Annotated, Any, Literal

from langchain_core.tools import StructuredTool
from langgraph.config import get_config
from pydantic import BaseModel, ConfigDict, Field

from octop.infra.agents.experts.amoeba_design import TAB_EXPERT_TARGET, design_expert_target
from octop.infra.agents.security.hitl_session import current_hitl_thread_id
from octop.infra.amoeba import source
from octop.infra.amoeba.design import AmoebaDesign
from octop.infra.amoeba.design_page import PageEdits
from octop.infra.amoeba.live import require_source_catalog
from octop.infra.amoeba.settings_store import AmoebaSourceSettingsStore
from octop.infra.amoeba.shared_boards import SharedBoardAccess
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.identity import User

if TYPE_CHECKING:
    from octop_harness.backends.workspace import BackendWorkspace

    from octop.infra.db.repos.amoeba_design import DesignVersion
    from octop.infra.db.services import SharedServices

AMOEBA_DESIGN_MCP = "amoeba_design"
_PageLimit = Annotated[int, Field(ge=1, le=25)]
_PageOffset = Annotated[int, Field(ge=0)]
_Revision = Annotated[int, Field(ge=0)]
_OperationId = Annotated[str, Field(min_length=1, max_length=128)]


def _search_page[T](
    entries: dict[str, T], search: str, offset: int, limit: int
) -> tuple[dict[str, T], dict[str, Any]]:
    words = search.casefold().split()
    matches = [
        key
        for key, value in sorted(entries.items())
        if all(word in f"{key} {value}".casefold() for word in words)
    ]
    next_offset = offset + limit
    truncated = next_offset < len(matches)
    return {key: entries[key] for key in matches[offset:next_offset]}, {
        "total": len(matches),
        "truncated": truncated,
        "next_offset": next_offset if truncated else None,
    }


class _FrameChanges(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    title: str | None = Field(default=None, max_length=80)
    accent: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")
    density: Literal["comfortable", "compact"] | None = None
    headerStyle: Literal["plain", "tinted"] | None = None


class _SetFrame(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    op: Literal["setFrame"]
    changes: _FrameChanges


class _TabEditArgs(PageEdits):
    """Page edits include set_top_nav with ordered chapterIds; its first ID is the default chapter."""

    expected_revision: int = Field(ge=0)
    operation_id: str = Field(min_length=1, max_length=128)


class _FrameEditArgs(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    expected_revision: int = Field(ge=0)
    operation_id: str = Field(min_length=1, max_length=128)
    operations: list[_SetFrame] = Field(min_length=1, max_length=50)


def build_design_mcp_tools(
    services: SharedServices,
    *,
    user_id: int,
    agent_id: str,
    target: str = TAB_EXPERT_TARGET,
    workspace: BackendWorkspace | None = None,
) -> list[StructuredTool]:
    store = AmoebaSourceSettingsStore.from_services(services)
    design = AmoebaDesign(services)
    repos = services.repos
    access = SharedBoardAccess(repos)

    def bound_draft(*, writing: bool = False) -> tuple[User, DesignVersion]:
        owner = repos.user_repo.get(user_id)
        if owner is None or owner.disabled:
            raise OctopError.localized(ErrorCode.FORBIDDEN)
        user = User(
            owner.id,
            owner.username,
            owner.role,
            owner.display_name,
            owner.locale,
            owner.permissions,
        )
        thread_id = current_hitl_thread_id()
        thread = repos.thread_repo.get(thread_id) if thread_id else None
        agent = repos.agent_repo.get(agent_id)
        if (
            thread is None
            or thread.agent_id != agent_id
            or thread.user_id != user.id
            or thread.channel_type != "dashboard"
            or agent is None
            or not agent.enabled
            or design_expert_target(agent) != target
        ):
            raise OctopError.localized(ErrorCode.FORBIDDEN)
        if writing and thread.conversation_mode in {"ask", "plan"}:
            raise OctopError.localized(ErrorCode.FORBIDDEN)
        draft = design.require_bound_expert_draft(thread.thread_id, user, expected_target=target)
        return user, draft

    def scoped_units() -> dict[str, str]:
        user, _ = bound_draft()
        departments = {row.department_id: row.name for row in access.shareable_departments(user)}
        return {
            key: departments[department_id]
            for key, department_id in repos.department_repo.amoeba_unit_keys(
                list(departments)
            ).items()
        }

    async def outline() -> dict[str, Any]:
        """Read the current bound draft and revision. The first topNavChapterIds entry is the default chapter. Use node IDs to inspect components."""
        from octop.infra.amoeba.design_page import normalize_page

        try:
            _, draft = await asyncio.to_thread(bound_draft)
        except OctopError as exc:
            return {"error": exc.code.value, **exc.details}
        result: dict[str, Any] = {
            "draft_id": draft.id,
            "target": draft.object_id,
            "revision": draft.revision,
        }
        if target == "frame":
            return {**result, "frame": draft.config}
        page = normalize_page(draft.config)
        return {
            **result,
            "heading": page["heading"],
            **(
                {"topNavChapterIds": page["topNavChapterIds"]} if "topNavChapterIds" in page else {}
            ),
            "chapters": [
                {
                    "id": chapter["id"],
                    "title": chapter["title"],
                    "components": [
                        {key: component[key] for key in ("id", "title", "kind")}
                        for component in chapter["components"]
                    ],
                }
                for chapter in page["chapters"]
            ],
        }

    async def read_node(node_id: str) -> dict[str, Any]:
        """Read a chapter or component by ID from this draft. Use frame for the dashboard frame."""
        from octop.infra.amoeba.design_page import normalize_page

        try:
            _, draft = await asyncio.to_thread(bound_draft)
        except OctopError as exc:
            return {"error": exc.code.value, **exc.details}
        if target == "frame":
            if node_id == "frame":
                return {"revision": draft.revision, "node": draft.config}
        else:
            for chapter in normalize_page(draft.config)["chapters"]:
                if node_id == chapter["id"]:
                    return {"revision": draft.revision, "node": chapter}
                for component in chapter["components"]:
                    if node_id == component["id"]:
                        return {"revision": draft.revision, "node": component}
        return {"error": ErrorCode.NOT_FOUND.value}

    async def writable_draft() -> tuple[User, DesignVersion, str]:
        thread_id = current_hitl_thread_id()
        if thread_id is None:
            raise OctopError.localized(ErrorCode.FORBIDDEN)
        try:
            mode = get_config().get("configurable", {}).get("conversation_mode")
        except RuntimeError:
            mode = None
        if mode in {"ask", "plan"}:
            raise OctopError.localized(ErrorCode.FORBIDDEN)
        user, draft = await asyncio.to_thread(bound_draft, writing=True)
        return user, draft, thread_id

    async def apply_edits(
        expected_revision: int, operation_id: str, operations: list[dict[str, Any]]
    ) -> dict[str, Any]:
        """Apply structured edits to the current draft. Reuse operation_id only to retry identical edits. Keep the returned operation ID for undo."""
        try:
            user, draft, thread_id = await writable_draft()
            updated = await design.apply_edits(
                draft.object_id,
                draft.id,
                user,
                expected_revision=expected_revision,
                operation_id=operation_id,
                operations=operations,
                thread_id=thread_id,
            )
        except OctopError as exc:
            return {"error": exc.code.value, **exc.details}
        return {"draft_id": updated.id, "revision": updated.revision, "operation_id": operation_id}

    async def undo_edit(
        expected_revision: _Revision, operation_id: _OperationId, edit_operation_id: _OperationId
    ) -> dict[str, Any]:
        """Undo the latest edit on this draft only when the user explicitly asks. Pass its original edit_operation_id and a new operation_id for the undo."""
        try:
            user, draft, thread_id = await writable_draft()
            updated = await design.undo_edit(
                draft.object_id,
                draft.id,
                user,
                expected_revision=expected_revision,
                operation_id=operation_id,
                edit_operation_id=edit_operation_id,
                thread_id=thread_id,
            )
        except OctopError as exc:
            return {"error": exc.code.value, **exc.details}
        return {"draft_id": updated.id, "revision": updated.revision, "operation_id": operation_id}

    async def components() -> dict[str, Any]:
        """List supported component kinds and their binding capabilities."""
        from octop.infra.amoeba.design_page import component_catalog

        try:
            await asyncio.to_thread(bound_draft)
        except OctopError as exc:
            return {"error": exc.code.value, **exc.details}
        return {"components": component_catalog()}

    async def read_html_attachment(path: str) -> str:
        from octop.infra.amoeba.design_html import check_html_size

        attachment = PurePosixPath(path.replace("\\", "/").lstrip("/"))
        if (
            workspace is None
            or len(attachment.parts) != 2
            or attachment.parts[0] != "inbound"
            or attachment.suffix.lower() not in {".html", ".htm"}
        ):
            raise OctopError.localized(ErrorCode.FORBIDDEN)
        await asyncio.to_thread(require_thread_attachment, attachment.as_posix())
        listing = await workspace.als("inbound")
        entries = listing.entries if listing else None
        match = next(
            (
                entry
                for entry in entries or ()
                if PurePosixPath(entry["path"].replace("\\", "/")).name == attachment.name
                and not entry.get("is_dir")
            ),
            None,
        )
        if match is None:
            raise OctopError.localized(ErrorCode.NOT_FOUND)
        size = match.get("size")
        if size is None:
            raise OctopError.localized(
                ErrorCode.AMOEBA_DESIGN_INVALID, details={"reason": "attachment_size_unavailable"}
            )
        check_html_size(size)
        data = await workspace.adownload_bytes(attachment.as_posix())
        if data is None:
            raise OctopError.localized(ErrorCode.NOT_FOUND)
        check_html_size(len(data))
        try:
            return data.decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise OctopError.localized(
                ErrorCode.AMOEBA_DESIGN_INVALID, details={"reason": "expected_utf8_html"}
            ) from exc

    def require_thread_attachment(path: str) -> None:
        bound_draft()
        thread_id = current_hitl_thread_id()
        thread = repos.thread_repo.get(thread_id) if thread_id else None
        if thread is None or not any(
            item.path == path and item.agent_id == agent_id for item in thread.artifacts
        ):
            raise OctopError.localized(ErrorCode.NOT_FOUND)

    async def html_outline(path: str) -> dict[str, Any]:
        """Inspect the structure of a user-uploaded HTML attachment under inbound/."""
        from octop.infra.amoeba.design_html import html_outline as parse_outline

        try:
            return await asyncio.to_thread(parse_outline, await read_html_attachment(path))
        except OctopError as exc:
            return {"error": exc.code.value, **exc.details}

    async def html_section(path: str, section_id: str) -> dict[str, Any]:
        """Inspect one HTML section by ID returned by the outline tool."""
        from octop.infra.amoeba.design_html import html_section as parse_section

        try:
            return await asyncio.to_thread(
                parse_section, await read_html_attachment(path), section_id
            )
        except OctopError as exc:
            return {"error": exc.code.value, **exc.details}

    async def dimensions(
        search: str = "", limit: _PageLimit = 10, offset: _PageOffset = 0
    ) -> dict[str, Any]:
        """Search visible site codes or names. Use next_offset with the same search to continue."""
        try:
            await asyncio.to_thread(bound_draft)
            connection, _ = await require_source_catalog(store)
            coverage = await source.fetch_meta(*connection)
            units = await asyncio.to_thread(scoped_units)
        except OctopError as exc:
            return {"error": exc.code.value, **exc.details}
        selected, page = _search_page(units, search, offset, limit)
        return {
            "dimensions": ["date", "site", "department"],
            "units": selected,
            **page,
            "coverage": {key: coverage.get(key) for key in ("date_from", "asof")}
            if coverage
            else None,
        }

    async def catalog(
        search: str = "",
        include_units: bool = False,
        limit: _PageLimit = 10,
        offset: _PageOffset = 0,
    ) -> dict[str, Any]:
        """Search MCP metric definitions. Use next_offset with the same search to continue. For site search, use dimensions."""
        try:
            await asyncio.to_thread(bound_draft)
            _, metrics = await require_source_catalog(store)
            units = await asyncio.to_thread(scoped_units)
        except OctopError as exc:
            return {"error": exc.code.value, **exc.details}
        selected, page = _search_page(metrics, search, offset, limit)
        visible_units, unit_page = _search_page(units, "", 0, limit)
        return {
            "station_count": len(units),
            **({"units": visible_units, "units_page": unit_page} if include_units else {}),
            "metrics": selected,
            **page,
        }

    async def query(
        date_from: date, date_to: date, metric_keys: list[str], unit_keys: list[str] | None = None
    ) -> dict[str, Any]:
        """Query daily raw metrics for visible stations. Dates are inclusive (YYYY-MM-DD). Omit unit_keys to query all visible stations."""
        try:
            units = await asyncio.to_thread(scoped_units)
            selected_units = set(units if unit_keys is None else unit_keys)
            if not selected_units <= units.keys():
                return {"error": ErrorCode.FORBIDDEN.value}
            selected_metrics = set(metric_keys)
            if (
                date_from > date_to
                or (date_to - date_from).days >= 31
                or not 1 <= len(selected_metrics) <= 12
            ):
                return {"error": ErrorCode.AMOEBA_DESIGN_INVALID.value}
            if (
                len(selected_units) * len(selected_metrics) * ((date_to - date_from).days + 1)
                > 1000
            ):
                return {"error": ErrorCode.AMOEBA_DESIGN_INVALID.value, "max_points": 1000}
            connection, metrics = await require_source_catalog(store)
            unknown = selected_metrics - metrics.keys()
            if unknown:
                return {
                    "error": ErrorCode.AMOEBA_DESIGN_INVALID.value,
                    "unknown_metrics": sorted(unknown),
                }
            if not selected_units:
                return {"rows": []}
            start, end = date_from.isoformat(), date_to.isoformat()
            data = await source.fetch_board_data(
                *connection,
                unit_keys=sorted(selected_units),
                metric_keys=sorted(selected_metrics),
                date_from=start,
                date_to=end,
            )
            visible_units = await asyncio.to_thread(scoped_units)
            if not selected_units <= visible_units.keys():
                return {"error": ErrorCode.FORBIDDEN.value}
        except OctopError as exc:
            return {"error": exc.code.value, **exc.details}
        rows = []
        for row in data["rows"]:
            if not isinstance(row, dict):
                continue
            unit, metric, day, value = (
                row.get("unit_key"),
                row.get("metric_key"),
                row.get("date"),
                row.get("value"),
            )
            if (
                isinstance(unit, str)
                and unit in selected_units
                and isinstance(metric, str)
                and metric in selected_metrics
                and isinstance(day, str)
                and start <= day <= end
                and isinstance(value, (int, float))
                and not isinstance(value, bool)
                and isfinite(value)
            ):
                rows.append({"unit_key": unit, "metric_key": metric, "date": day, "value": value})
        return {"rows": rows}

    functions: list[Callable[..., Awaitable[dict[str, Any]]]] = [outline, read_node, undo_edit]
    if target == TAB_EXPERT_TARGET:
        functions.extend([components, catalog, dimensions, query, html_outline, html_section])
    edit_schema = _FrameEditArgs if target == "frame" else _TabEditArgs
    edit_tool = StructuredTool.from_function(
        name=f"{AMOEBA_DESIGN_MCP}_apply_edits",
        coroutine=apply_edits,
        args_schema=edit_schema.model_json_schema(),
    )
    return [
        edit_tool,
        *(
            StructuredTool.from_function(name=f"{AMOEBA_DESIGN_MCP}_{fn.__name__}", coroutine=fn)
            for fn in functions
        ),
    ]
