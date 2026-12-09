from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, Mock

import pytest
from deepagents import create_deep_agent
from deepagents.backends import FilesystemBackend
from langchain_core.language_models.fake_chat_models import FakeMessagesListChatModel
from langchain_core.messages import AIMessage, ToolMessage
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.prebuilt.tool_node import ToolCallRequest
from octop_harness.backends.workspace import BackendWorkspace

from octop.infra.agents.experts.amoeba_design import (
    design_reviewer_for_target,
    design_tools_disabled,
)
from octop.infra.agents.middleware.design_draft import (
    DesignDraftMiddleware,
    DesignReviewerMiddleware,
)
from octop.infra.skills.package_mounts import SkillPackageMounts, skill_package_manifest_path


def _tool(name: str, args: dict[str, Any]) -> ToolCallRequest:
    return ToolCallRequest(
        tool_call={"name": name, "args": args, "id": "call-1"},
        tool=None,
        state={},
        runtime=None,  # type: ignore[arg-type]
    )


@pytest.mark.parametrize(
    ("target", "reviewer", "other"),
    [
        ("frame", "amoeba-frame-reviewer", "amoeba-tab-reviewer"),
        ("tabs", "amoeba-tab-reviewer", "amoeba-frame-reviewer"),
    ],
)
async def test_design_expert_delegates_only_to_its_dedicated_reviewer(
    target: str, reviewer: str, other: str
) -> None:
    disabled = design_tools_disabled(target, {"task"})
    assert "task" not in disabled
    assert {"execute", "write_file", "ask_agent"} <= disabled
    response = ToolMessage(content="Advice", tool_call_id="call-1")
    middleware = DesignDraftMiddleware(None, design_reviewer_for_target(target))
    handler = AsyncMock(return_value=response)
    permitted = _tool("task", {"subagent_type": reviewer, "description": "Review"})
    assert await middleware.awrap_tool_call(permitted, handler) == response
    handler.assert_awaited_once_with(permitted)

    for slug in (other, "general-purpose", "workspace-custom", None):
        denied = await middleware.awrap_tool_call(_tool("task", {"subagent_type": slug}), handler)
        assert isinstance(denied, ToolMessage)
        assert denied.status == "error"
    handler.assert_awaited_once_with(permitted)


@pytest.mark.parametrize("name", ["read_file", "execute", "amoeba_design_apply_edits", "task"])
async def test_reviewer_hides_tools_and_refuses_tool_calls(name: str) -> None:
    middleware = DesignReviewerMiddleware()
    model_request = Mock()
    model_handler = AsyncMock()
    await middleware.awrap_model_call(model_request, model_handler)
    model_request.override.assert_called_once_with(tools=[])
    model_handler.assert_awaited_once_with(model_request.override.return_value)

    tool_handler = AsyncMock()
    result = await middleware.awrap_tool_call(_tool(name, {}), tool_handler)
    assert isinstance(result, ToolMessage)
    assert result.status == "error"
    tool_handler.assert_not_awaited()


class _ReviewerTestModel(FakeMessagesListChatModel):
    def bind_tools(self, tools: Any, **kwargs: Any) -> Any:
        return self


async def test_draft_conversation_refreshes_mounted_skills_and_reads_references(
    tmp_path: Path,
) -> None:
    role = "amoeba-tab-design"
    slug = "customer-review"
    workspace_dir = tmp_path / "agent"
    builtin = workspace_dir / "_builtin_skills" / role
    builtin.mkdir(parents=True)
    (builtin / "SKILL.md").write_text(
        f"---\nname: {role}\ndescription: Edit the tab\n---\n", encoding="utf-8"
    )
    package_dir = tmp_path / "PACK01" / "skills"
    guide = package_dir / slug / "references" / "guide.md"
    guide.parent.mkdir(parents=True)
    guide.write_text("Profile reference", encoding="utf-8")
    guide.parent.parent.joinpath("SKILL.md").write_text(
        f"---\nname: {slug}\ndescription: Review customers\n---\n", encoding="utf-8"
    )
    backend = SkillPackageMounts(FilesystemBackend(root_dir=workspace_dir, virtual_mode=True))
    workspace = BackendWorkspace(backend, workspace_dir)
    agent = SimpleNamespace(workspace=workspace, config=SimpleNamespace(backend=backend))
    manifest = skill_package_manifest_path("PACK01", slug)
    read = AIMessage(
        content="",
        tool_calls=[
            {
                "name": "read_file",
                "args": {"file_path": manifest.replace("SKILL.md", "references/guide.md")},
                "id": "guide",
            }
        ],
    )
    model = _ReviewerTestModel(
        responses=[
            AIMessage(content="Ready"),
            read,
            AIMessage(content="Reviewed"),
            AIMessage(content="Ready again"),
        ]
    )
    graph = create_deep_agent(
        model=model,
        backend=backend,
        skills=workspace.skill_paths(),
        middleware=[DesignDraftMiddleware(role, agent=lambda: agent)],
        checkpointer=InMemorySaver(),
    )

    async def turn(mounted: bool) -> tuple[list[str], Any]:
        backend.set_package_dirs([str(package_dir)] if mounted else [])
        config = {
            "configurable": {
                "thread_id": "same-draft",
                "skills": [role, slug] if mounted else [role],
                "design_skill_manifests": {slug: manifest} if mounted else {},
            }
        }
        response = await graph.ainvoke(
            {"messages": [{"role": "user", "content": "Review this draft"}]}, config
        )
        state = await graph.aget_state(config)
        return [skill["name"] for skill in state.values["skills_metadata"]], response

    assert (await turn(False))[0] == [role]
    skills, response = await turn(True)
    assert skills == [role, slug]
    assert any(
        isinstance(msg, ToolMessage) and "Profile reference" in msg.content
        for msg in response["messages"]
    )
    assert (await turn(False))[0] == [role]


async def test_task_executes_the_dedicated_reviewer_in_a_deepagents_graph() -> None:
    reviewer = "amoeba-tab-reviewer"
    parent = _ReviewerTestModel(
        responses=[
            AIMessage(
                content="",
                tool_calls=[
                    {
                        "name": "task",
                        "args": {"subagent_type": reviewer, "description": "Review the chart"},
                        "id": "review-task",
                    }
                ],
            ),
            AIMessage(content="Review complete"),
        ]
    )
    child = _ReviewerTestModel(responses=[AIMessage(content="Reduce the number of chart labels")])
    graph = create_deep_agent(
        model=parent,
        middleware=[DesignDraftMiddleware(None, reviewer)],
        subagents=[
            {
                "name": reviewer,
                "description": "Reviews the tab design",
                "system_prompt": "Provide written advice about the supplied chart.",
                "model": child,
                "tools": [],
                "middleware": [DesignReviewerMiddleware()],
            }
        ],
    )
    result = await graph.ainvoke({"messages": [{"role": "user", "content": "Review my tab"}]})

    advice = next(message for message in result["messages"] if isinstance(message, ToolMessage))
    assert advice.tool_call_id == "review-task"
    assert advice.content == "Reduce the number of chart labels"
