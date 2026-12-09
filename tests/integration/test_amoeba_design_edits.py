"""Service-level tests for revision-guarded Amoeba design batches."""

from __future__ import annotations

from unittest.mock import AsyncMock

import pytest

from octop.infra.amoeba import design
from octop.infra.amoeba.design import AmoebaDesign
from octop.infra.amoeba.design_config import normalize_page
from octop.infra.errors import ErrorCode, OctopError


async def test_tab_batch_edits_only_the_named_v3_node_and_rejects_partial_changes(env) -> None:
    _, server, _ = env
    service = AmoebaDesign(server.services)
    user = server.user_manager.get("admin")
    baseline = service.get_version("finance", "v3-finance", user)
    draft = await service.save_draft(
        "finance",
        user,
        name="Finance",
        base_version_id=baseline.id,
        config=baseline.config,
    )
    before = normalize_page(draft.config)
    edit = {"op": "update_component", "id": "legacy-discounts", "changes": {"title": "Promotion"}}
    with pytest.raises(OctopError) as caught:
        await service.apply_edits(
            "finance",
            draft.id,
            user,
            expected_revision=0,
            operation_id="bad-batch",
            operations=[edit, {"op": "remove_component", "id": "missing"}],
        )
    assert caught.value.code == ErrorCode.AMOEBA_DESIGN_INVALID
    assert service.get_version("finance", draft.id, user) == draft
    after = await service.apply_edits(
        "finance",
        draft.id,
        user,
        expected_revision=0,
        operation_id="rename",
        operations=[edit],
    )
    assert after.revision == 1
    before_node = next(
        node for node in before["chapters"][0]["components"] if node["id"] == "legacy-discounts"
    )
    before_node["title"] = "Promotion"
    assert after.config["chapters"] == before["chapters"]
    assert after.config["blocks"] == baseline.config["blocks"]
    assert service.get_version("finance", baseline.id, user) == baseline


async def test_offline_title_edit_preserves_bindings_and_legacy_write_cannot_replace_page(
    env, monkeypatch
) -> None:
    _, server, _ = env
    service = AmoebaDesign(server.services)
    user = server.user_manager.get("admin")
    baseline = service.get_version("finance", "v3-finance", user)
    source_catalog = AsyncMock(return_value=(("url", "token"), {"gas": {}}))
    monkeypatch.setattr(design, "require_source_catalog", source_catalog)
    config = {
        **baseline.config,
        "blocks": [],
        "sections": [{"title": "Fuel", "kind": "trend", "metrics": ["gas"], "width": "full"}],
    }
    draft = await service.save_draft(
        "finance",
        user,
        name="Bound",
        base_version_id=baseline.id,
        config=config,
    )
    source_catalog.side_effect = OctopError.localized(ErrorCode.AMOEBA_SYNC_FAILED)
    after = await service.apply_edits(
        "finance",
        draft.id,
        user,
        expected_revision=0,
        operation_id="rename",
        operations=[{"op": "update_component", "id": "section-1", "changes": {"title": "Revenue"}}],
    )
    assert after.revision == 1
    assert after.config["chapters"][0]["components"][0]["metrics"] == ["gas"]
    for op_id, operation in [
        (
            "modify",
            {
                "op": "update_component",
                "id": "section-1",
                "changes": {
                    "binding": {"id": "fuel-binding", "dimension": "date"},
                },
            },
        ),
        (
            "add",
            {
                "op": "add_component",
                "chapterId": "main",
                "component": {
                    "id": "also-fuel",
                    "title": "Fuel",
                    "kind": "trend",
                    "metrics": ["gas"],
                },
            },
        ),
    ]:
        with pytest.raises(OctopError) as caught:
            await service.apply_edits(
                "finance",
                draft.id,
                user,
                expected_revision=1,
                operation_id=op_id,
                operations=[operation],
            )
        assert caught.value.code == ErrorCode.AMOEBA_SYNC_FAILED
    with pytest.raises(OctopError) as caught:
        await service.update_draft(
            "finance",
            draft.id,
            user,
            base_version_id=baseline.id,
            config=config,
            expected_config=after.config,
        )
    assert caught.value.details == {"reason": "structured_edits_required", "current_revision": 1}
    assert service.get_version("finance", draft.id, user) == after
    assert source_catalog.await_count == 3


async def test_publish_ignores_removed_legacy_section_after_conversion(env, monkeypatch) -> None:
    _, server, _ = env
    service = AmoebaDesign(server.services)
    user = server.user_manager.get("admin")
    catalog = AsyncMock(return_value=(("url", "token"), {"removed_metric": {}}))
    monkeypatch.setattr(design, "require_source_catalog", catalog)
    draft = await service.save_draft(
        "finance",
        user,
        name="Legacy sections",
        base_version_id="v3-finance",
        config={
            "template": "custom",
            "heading": "Finance",
            "metrics": [],
            "blocks": [],
            "sections": [{"title": "Removed", "kind": "trend", "metrics": ["removed_metric"]}],
        },
    )
    catalog.side_effect = OctopError.localized(ErrorCode.AMOEBA_SYNC_FAILED)
    edited = await service.apply_edits(
        "finance",
        draft.id,
        user,
        expected_revision=0,
        operation_id="remove-section",
        operations=[{"op": "remove_component", "id": "section-1"}],
    )
    assert edited.config["chapters"][0]["components"] == []
    published = await service.publish(
        "finance",
        user,
        version_id=draft.id,
        expected_active_id="v3-finance",
        rollback=False,
        expected_revision=edited.revision,
        expected_generation=0,
        operation_id="publish-removed",
    )
    assert published.published and published.config == edited.config
    assert catalog.await_count == 1


@pytest.mark.parametrize("mode", ["ask", "plan"])
async def test_frame_binding_rejects_tab_and_read_only_modes(env_with_provider, mode) -> None:
    client, server, admin = env_with_provider
    service = AmoebaDesign(server.services)
    user = server.user_manager.get("admin")
    baseline = service.get_version("frame", "v3-frame", user)
    draft = await service.save_draft(
        "frame",
        user,
        name="Frame",
        base_version_id=baseline.id,
        config=baseline.config,
    )
    opened = await client.post("/api/amoeba/design/targets/frame/expert", headers=admin)
    assert opened.status_code == 200, opened.text
    agent_id = opened.json()["agent_id"]
    thread = await client.post(f"/api/agents/{agent_id}/threads", headers=admin)
    assert thread.status_code == 201, thread.text
    thread_id = thread.json()["thread_id"]
    registry = server.app_runtime.gateway.thread_registry
    with pytest.raises(OctopError) as caught:
        service.bind_expert_thread(draft.id, thread_id, user, expected_target="tabs")
    assert caught.value.code == ErrorCode.NOT_FOUND
    service.bind_expert_thread(draft.id, thread_id, user, expected_target="frame")
    assert service.require_bound_expert_draft(thread_id, user, expected_target="frame") == draft

    async def edit():
        return await service.apply_edits(
            "frame",
            draft.id,
            user,
            expected_revision=0,
            operation_id="color",
            operations=[{"op": "setFrame", "changes": {"accent": "#123456"}}],
            thread_id=thread_id,
        )

    registry.update_composer(thread_id, conversation_mode=mode)
    with pytest.raises(OctopError) as caught:
        await edit()
    assert caught.value.code == ErrorCode.FORBIDDEN
    assert service.get_version("frame", draft.id, user) == draft
    registry.update_composer(thread_id, conversation_mode="craft")
    after = await edit()
    assert after.config == {**draft.config, "accent": "#123456"}
    assert after.revision == 1

    async def undo():
        return await service.undo_edit(
            "frame",
            draft.id,
            user,
            expected_revision=1,
            operation_id="revert-color",
            edit_operation_id="color",
            thread_id=thread_id,
        )

    registry.update_composer(thread_id, conversation_mode=mode)
    with pytest.raises(OctopError) as caught:
        await undo()
    assert caught.value.code == ErrorCode.FORBIDDEN
    registry.update_composer(thread_id, conversation_mode="craft")
    reverted = await undo()
    assert reverted.config == draft.config and reverted.revision == 2
    assert await undo() == reverted
