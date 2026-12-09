"""Read-only skill package routes for a workspace-scoped local backend."""

from __future__ import annotations

from pathlib import Path

from deepagents.backends import FilesystemBackend
from deepagents.backends.protocol import (
    BackendProtocol,
    DeleteResult,
    EditResult,
    FileDownloadResponse,
    FileUploadResponse,
    GlobResult,
    GrepResult,
    LsResult,
    ReadResult,
    WriteResult,
)
from octop_harness.backends.composite import MountedCompositeBackend

_PACKAGE_ROOT = "/.octop-packages"
_READ_ONLY = "skill package files are read-only"


def skill_package_manifest_path(package_id: str, slug: str) -> str:
    return f"{_PACKAGE_ROOT}/{package_id}/skills/{slug}/SKILL.md"


class _ReadOnlyFiles(BackendProtocol):
    def write(self, file_path: str, content: str) -> WriteResult:
        return WriteResult(error=_READ_ONLY)

    def edit(
        self, file_path: str, old_string: str, new_string: str, replace_all: bool = False
    ) -> EditResult:
        return EditResult(error=_READ_ONLY)

    def delete(self, file_path: str) -> DeleteResult:
        return DeleteResult(error=_READ_ONLY)

    def upload_files(self, files: list[tuple[str, bytes]]) -> list[FileUploadResponse]:
        return [FileUploadResponse(path=path, error="permission_denied") for path, _ in files]


class _ReadOnlyPackageBackend(_ReadOnlyFiles, FilesystemBackend):
    pass


class _UnmountedPackages(_ReadOnlyFiles):
    def ls(self, path: str) -> LsResult:
        return LsResult(entries=[])

    def read(self, file_path: str, offset: int = 0, limit: int = 2000) -> ReadResult:
        return ReadResult(error="skill package file not found")

    def grep(
        self,
        pattern: str,
        path: str | None = None,
        glob: str | None = None,
        *,
        max_count: int | None = None,
    ) -> GrepResult:
        return GrepResult(matches=[])

    def glob(self, pattern: str, path: str | None = None) -> GlobResult:
        return GlobResult(matches=[])

    def download_files(self, paths: list[str]) -> list[FileDownloadResponse]:
        return [FileDownloadResponse(path=path, error="file_not_found") for path in paths]


class SkillPackageMounts(MountedCompositeBackend):
    """Expose the agent's selected package roots without widening its workspace."""

    def __init__(self, default_backend: BackendProtocol) -> None:
        self._workspace_routes: dict[str, BackendProtocol] = {}
        artifacts_root = "/"
        if isinstance(default_backend, MountedCompositeBackend):
            artifacts_root = default_backend.artifacts_root
            for route, backend in default_backend.routes.items():
                if route != _PACKAGE_ROOT and not route.startswith(f"{_PACKAGE_ROOT}/"):
                    self._workspace_routes[route] = backend
            default_backend = default_backend.default
        self._workspace_routes[f"{_PACKAGE_ROOT}/"] = _UnmountedPackages()
        super().__init__(
            default_backend,
            routes=dict(self._workspace_routes),
            artifacts_root=artifacts_root,
        )

    def set_package_dirs(self, dirs: list[str]) -> list[str]:
        """Replace routes with the authorized absolute ``<package_id>/skills`` roots."""
        routes: dict[str, BackendProtocol] = {}
        for directory in dirs:
            root = Path(directory)
            package_id = root.parent.name
            if not root.is_absolute() or root.name != "skills" or not package_id:
                raise ValueError("expected an absolute <package_id>/skills directory")
            route = f"{_PACKAGE_ROOT}/{package_id}/skills/"
            if route not in routes:
                routes[route] = _ReadOnlyPackageBackend(root_dir=root, virtual_mode=True)
        self.routes = self._workspace_routes | routes
        self.sorted_routes = sorted(
            self.routes.items(), key=lambda item: len(item[0]), reverse=True
        )
        return [route.rstrip("/") for route in routes]
