"""Materialize market skills into a global skill package."""

from __future__ import annotations

import logging
import tempfile
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from octop.infra.agents.experts.skillhub_market import (
    SkillHubSkillset,
    _scene_icon_name,
    fetch_skillset,
    skill_slugs_for_skillset,
)
from octop.infra.db.repos.skill_packages import SkillPackageRow
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.market import PortalMarketError, get_market_expert, pick_localized
from octop.infra.market.install import download_portal_expert
from octop.infra.skills.install import valid_skillhub_icon_url
from octop.infra.skills.skill_package_store import (
    SkillPackageStore,
    is_skill_package_name_conflict,
    raise_skill_package_name_taken,
)
from octop.infra.skills.skill_packages import (
    SkillPackageError,
    read_skill_directory,
    validate_skill_slug,
)
from octop.infra.skills.skillhub_market import (
    SkillHubSkillNotFound,
    download_skillhub_package_files,
)

logger = logging.getLogger(__name__)

SkillFiles = list[tuple[str, bytes]]
FetchSkillset = Callable[[str], SkillHubSkillset]
DownloadSkillFiles = Callable[[str], SkillFiles]


@dataclass(frozen=True)
class CreatePackageFromSkillHubResult:
    row: SkillPackageRow
    skipped_slugs: tuple[str, ...] = ()


def create_package_from_skillhub(
    store: SkillPackageStore,
    *,
    slug: str,
    created_by: str,
    name: str | None = None,
    description: str | None = None,
    icon_name: str | None = None,
    icon_url: str | None = None,
    shared: bool = False,
    fetch_skillset_fn: FetchSkillset = fetch_skillset,
    download_skill_files_fn: DownloadSkillFiles = download_skillhub_package_files,
) -> CreatePackageFromSkillHubResult:
    """Create a global package from a SkillHub skillset without using its cache."""
    item = fetch_skillset_fn(slug)
    package_name = (name if name is not None else item.display_name).strip()
    package_description = (description if description is not None else item.summary).strip()
    package_icon_name = (
        icon_name if icon_name is not None else _scene_icon_name(item.scene)
    ).strip()
    package_icon_url = (icon_url if icon_url is not None else item.icon_url).strip()

    if package_icon_url and not valid_skillhub_icon_url(package_icon_url):
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, "invalid SkillHub icon URL")
    if store.repo.get_by_name(package_name) is not None:
        raise_skill_package_name_taken(package_name)

    skill_slugs = skill_slugs_for_skillset(item)
    skill_files, skipped_slugs = _download_skillset_skills(
        slug,
        skill_slugs,
        download_skill_files_fn,
    )
    row = _persist_package(
        store,
        name=package_name,
        description=package_description,
        created_by=created_by,
        icon_name=package_icon_name,
        icon_url=package_icon_url,
        shared=shared,
        skill_files=skill_files,
    )
    return CreatePackageFromSkillHubResult(row=row, skipped_slugs=tuple(skipped_slugs))


def create_package_from_portal(
    store: SkillPackageStore,
    *,
    slug: str,
    created_by: str,
    locale: str,
    name: str | None = None,
    description: str | None = None,
    icon_name: str | None = None,
    icon_url: str | None = None,
    shared: bool = False,
) -> CreatePackageFromSkillHubResult:
    """Import the skills bundled in an Octop expert market archive."""
    item = get_market_expert(slug)
    if item is None:
        raise OctopError(ErrorCode.NOT_FOUND, "expert not found")
    package_name = name if name is not None else pick_localized(item.get("label"), locale) or slug
    if store.repo.get_by_name(package_name) is not None:
        raise_skill_package_name_taken(package_name)

    market_icon_url = item.get("icon_url")
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        expert_id = download_portal_expert(slug, item.get("download_url"), root)
        skills_dir = root / expert_id / "skills"
        try:
            skill_files = [
                (validate_skill_slug(path.name), read_skill_directory(path))
                for path in sorted(skills_dir.iterdir() if skills_dir.is_dir() else ())
                if (path / "SKILL.md").is_file()
            ]
        except SkillPackageError as exc:
            raise PortalMarketError("expert skill package is invalid") from exc
    if not skill_files:
        raise PortalMarketError("expert package has no skills")

    if icon_url is None:
        icon_url = ""
        if isinstance(market_icon_url, str) and valid_skillhub_icon_url(market_icon_url):
            icon_url = market_icon_url
    return CreatePackageFromSkillHubResult(
        row=_persist_package(
            store,
            name=package_name,
            description=(
                description
                if description is not None
                else pick_localized(item.get("description"), locale)
            ),
            created_by=created_by,
            icon_name=icon_name if icon_name is not None else str(item.get("icon_name") or ""),
            icon_url=icon_url,
            shared=shared,
            skill_files=skill_files,
        ),
    )


def _persist_package(
    store: SkillPackageStore,
    *,
    name: str,
    description: str,
    created_by: str,
    icon_name: str,
    icon_url: str,
    shared: bool,
    skill_files: list[tuple[str, SkillFiles]],
) -> SkillPackageRow:
    try:
        row = store.create(
            name=name,
            description=description,
            created_by=created_by,
            icon_name=icon_name,
            icon_url=icon_url,
            shared=shared,
        )
    except Exception as exc:
        if is_skill_package_name_conflict(exc):
            raise_skill_package_name_taken(name)
        raise
    try:
        for skill_slug, files in skill_files:
            store.write_skill(row.id, skill_slug, files)
    except Exception:
        store.delete_package(row.id)
        raise
    refreshed = store.repo.get(row.id)
    if refreshed is None:
        raise RuntimeError(f"skill package {row.id} missing after create")
    return refreshed


def _download_skillset_skills(
    skillset_slug: str,
    skill_slugs: list[str],
    download_skill_files_fn: DownloadSkillFiles,
) -> tuple[list[tuple[str, SkillFiles]], list[str]]:
    """Download each skill. A missing package (HTTP 404) is skipped.

    SkillHub skillsets can list a slug whose metadata still exists while the
    zip object is gone. Failing the whole import on that one 404 blocks every
    other skill in the set.
    """
    downloaded: list[tuple[str, SkillFiles]] = []
    skipped: list[str] = []
    missing: SkillHubSkillNotFound | None = None
    for skill_slug in skill_slugs:
        try:
            downloaded.append((skill_slug, download_skill_files_fn(skill_slug)))
        except SkillHubSkillNotFound as exc:
            logger.warning(
                "skipping unpublished SkillHub skill %s from skillset %s: %s",
                skill_slug,
                skillset_slug,
                exc,
            )
            skipped.append(skill_slug)
            missing = exc
    if not downloaded:
        if missing is not None:
            raise missing
        raise SkillHubSkillNotFound(
            f"SkillHub skillset {skillset_slug!r} has no downloadable skills"
        )
    return downloaded, skipped
