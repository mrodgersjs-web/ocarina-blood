#!/usr/bin/env python3
"""Production Layer 3 (Python Playwright 6-Profile Cross-Platform Mobile/Desktop) E2E Runner.

STRICTLY OPAQUE-BOX & FAIL-LOUD:
- NEVER imports self_check_web_fixture.py.
- Targets `<project-root>/web/` strictly mounted under `/ocarina-blood/`.
- Exits with code 2 and `[FAIL-LOUD]` if `web/index.html` or `web/ocarina.wasm` is missing.
- Exits 0 ONLY when executed > 0 && failed == 0 && skipped == 0.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import List, Optional

# Allow running both as `python3 tests/e2e/run_e2e_web.py` and `-m tests.e2e.run_e2e_web`
if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from tests.e2e.browser_harness import BrowserPool
from tests.e2e.ledger import append_ledger_rows, make_ledger_row, validate_ledger_file
from tests.e2e.sram_png import write_capture_manifest
from tests.e2e.subpath_server import ArtifactMissingError, SubpathServer
from tests.e2e.suites import WebTestContext, build_web_registry, execute_web_tests

DEFAULT_PROJECT_ROOT = Path(__file__).resolve().parents[2]


class _FailLoudArgumentParser(argparse.ArgumentParser):
    def error(self, message: str) -> None:
        self.print_usage(sys.stderr)
        print(f"[FAIL-LOUD] CLI Error: {message}", file=sys.stderr)
        raise SystemExit(2)


def _parse_feature_id(raw: str) -> int:
    try:
        val = int(raw)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"Invalid --feature {raw!r} (expected integer 1..40)") from exc
    if val < 1 or val > 40:
        raise argparse.ArgumentTypeError(f"Invalid --feature {val} (expected integer 1..40)")
    return val


def parse_args(argv: Optional[List[str]] = None) -> argparse.Namespace:
    p = _FailLoudArgumentParser(description="Ocarina of Time Layer 3 Playwright Mobile/Desktop E2E Runner")
    p.add_argument("--tier", choices=["1", "2", "3", "4", "all"], default="all")
    p.add_argument("--feature", type=_parse_feature_id, default=None)
    p.add_argument("--filter", dest="pattern", default=None)
    p.add_argument("--list", action="store_true", dest="list_only")
    p.add_argument("--json", action="store_true", dest="as_json")
    p.add_argument("--strict-real", action="store_true", default=True)
    p.add_argument("--project-root", type=Path, default=DEFAULT_PROJECT_ROOT)
    p.add_argument("--web-dir", type=Path, default=None)
    p.add_argument("--artifacts-dir", type=Path, default=None)
    p.add_argument("--verify-ledger", action="store_true")
    p.add_argument("--record-ledger", action="store_true")
    return p.parse_args(argv)


def main(argv: Optional[List[str]] = None) -> int:
    args = parse_args(argv)
    project_root = args.project_root.resolve()
    web_dir = (args.web_dir or (project_root / "web")).resolve()

    if args.verify_ledger:
        ledger_path = project_root / "verify" / "ledger.tsv"
        ok, errs = validate_ledger_file(ledger_path)
        if not ok:
            print(f"[FAIL-LOUD] Ledger validation failed: {'; '.join(errs)}", file=sys.stderr)
            return 1
        print(f"Ledger OK: {ledger_path}")
        return 0

    reg = build_web_registry()
    selected = reg.filter(tier=args.tier, feature=args.feature, pattern=args.pattern)

    if args.list_only:
        summary = reg.summary(selected)
        if args.as_json:
            print(json.dumps(summary))
        else:
            print(f"Layer 3 (Web Playwright) Registered Tests: {summary['total']}")
            for t in summary["tests"]:
                feats = ",".join(f"F{f:02d}" for f in t["features"])
                print(f"  [{t['id']}] T{t['tier']} {feats} ({t['profile']}) — {t['title']}")
        return 0

    if not selected:
        print("[FAIL-LOUD] Zero Layer 3 Web tests matched filter criteria.", file=sys.stderr)
        return 2

    try:
        server = SubpathServer(
            web_dir,
            mount_prefix="/ocarina-blood",
            require_artifacts=True,
            strict_real=bool(args.strict_real),
        )
    except ArtifactMissingError as exc:
        print(str(exc), file=sys.stderr)
        return 2

    with server, BrowserPool() as pool:
        ctx = WebTestContext(
            pool=pool,
            server=server,
            web_dir=web_dir,
            artifacts_dir=args.artifacts_dir,
        )
        report = execute_web_tests(selected, ctx)
        if args.artifacts_dir is not None and ctx.manifest_entries:
            write_capture_manifest(args.artifacts_dir, web_dir, ctx.manifest_entries)

    if args.record_ledger and report["executed"] > 0 and report["failed"] == 0:
        ledger_path = project_root / "verify" / "ledger.tsv"
        rows = []
        for r in report["results"]:
            tc = reg.get(r["id"])
            if tc is not None:
                rows.append(
                    make_ledger_row(
                        milestone="O7",
                        layer="web",
                        tier=tc.tier,
                        test_id=tc.id,
                        features=tc.features,
                        properties=tc.properties,
                        profile=tc.profile,
                        verdict=r["status"],
                        duration_ms=r["ms"],
                    )
                )
        append_ledger_rows(ledger_path, rows)

    if args.as_json:
        print(json.dumps(report, indent=2))
    else:
        for r in report["results"]:
            if r["status"] == "PASS":
                print(f"PASS {r['id']} ({r['ms']} ms)")
            else:
                print(f"FAIL {r['id']} — {r['reason']}")
        print(
            f"\nLayer 3 Web Summary: executed={report['executed']} passed={report['passed']} "
            f"failed={report['failed']} skipped={report['skipped']} ({report['elapsedMs']} ms)\n"
            "Epistemic Tags: mobile_execution=EMULATED audio_review=MEASURED_ONLY_NO_HUMAN_LISTENER "
            "motion_review=STILLS_AND_STEPPED_ONLY"
        )

    return 0 if (report["executed"] > 0 and report["failed"] == 0 and report["skipped"] == 0) else 1


if __name__ == "__main__":
    raise SystemExit(main())
