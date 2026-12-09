"""Prepare a batch of dashboard design changes before its revision check and write."""

from __future__ import annotations

import json
from hashlib import sha256
from typing import Any

from octop.infra.errors import ErrorCode, OctopError


def bound_metric_keys(config: dict[str, Any]) -> set[str]:
    def records(value: object) -> list[dict[str, Any]]:
        return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []

    chapters = records(config.get("chapters"))
    bindings = [config, *([] if chapters else records(config.get("sections")))]
    for chapter in chapters:
        bindings.extend(records(chapter.get("components")))
    metrics: set[str] = set()
    for binding in bindings:
        keys = binding.get("metrics")
        if isinstance(keys, list):
            metrics.update(key for key in keys if isinstance(key, str))
    return metrics


def data_bindings(page: dict[str, Any]) -> dict[str, tuple[Any, ...]]:
    """Compare query-relevant properties by stable node ID, independent of layout."""
    bindings: dict[str, tuple[Any, ...]] = {}
    for chapter in page["chapters"]:
        for node in chapter["components"]:
            if node["metrics"]:
                bindings[node["id"]] = (
                    node["kind"],
                    node["metrics"],
                    node.get("binding"),
                    node.get("emit"),
                )
    return bindings


def request_hash(action: str, operation_id: str, payload: dict[str, Any]) -> str:
    try:
        if not operation_id.strip() or len(operation_id) > 128:
            raise ValueError("invalid operation ID")
        data = json.dumps(
            {"action": action, **payload}, ensure_ascii=False, allow_nan=False, sort_keys=True
        ).encode()
        if len(data) > 256 * 1024:
            raise ValueError("operation is too large")
    except (ValueError, TypeError, RecursionError) as exc:
        raise OctopError(ErrorCode.AMOEBA_DESIGN_INVALID, str(exc)) from exc
    return sha256(data).hexdigest()


def apply_frame_edits(config: dict[str, Any], operations: list[dict[str, Any]]) -> dict[str, Any]:
    result = dict(config)
    for operation in operations:
        changes = operation.get("changes")
        if (
            set(operation) != {"op", "changes"}
            or operation["op"] != "setFrame"
            or not isinstance(changes, dict)
            or not changes
            or not changes.keys() <= {"title", "accent", "density", "headerStyle"}
        ):
            raise OctopError(
                ErrorCode.AMOEBA_DESIGN_INVALID,
                "invalid setFrame operation",
                details={"fields": ["operations"]},
            )
        result.update(changes)
    return result
