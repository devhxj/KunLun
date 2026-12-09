"""Restrict dashboard design experts to structured tools and approved reads."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from pathlib import PurePosixPath
from typing import Any

from deepagents.middleware.skills import _skill_metadata_from_response
from langchain.agents.middleware import AgentMiddleware, ModelRequest, ModelResponse
from langchain_core.messages import ToolMessage
from langgraph.prebuilt.tool_node import ToolCallRequest
from langgraph.types import Command
from octop_harness.middleware.runtime import current_configurable

from octop.infra.agents.builtin_skills import OCTOP_BUILTIN_SKILLS_ROOT
from octop.infra.skills.package_mounts import SkillPackageMounts, skill_package_manifest_path

_DESIGN_TOOLS = frozenset(
    {
        "amoeba_design_outline",
        "amoeba_design_read_node",
        "amoeba_design_apply_edits",
        "amoeba_design_undo_edit",
        "amoeba_design_components",
        "amoeba_design_catalog",
        "amoeba_design_dimensions",
        "amoeba_design_query",
        "amoeba_design_html_outline",
        "amoeba_design_html_section",
        "ask_user_question",
        "write_todos",
    }
)


class DesignDraftMiddleware(AgentMiddleware[Any, Any]):
    def __init__(
        self,
        skill: str | None,
        reviewer: str | None = None,
        *,
        agent: Callable[[], Any] | None = None,
    ) -> None:
        self._agent = agent
        self._skill = skill
        self._reviewer = reviewer
        self._skill_roots = (
            ((OCTOP_BUILTIN_SKILLS_ROOT, skill), (".octop", OCTOP_BUILTIN_SKILLS_ROOT, skill))
            if skill
            else ()
        )

    def _package_manifests(self, request: Any = None) -> list[str]:
        config = current_configurable(request)
        selected = config.get("skills") or []
        paths = config.get("design_skill_manifests") or {}
        manifests: list[str] = []
        for slug, path in paths.items():
            parts = PurePosixPath(path).parts
            if (
                len(parts) == 6
                and slug in selected
                and slug != self._skill
                and ".." not in parts
                and path == skill_package_manifest_path(parts[2], slug)
            ):
                manifests.append(path)
        return manifests

    def before_agent(self, state: Any, runtime: Any) -> dict[str, Any] | None:
        # A draft conversation can outlive its package mounts. Read only this
        # turn's registered manifests, including the role skill at its trusted path.
        if self._agent is None or self._skill is None:
            return None
        agent = self._agent()
        mounts = agent.config.backend
        if not isinstance(mounts, SkillPackageMounts):
            return None
        role_root = agent.workspace.skill_paths()[0].rstrip("/")
        paths = [f"{role_root}/{self._skill}/SKILL.md", *self._package_manifests()]
        skills = []
        for path, response in zip(paths, mounts.download_files(paths), strict=True):
            skill = _skill_metadata_from_response(response, str(PurePosixPath(path).parent), path)
            if skill is not None:
                skills.append(skill)
        return {"skills_metadata": skills, "skills_load_errors": []}

    async def abefore_agent(self, state: Any, runtime: Any) -> dict[str, Any] | None:
        return await asyncio.to_thread(self.before_agent, state, runtime)

    def _rejection(self, request: ToolCallRequest) -> ToolMessage | None:
        call = request.tool_call
        name = call["name"]
        if name == "task":
            # Deep Agents also advertises a built-in general-purpose subagent.
            if self._reviewer is not None and call["args"].get("subagent_type") == self._reviewer:
                return None
            return ToolMessage(
                name=name,
                tool_call_id=call["id"],
                status="error",
                content="Only this dashboard design expert's dedicated reviewer can be called.",
            )
        if name in _DESIGN_TOOLS:
            return None
        raw_path = call["args"].get("file_path", call["args"].get("path"))
        path = raw_path.replace("\\", "/") if isinstance(raw_path, str) else ""
        parts = PurePosixPath(path.lstrip("/")).parts
        if name in {"read_file", "ls"} and ".." not in parts:
            if any(parts[: len(root)] == root for root in self._skill_roots):
                return None
            if any(
                PurePosixPath(path).is_relative_to(PurePosixPath(manifest).parent)
                for manifest in self._package_manifests(request)
            ):
                return None
        return ToolMessage(
            name=name,
            tool_call_id=call["id"],
            status="error",
            content="Use the structured dashboard design tools for drafts and attachments.",
        )

    def wrap_tool_call(
        self,
        request: ToolCallRequest,
        handler: Callable[[ToolCallRequest], ToolMessage | Command[Any]],
    ) -> ToolMessage | Command[Any]:
        return self._rejection(request) or handler(request)

    async def awrap_tool_call(
        self,
        request: ToolCallRequest,
        handler: Callable[[ToolCallRequest], Awaitable[ToolMessage | Command[Any]]],
    ) -> ToolMessage | Command[Any]:
        return self._rejection(request) or await handler(request)


class DesignReviewerMiddleware(AgentMiddleware[Any, Any]):
    """Remove the tools Deep Agents adds to a declarative subagent by default."""

    def wrap_model_call(
        self, request: ModelRequest, handler: Callable[[ModelRequest], ModelResponse]
    ) -> ModelResponse:
        return handler(request.override(tools=[]))

    async def awrap_model_call(
        self, request: ModelRequest, handler: Callable[[ModelRequest], Awaitable[ModelResponse]]
    ) -> ModelResponse:
        return await handler(request.override(tools=[]))

    @staticmethod
    def _deny(request: ToolCallRequest) -> ToolMessage:
        return ToolMessage(
            name=request.tool_call["name"],
            tool_call_id=request.tool_call["id"],
            status="error",
            content="The reviewer can only provide written advice.",
        )

    def wrap_tool_call(
        self,
        request: ToolCallRequest,
        handler: Callable[[ToolCallRequest], ToolMessage | Command[Any]],
    ) -> ToolMessage | Command[Any]:
        return self._deny(request)

    async def awrap_tool_call(
        self,
        request: ToolCallRequest,
        handler: Callable[[ToolCallRequest], Awaitable[ToolMessage | Command[Any]]],
    ) -> ToolMessage | Command[Any]:
        return self._deny(request)
