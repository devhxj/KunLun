"""Global skill packages remain isolated from local expert workspaces."""

from pathlib import Path

import pytest
from deepagents.backends import FilesystemBackend
from deepagents.middleware.filesystem import supports_execution
from octop_harness.backends.composite import MountedCompositeBackend
from octop_harness.backends.local_shell import HarnessLocalShellBackend
from octop_harness.backends.workspace import BackendWorkspace

from octop.infra.skills.package_mounts import SkillPackageMounts


@pytest.mark.asyncio
async def test_skill_package_mount_loads_skills_and_preserves_workspace(tmp_path: Path) -> None:
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    root = tmp_path / "packages" / "first" / "skills"
    skill = root / "summarize"
    references = skill / "references"
    references.mkdir(parents=True)
    manifest = b"---\nname: summarize\ndescription: Example\n---\nRead references/guide.md\n"
    (skill / "SKILL.md").write_bytes(manifest)
    (references / "guide.md").write_text("reference content", encoding="utf-8")

    default = FilesystemBackend(root_dir=workspace, virtual_mode=True)
    backend = SkillPackageMounts(default)
    paths = backend.set_package_dirs([str(root)])
    ws = BackendWorkspace(backend, workspace, system_files_path=".octop")

    assert paths == ["/.octop-packages/first/skills"]
    (mounted,) = [p for p in ws.skill_paths(extra=paths) if p in paths]
    listed = await backend.als(mounted)
    assert [entry["path"].rstrip("/") for entry in listed.entries or []] == [f"{mounted}/summarize"]
    (response,) = await backend.adownload_files([f"{mounted}/summarize/SKILL.md"])
    assert response.content == manifest
    guide = await backend.aread(f"{mounted}/summarize/references/guide.md")
    assert "reference content" in str(guide)
    assert (await backend.awrite("/notes.md", "workspace content")).error is None
    assert (workspace / "notes.md").read_text(encoding="utf-8") == "workspace content"
    assert not (workspace / ".octop-packages").exists()


@pytest.mark.asyncio
async def test_skill_package_mount_protects_files_and_revokes_access(tmp_path: Path) -> None:
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    packages = tmp_path / "packages"
    first = packages / "first" / "skills"
    second = packages / "second" / "skills"
    for directory in (first, second):
        directory.mkdir(parents=True)
        (directory / "SKILL.md").write_bytes(b"original")

    backend = SkillPackageMounts(FilesystemBackend(root_dir=workspace, virtual_mode=True))
    (mount,) = backend.set_package_dirs([str(first)])
    file = f"{mount}/SKILL.md"
    assert backend.write(file, "write").error
    assert (await backend.aedit(file, "original", "edit")).error
    assert (await backend.adelete(mount)).error
    (uploaded,) = await backend.aupload_files([(file, b"upload")])
    assert uploaded.error == "permission_denied"
    assert (first / "SKILL.md").read_bytes() == b"original"

    hidden = "/.octop-packages/second/skills/SKILL.md"
    traversal = f"{mount}/../../second/skills/SKILL.md"
    direct = (second / "SKILL.md").as_posix()
    assert all(response.error for response in backend.download_files([hidden, traversal, direct]))
    forged = workspace / file.lstrip("/")
    forged.parent.mkdir(parents=True)
    forged.write_text("workspace counterfeit", encoding="utf-8")
    assert backend.set_package_dirs([]) == []
    (removed,) = await backend.adownload_files([file])
    assert removed.error == "file_not_found"
    assert (await backend.aread(file)).error
    assert (await backend.als(mount)).entries == []
    assert (await backend.awrite(file, "another counterfeit")).error
    assert backend.set_package_dirs([str(second)]) == ["/.octop-packages/second/skills"]
    assert backend.download_files([hidden])[0].content == b"original"


def test_skill_package_mount_preserves_harness_shell_and_routes(tmp_path: Path) -> None:
    workspace = tmp_path / "workspace"
    existing = tmp_path / "existing"
    workspace.mkdir()
    existing.mkdir()
    (existing / "attached.md").write_bytes(b"existing attachment")
    shell = HarnessLocalShellBackend(root_dir=workspace, workspace_dir=workspace)
    original = MountedCompositeBackend(
        shell,
        routes={"/existing/": FilesystemBackend(root_dir=existing, virtual_mode=True)},
        artifacts_root="/.octop",
    )

    backend = SkillPackageMounts(original)
    backend.set_package_dirs([])

    assert backend.default is shell
    assert supports_execution(backend)
    assert backend.cwd == workspace
    assert backend.virtual_mode
    assert backend.artifacts_root == "/.octop"
    assert backend.download_files(["/existing/attached.md"])[0].content == b"existing attachment"
