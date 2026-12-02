"""Business reporting levels within the viewer's authorized department forest."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Literal, TypedDict

from octop.infra.db.repos.departments import DepartmentRow

BusinessLevel = Literal["province", "branch", "area", "station"]
LEVELS: tuple[BusinessLevel, ...] = ("province", "branch", "area", "station")


class BusinessNode(TypedDict):
    department_id: int
    parent_id: int | None
    name: str
    level: BusinessLevel


class BoardHierarchy:
    def __init__(self, departments: list[DepartmentRow], scope: set[int] | None) -> None:
        self.departments = {
            d.department_id: d for d in departments if scope is None or d.department_id in scope
        }
        self.levels = {
            d.department_id: level
            for d in self.departments.values()
            for level in LEVELS
            if d.data_level == level
        }

    def _reporting_parents(self, parent_id: int | None) -> Iterator[int]:
        while parent_id is not None and parent_id in self.departments:
            if parent_id in self.levels:
                yield parent_id
            parent_id = self.departments[parent_id].parent_id

    def nodes(self) -> list[BusinessNode]:
        return [
            BusinessNode(
                department_id=dept_id,
                parent_id=next(self._reporting_parents(self.departments[dept_id].parent_id), None),
                name=self.departments[dept_id].name,
                level=level,
            )
            for dept_id, level in self.levels.items()
        ]

    def members_by_unit(self, current: int | None) -> dict[int, list[int]]:
        members: dict[int, list[int]] = {}
        for dept_id in self.departments:
            for unit in self._reporting_parents(dept_id):
                if unit != current:
                    members.setdefault(unit, []).append(dept_id)
        return members
