"""Identity of retired system board maintainer agents."""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from octop.infra.db.repos.agents import AgentRow

AMOEBA_BOARD_MAINTAINER_TEMPLATE = "amoeba-board-maintainer"
AMOEBA_BOARD_MAINTAINER_PREFIX = f"{AMOEBA_BOARD_MAINTAINER_TEMPLATE}-"


def is_amoeba_board_maintainer(row: AgentRow) -> bool:
    return (
        row.user_id is not None
        and row.agent_id == f"{AMOEBA_BOARD_MAINTAINER_PREFIX}{row.user_id}"
        and row.template_name == AMOEBA_BOARD_MAINTAINER_TEMPLATE
        and row.kind == "expert"
        and not row.is_shared
    )
