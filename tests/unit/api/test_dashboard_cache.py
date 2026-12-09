"""Cache-Control for dashboard SPA shell vs hashed Vite assets."""

from __future__ import annotations

from pathlib import Path

from octop.api.app import _dashboard_response, dashboard_cache_control, is_dashboard_asset_path


def test_shell_files_are_revalidated() -> None:
    assert dashboard_cache_control("") == "no-cache"
    assert dashboard_cache_control("index.html") == "no-cache"
    assert dashboard_cache_control("sw.js") == "no-cache"
    assert dashboard_cache_control("manifest.json") == "no-cache"
    assert dashboard_cache_control("amoeba-frame.html") == "no-cache"


def test_hashed_assets_are_immutable() -> None:
    assert (
        dashboard_cache_control("assets/index.abc123.js") == "public, max-age=31536000, immutable"
    )
    assert (
        dashboard_cache_control("assets/vendor-utils.Xyz.css")
        == "public, max-age=31536000, immutable"
    )


def test_other_static_files_leave_cache_unset() -> None:
    assert dashboard_cache_control("logo_vertical_dark.svg") is None
    assert dashboard_cache_control("offline.html") is None


def test_vendored_monaco_is_revalidated() -> None:
    assert dashboard_cache_control("monaco/vs/loader.js") == "no-cache"
    assert dashboard_cache_control("monaco/vs/assets/editor.worker.js") == "no-cache"


def test_only_hashed_assets_skip_the_spa_fallback() -> None:
    assert is_dashboard_asset_path("assets/index.abc123.js") is True
    assert is_dashboard_asset_path("monaco/vs/loader.js") is True
    assert is_dashboard_asset_path("amoeba-frame.html") is True
    assert is_dashboard_asset_path("chat") is False
    assert is_dashboard_asset_path("") is False


def test_board_frame_is_sandboxed_and_only_bundle_assets_allow_opaque_origin(
    tmp_path: Path,
) -> None:
    frame = _dashboard_response(tmp_path / "amoeba-frame.html", "amoeba-frame.html")
    policy = frame.headers["Content-Security-Policy"]
    assert "sandbox allow-scripts" in policy
    assert "default-src 'none'" in policy
    assert "frame-ancestors 'self'" in policy
    assert "Access-Control-Allow-Origin" not in frame.headers

    script = _dashboard_response(tmp_path / "entry.hash.js", "assets/entry.hash.js")
    assert script.headers["Access-Control-Allow-Origin"] == "null"
    assert "Access-Control-Allow-Credentials" not in script.headers
    arbitrary = _dashboard_response(tmp_path / "personal.js", "personal.js")
    assert "Access-Control-Allow-Origin" not in arbitrary.headers
