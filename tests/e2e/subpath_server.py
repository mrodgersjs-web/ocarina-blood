"""Strict /ocarina-blood/ subpath HTTP server with MIME map, no-store, and audit ledger."""
from __future__ import annotations

import http.server
import socketserver
import threading
import urllib.parse
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional


class ArtifactMissingError(RuntimeError):
    """Raised with fail-loud diagnostic when real web/ artifacts are missing."""


EXPLICIT_MIME_MAP: Dict[str, str] = {
    ".wasm": "application/wasm",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".json": "application/json; charset=utf-8",
    ".ico": "image/x-icon",
    ".osave": "application/octet-stream",
}


@dataclass(frozen=True)
class RequestRecord:
    method: str
    raw_path: str
    clean_path: str
    status: int
    content_type: str
    out_of_prefix: bool
    headers: Dict[str, str] = field(default_factory=dict)


class _ReusableThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def handle_error(self, request: object, client_address: object) -> None:
        import sys
        _, exc, _ = sys.exc_info()
        if isinstance(exc, (BrokenPipeError, ConnectionResetError)):
            return
        super().handle_error(request, client_address)


class SubpathServer:
    """Serves <web_dir> strictly mounted at <mount_prefix>/ (default: /ocarina-blood)."""

    def __init__(
        self,
        web_dir: Path | str,
        *,
        mount_prefix: str = "/ocarina-blood",
        require_artifacts: bool = True,
        strict_real: bool = False,
        redirect_bare_prefix: bool = True,
        override_wasm_mime: Optional[str] = None,
        fail_worklet_404: bool = False,
        fail_wasm_503: bool = False,
    ) -> None:
        self.web_dir = Path(web_dir).resolve()
        self.mount_prefix = "/" + mount_prefix.strip("/")
        self.mount_slash = self.mount_prefix + "/"
        self.redirect_bare_prefix = redirect_bare_prefix
        self.override_wasm_mime = override_wasm_mime
        self.fail_worklet_404 = fail_worklet_404
        self.fail_wasm_503 = fail_wasm_503

        if require_artifacts:
            idx = self.web_dir / "index.html"
            wasm = self.web_dir / "ocarina.wasm"
            if not idx.is_file() or idx.stat().st_size == 0:
                raise ArtifactMissingError(
                    f"[FAIL-LOUD] Required web shell not found or empty: {idx}"
                )
            if not wasm.is_file() or wasm.stat().st_size == 0:
                raise ArtifactMissingError(
                    f"[FAIL-LOUD] Required WASM binary not found or empty: {wasm}"
                )
            if strict_real and b"ocarina_mock_fixture" in wasm.read_bytes():
                raise ArtifactMissingError(
                    f"[FAIL-LOUD] Refusing --strict-real execution against mock WASM fixture: {wasm}"
                )

        self._lock = threading.Lock()
        self._records: List[RequestRecord] = []
        self._httpd: Optional[_ReusableThreadingHTTPServer] = None
        self._thread: Optional[threading.Thread] = None
        self.port: int = 0

    @property
    def base_url(self) -> str:
        return f"http://127.0.0.1:{self.port}{self.mount_slash}"

    @property
    def bare_url(self) -> str:
        return f"http://127.0.0.1:{self.port}{self.mount_prefix}"

    @property
    def origin_url(self) -> str:
        return f"http://127.0.0.1:{self.port}"

    def record(self, rec: RequestRecord) -> None:
        with self._lock:
            self._records.append(rec)

    @property
    def records(self) -> List[RequestRecord]:
        with self._lock:
            return list(self._records)

    def reset_records(self) -> None:
        with self._lock:
            self._records.clear()

    def start(self) -> "SubpathServer":
        outer = self

        class Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, format: str, *args: object) -> None:  # noqa: A002
                return

            def _send_bytes(
                self,
                status: int,
                body: bytes,
                content_type: str,
                *,
                clean_path: str,
                out_of_prefix: bool,
                extra_headers: Optional[Dict[str, str]] = None,
                head_only: bool = False,
            ) -> None:
                resp_headers = {
                    "Content-Type": content_type,
                    "Content-Length": str(len(body)),
                    "Cache-Control": "no-store",
                }
                if extra_headers:
                    resp_headers.update(extra_headers)
                self.send_response(status)
                for k, v in resp_headers.items():
                    self.send_header(k, v)
                self.end_headers()
                if not head_only and body:
                    try:
                        self.wfile.write(body)
                    except (BrokenPipeError, ConnectionResetError):
                        return
                outer.record(
                    RequestRecord(
                        method=self.command,
                        raw_path=self.path,
                        clean_path=clean_path,
                        status=status,
                        content_type=content_type,
                        out_of_prefix=out_of_prefix,
                        headers={k.lower(): v for k, v in resp_headers.items()},
                    )
                )

            def _handle(self, head_only: bool = False) -> None:
                parsed = urllib.parse.urlsplit(self.path)
                clean_path = urllib.parse.unquote(parsed.path)

                # Bare prefix redirect (/ocarina-blood -> /ocarina-blood/)
                if clean_path == outer.mount_prefix:
                    if outer.redirect_bare_prefix:
                        self._send_bytes(
                            301,
                            b"",
                            "text/plain; charset=utf-8",
                            clean_path=clean_path,
                            out_of_prefix=False,
                            extra_headers={"Location": outer.mount_slash},
                            head_only=head_only,
                        )
                        return
                    self._send_bytes(
                        404,
                        b"404 Not Found (trailing slash required)\n",
                        "text/plain; charset=utf-8",
                        clean_path=clean_path,
                        out_of_prefix=True,
                        head_only=head_only,
                    )
                    return

                # Strictly reject ANY request outside /ocarina-blood/
                if not clean_path.startswith(outer.mount_slash):
                    self._send_bytes(
                        404,
                        f"404 Out-of-prefix request blocked: {clean_path}\n".encode("utf-8"),
                        "text/plain; charset=utf-8",
                        clean_path=clean_path,
                        out_of_prefix=True,
                        head_only=head_only,
                    )
                    return

                rel = clean_path[len(outer.mount_slash) :]
                if rel == "" or rel.endswith("/"):
                    rel = rel + "index.html"

                if outer.fail_worklet_404 and rel == "audio-worklet.js":
                    self._send_bytes(
                        404,
                        b"404 Worklet disabled for fallback test\n",
                        "text/plain; charset=utf-8",
                        clean_path=clean_path,
                        out_of_prefix=False,
                        head_only=head_only,
                    )
                    return

                if outer.fail_wasm_503 and rel == "ocarina.wasm":
                    self._send_bytes(
                        503,
                        b"503 Service Unavailable (injected fault)\n",
                        "text/plain; charset=utf-8",
                        clean_path=clean_path,
                        out_of_prefix=False,
                        head_only=head_only,
                    )
                    return

                target = (outer.web_dir / rel).resolve()
                if not target.is_relative_to(outer.web_dir):
                    self._send_bytes(
                        403,
                        b"403 Forbidden path traversal\n",
                        "text/plain; charset=utf-8",
                        clean_path=clean_path,
                        out_of_prefix=False,
                        head_only=head_only,
                    )
                    return

                if not target.is_file():
                    self._send_bytes(
                        404,
                        f"404 Not Found: {rel}\n".encode("utf-8"),
                        "text/plain; charset=utf-8",
                        clean_path=clean_path,
                        out_of_prefix=False,
                        head_only=head_only,
                    )
                    return

                suffix = target.suffix.lower()
                if suffix == ".wasm" and outer.override_wasm_mime:
                    ctype = outer.override_wasm_mime
                else:
                    ctype = EXPLICIT_MIME_MAP.get(suffix, "application/octet-stream")

                data = target.read_bytes()
                self._send_bytes(
                    200,
                    data,
                    ctype,
                    clean_path=clean_path,
                    out_of_prefix=False,
                    head_only=head_only,
                )

            def do_GET(self) -> None:  # noqa: N802
                self._handle(head_only=False)

            def do_HEAD(self) -> None:  # noqa: N802
                self._handle(head_only=True)

        self._httpd = _ReusableThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = int(self._httpd.server_address[1])
        self._thread = threading.Thread(
            target=self._httpd.serve_forever,
            kwargs={"poll_interval": 0.05},
            daemon=True,
        )
        self._thread.start()
        return self

    def stop(self) -> None:
        if self._httpd is not None:
            self._httpd.shutdown()
            self._httpd.server_close()
            self._httpd = None
        if self._thread is not None:
            self._thread.join(timeout=2.0)
            self._thread = None

    def __enter__(self) -> "SubpathServer":
        return self.start()

    def __exit__(self, exc_type: object, exc: object, tb: object) -> None:
        self.stop()

    def assert_subpath_hygiene(self, *, allow_paths_404: tuple[str, ...] = ()) -> None:
        recs = self.records
        assert len(recs) > 0, "SubpathServer recorded zero HTTP requests"
        bad_prefix = [r for r in recs if r.out_of_prefix and r.clean_path not in allow_paths_404]
        assert not bad_prefix, (
            "Root-absolute or out-of-prefix requests detected (breaks GitHub Pages /ocarina-blood/): "
            + ", ".join(f"{r.method} {r.raw_path} -> {r.status}" for r in bad_prefix)
        )
        bad_status = [
            r for r in recs
            if r.status >= 400 and r.clean_path not in allow_paths_404
        ]
        assert not bad_status, (
            "HTTP >= 400 asset failures detected: "
            + ", ".join(f"{r.method} {r.raw_path} -> {r.status}" for r in bad_status)
        )
        for r in recs:
            assert "cross-origin-opener-policy" not in r.headers, (
                f"Forbidden COOP header sent on {r.raw_path}"
            )
            assert "cross-origin-embedder-policy" not in r.headers, (
                f"Forbidden COEP header sent on {r.raw_path}"
            )
            assert r.headers.get("cache-control") == "no-store", (
                f"Expected Cache-Control: no-store on {r.raw_path}"
            )
