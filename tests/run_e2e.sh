#!/usr/bin/env bash
# Unified Master E2E Test Runner for Ocarina of Time (Blood v0.0.25 + Cross-Platform Mobile PWA).
# Coordinates Layer 2 (Node.js v22 zero-dep WASM32 host) + Layer 3 (Python Playwright 6-profile
# WebKit iPhone 15 Pro + Chromium Pixel 7 Android + 360x740 Compact + Desktop),
# isolated --self-check (syntax + Layer 2 + Layer 3 74/74 + 11 Web mutations + fail-loud CLI/artifact gates),
# and 12-column verify/ledger.tsv integration.

set -euo pipefail

TESTS_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_PROJECT_ROOT="$(cd -- "$TESTS_DIR/.." && pwd)"

PYTHON_BIN="${OCARINA_PYTHON:-/opt/pyenv/shims/python3}"
if [[ ! -x "$PYTHON_BIN" ]]; then
  PYTHON_BIN="$(command -v python3 || true)"
fi
NODE_BIN="${OCARINA_NODE:-$(command -v node || true)}"

export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-/opt/ms-playwright}"
export PYTHONDONTWRITEBYTECODE=1

TIER="all"
WASM_ONLY=0
WEB_ONLY=0
SELF_CHECK=0
FEATURE=""
FILTER=""
LIST_ONLY=0
JSON_MODE=0
PROJECT_ROOT="$DEFAULT_PROJECT_ROOT"
ARTIFACTS_DIR=""
VERIFY_LEDGER=0
RECORD_LEDGER=0
WASM_PATH=""

usage() {
  cat <<'EOF'
Usage: tests/run_e2e.sh [OPTIONS]
  --tier 1|2|3|4|all        Run specified tier(s) against real web/ocarina.wasm & web/ (default: all)
  --wasm-only               Run Layer 2 (Node v22 WASM host tests) only
  --web-only                Run Layer 3 (Python Playwright iPhone + Android + Desktop tests) only
  --self-check              Run isolated self-verification pipeline (honors --web-only / --wasm-only):
                              1. bash -n + executable permission on tests/run_e2e.sh
                              2. node --check on all tests/wasm/**/*.mjs (unless --web-only)
                              3. python3 -m py_compile (temp cache) on all tests/e2e/**/*.py (unless --wasm-only)
                              4. tests/check_coverage.py if present (full mode)
                              5. Layer 2 isolated WASM self-check + 9 negative mutations (unless --web-only)
                              6. Layer 3 isolated 6-profile Playwright self-check (74/74 + 11 mutations, unless --wasm-only)
                              7. Fail-loud missing-artifact, mock-rejection & CLI validation checks
  --feature <1..40>         Filter execution/listing to a single feature ID (1..40)
  --filter <pattern>        Filter execution/listing by test ID/title/area substring
  --list                    List registered tests without executing them
  --json                    Emit machine-readable JSON output
  --project-root <dir>      Override project root (default: parent of tests/)
  --artifacts-dir <dir>     Save Retina PNG visual proofs + capture_manifest.json (+ e2e_report.json in --json mode)
  --wasm <path>             Override WASM binary path for Layer 2 (default: <project-root>/web/ocarina.wasm)
  --verify-ledger           Read-only validation of <project-root>/verify/ledger.tsv (12-column schema)
  --record-ledger           Opt-in O7-only: record passing real-tier E2E proofs into verify/ledger.tsv
                            (strictly refused in --self-check and refused with ad-hoc --filter)
  --help, -h                Show usage and exit 0
EOF
}

require_opt_arg() {
  local flag="$1"
  local argc="$2"
  local val="${3:-}"
  if [[ "$argc" -lt 2 || -z "$val" || "$val" == --* ]]; then
    echo "[FAIL-LOUD] Missing value for ${flag}" >&2
    usage >&2
    exit 2
  fi
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --tier)
      require_opt_arg "$1" "$#" "${2:-}"
      TIER="$2"
      shift 2
      ;;
    --wasm-only)
      WASM_ONLY=1
      shift
      ;;
    --web-only)
      WEB_ONLY=1
      shift
      ;;
    --self-check)
      SELF_CHECK=1
      shift
      ;;
    --feature)
      require_opt_arg "$1" "$#" "${2:-}"
      FEATURE="$2"
      shift 2
      ;;
    --filter)
      require_opt_arg "$1" "$#" "${2:-}"
      FILTER="$2"
      shift 2
      ;;
    --list)
      LIST_ONLY=1
      shift
      ;;
    --json)
      JSON_MODE=1
      shift
      ;;
    --project-root)
      require_opt_arg "$1" "$#" "${2:-}"
      PROJECT_ROOT="$2"
      shift 2
      ;;
    --artifacts-dir)
      require_opt_arg "$1" "$#" "${2:-}"
      ARTIFACTS_DIR="$2"
      shift 2
      ;;
    --wasm)
      require_opt_arg "$1" "$#" "${2:-}"
      WASM_PATH="$2"
      shift 2
      ;;
    --verify-ledger)
      VERIFY_LEDGER=1
      shift
      ;;
    --record-ledger)
      RECORD_LEDGER=1
      shift
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    *)
      echo "[FAIL-LOUD] Unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if [[ "$WASM_ONLY" -eq 1 && "$WEB_ONLY" -eq 1 ]]; then
  echo "[FAIL-LOUD] Cannot specify both --wasm-only and --web-only" >&2
  exit 2
fi

case "$TIER" in
  1|2|3|4|all) ;;
  *)
    echo "[FAIL-LOUD] Invalid --tier value: $TIER (expected 1|2|3|4|all)" >&2
    exit 2
    ;;
esac

if [[ -n "$FEATURE" ]]; then
  if [[ ! "$FEATURE" =~ ^[0-9]+$ ]] || [[ "${#FEATURE}" -gt 9 ]] || (( 10#$FEATURE < 1 || 10#$FEATURE > 40 )); then
    echo "[FAIL-LOUD] Invalid --feature value: $FEATURE (expected integer 1..40)" >&2
    exit 2
  fi
  FEATURE="$((10#$FEATURE))"
fi

if [[ "$SELF_CHECK" -eq 1 && "$RECORD_LEDGER" -eq 1 ]]; then
  echo "[FAIL-LOUD] --record-ledger is strictly refused during --self-check" >&2
  exit 2
fi

if [[ "$RECORD_LEDGER" -eq 1 && -n "$FILTER" ]]; then
  echo "[FAIL-LOUD] --record-ledger cannot be combined with ad-hoc --filter" >&2
  exit 2
fi

# Verify required runtime interpreters
if [[ "$WEB_ONLY" -eq 0 || "$SELF_CHECK" -eq 1 ]]; then
  if [[ -z "$NODE_BIN" || ! -x "$NODE_BIN" ]]; then
    echo "[FAIL-LOUD] node binary not found" >&2
    exit 2
  fi
  NODE_MAJOR="$("$NODE_BIN" -e 'console.log(process.versions.node.split(".")[0])')"
  if [[ "$NODE_MAJOR" -lt 22 ]]; then
    echo "[FAIL-LOUD] Node.js >= 22 required, found v$NODE_MAJOR" >&2
    exit 2
  fi
fi

if [[ -z "$PYTHON_BIN" || ! -x "$PYTHON_BIN" ]]; then
  echo "[FAIL-LOUD] python3 binary not found" >&2
  exit 2
fi

# --- Mode 1: Read-Only Ledger Validation ---
if [[ "$VERIFY_LEDGER" -eq 1 && "$SELF_CHECK" -eq 0 && "$LIST_ONLY" -eq 0 ]]; then
  exec "$PYTHON_BIN" -B "$TESTS_DIR/e2e/run_e2e_web.py" --verify-ledger --project-root "$PROJECT_ROOT"
fi

# --- Mode 2: Unified Listing (--list [--json]) ---
if [[ "$LIST_ONLY" -eq 1 ]]; then
  COMMON_ARGS=(--tier "$TIER")
  if [[ -n "$FEATURE" ]]; then COMMON_ARGS+=(--feature "$FEATURE"); fi
  if [[ -n "$FILTER" ]]; then COMMON_ARGS+=(--filter "$FILTER"); fi

  if [[ "$JSON_MODE" -eq 1 ]]; then
    if [[ "$WASM_ONLY" -eq 1 ]]; then
      exec "$NODE_BIN" "$TESTS_DIR/wasm/run_wasm_tests.mjs" --list --json "${COMMON_ARGS[@]}"
    elif [[ "$WEB_ONLY" -eq 1 ]]; then
      exec "$PYTHON_BIN" -B "$TESTS_DIR/e2e/run_e2e_web.py" --list --json "${COMMON_ARGS[@]}"
    else
      WASM_JSON="$("$NODE_BIN" "$TESTS_DIR/wasm/run_wasm_tests.mjs" --list --json "${COMMON_ARGS[@]}")"
      WEB_JSON="$("$PYTHON_BIN" -B "$TESTS_DIR/e2e/run_e2e_web.py" --list --json "${COMMON_ARGS[@]}")"
      "$PYTHON_BIN" -B -c '
import json, sys
wasm = json.loads(sys.argv[1])
web = json.loads(sys.argv[2])
tests = wasm.get("tests", []) + web.get("tests", [])
by_tier = {"1": 0, "2": 0, "3": 0, "4": 0}
by_feature = {}
for t in tests:
    tk = str(t["tier"])
    by_tier[tk] = by_tier.get(tk, 0) + 1
    for f in t["features"]:
        fk = str(f)
        by_feature[fk] = by_feature.get(fk, 0) + 1
print(json.dumps({
    "total": len(tests),
    "byTier": by_tier,
    "byFeature": by_feature,
    "layers": [wasm, web],
    "tests": tests,
}, indent=2))
' "$WASM_JSON" "$WEB_JSON"
    fi
  else
    if [[ "$WEB_ONLY" -eq 0 ]]; then
      "$NODE_BIN" "$TESTS_DIR/wasm/run_wasm_tests.mjs" --list "${COMMON_ARGS[@]}"
    fi
    if [[ "$WASM_ONLY" -eq 0 ]]; then
      "$PYTHON_BIN" -B "$TESTS_DIR/e2e/run_e2e_web.py" --list "${COMMON_ARGS[@]}"
    fi
  fi
  exit 0
fi

# --- Mode 3: Isolated --self-check Pipeline ---
if [[ "$SELF_CHECK" -eq 1 ]]; then
  RUN_TMP="$(mktemp -d -t ocarina-e2e-selfcheck-XXXXXX)"
  trap 'rm -rf "$RUN_TMP"' EXIT
  PY_CACHE="$RUN_TMP/pycache"
  mkdir -p "$PY_CACHE"

  echo "=== [SELF-CHECK 1] Bash syntax & executable permission on tests/run_e2e.sh ==="
  bash -n "$TESTS_DIR/run_e2e.sh"
  test -x "$TESTS_DIR/run_e2e.sh"
  echo "PASS self-check-1 bash -n & chmod +x"

  if [[ "$WEB_ONLY" -eq 0 ]]; then
    echo "=== [SELF-CHECK 2] Node.js --check syntax audit on tests/wasm/**/*.mjs ==="
    MJS_COUNT=0
    while IFS= read -r -d '' f; do
      "$NODE_BIN" --check "$f"
      MJS_COUNT=$((MJS_COUNT + 1))
    done < <(find "$TESTS_DIR/wasm" -type f \( -name '*.mjs' -o -name '*.js' \) -print0)
    if [[ "$MJS_COUNT" -eq 0 ]]; then
      echo "FAIL self-check-2 — zero JS/MJS files found under tests/wasm" >&2
      exit 1
    fi
    echo "PASS self-check-2 node --check ($MJS_COUNT files)"
  fi

  if [[ "$WASM_ONLY" -eq 0 ]]; then
    echo "=== [SELF-CHECK 3] Python py_compile audit on tests/e2e/**/*.py (isolated temp cache) ==="
    PY_COUNT=0
    while IFS= read -r -d '' f; do
      PYTHONPYCACHEPREFIX="$PY_CACHE" "$PYTHON_BIN" -m py_compile "$f"
      PY_COUNT=$((PY_COUNT + 1))
    done < <(find "$TESTS_DIR/e2e" -type f -name '*.py' -print0)
    if [[ -f "$TESTS_DIR/check_coverage.py" ]]; then
      PYTHONPYCACHEPREFIX="$PY_CACHE" "$PYTHON_BIN" -m py_compile "$TESTS_DIR/check_coverage.py"
      PY_COUNT=$((PY_COUNT + 1))
    fi
    if [[ "$PY_COUNT" -eq 0 ]]; then
      echo "FAIL self-check-3 — zero Python files found under tests/e2e" >&2
      exit 1
    fi
    echo "PASS self-check-3 py_compile ($PY_COUNT files, zero __pycache__ pollution)"
  fi

  if [[ "$WASM_ONLY" -eq 0 && "$WEB_ONLY" -eq 0 && -f "$TESTS_DIR/check_coverage.py" ]]; then
    echo "=== [SELF-CHECK 4] 40-Feature Registry, 6-Property & Anti-Stub Audit (tests/check_coverage.py) ==="
    "$PYTHON_BIN" -B "$TESTS_DIR/check_coverage.py"
  fi

  if [[ "$WEB_ONLY" -eq 0 ]]; then
    echo "=== [SELF-CHECK 5] Layer 2 isolated WASM self-check + deep-world fail-loud + 9 mutations ==="
    "$NODE_BIN" "$TESTS_DIR/wasm/self_check.mjs"
  fi

  if [[ "$WASM_ONLY" -eq 0 ]]; then
    echo "=== [SELF-CHECK 6] Layer 3 isolated 6-profile Playwright self-check (74/74 + 11 mutations) ==="
    PYTHONPYCACHEPREFIX="$PY_CACHE" "$PYTHON_BIN" -B "$TESTS_DIR/e2e/self_check_web_fixture.py"
  fi

  echo "=== [SELF-CHECK 7] Fail-loud missing-artifact, mock-rejection & CLI regression checks ==="
  EMPTY_ROOT="$RUN_TMP/empty_project"
  mkdir -p "$EMPTY_ROOT"

  expect_fail_loud() {
    local label="$1"
    shift
    local out_file="$RUN_TMP/out_${label}.txt"
    local err_file="$RUN_TMP/err_${label}.txt"
    set +e
    "$@" >"$out_file" 2>"$err_file"
    local rc=$?
    set -e
    if [[ "$rc" -ne 2 ]]; then
      echo "FAIL self-check-7-${label} — expected exit 2, got exit $rc" >&2
      cat "$err_file" >&2
      exit 1
    fi
    if ! grep -q '\[FAIL-LOUD\]' "$err_file"; then
      echo "FAIL self-check-7-${label} — stderr lacked [FAIL-LOUD] diagnostic" >&2
      cat "$err_file" >&2
      exit 1
    fi
    if grep -qi 'unbound variable' "$err_file"; then
      echo "FAIL self-check-7-${label} — bash unbound variable error leaked" >&2
      cat "$err_file" >&2
      exit 1
    fi
    echo "  PASS fail-loud ${label} (exit=2)"
  }

  # Missing-artifact gates
  if [[ "$WASM_ONLY" -eq 0 && "$WEB_ONLY" -eq 0 ]]; then
    expect_fail_loud "empty_all_tier1" "$TESTS_DIR/run_e2e.sh" --project-root "$EMPTY_ROOT" --tier 1
  fi
  if [[ "$WEB_ONLY" -eq 0 ]]; then
    expect_fail_loud "empty_wasm_only_tier1" "$TESTS_DIR/run_e2e.sh" --project-root "$EMPTY_ROOT" --wasm-only --tier 1
  fi
  if [[ "$WASM_ONLY" -eq 0 ]]; then
    expect_fail_loud "empty_web_only_tier1" "$TESTS_DIR/run_e2e.sh" --project-root "$EMPTY_ROOT" --web-only --tier 1

    # Mock WASM rejection under production Layer 3 --strict-real
    MOCK_ROOT="$RUN_TMP/mock_project"
    mkdir -p "$MOCK_ROOT/web"
    printf '<!doctype html><html><body></body></html>\n' > "$MOCK_ROOT/web/index.html"
    "$NODE_BIN" "$TESTS_DIR/wasm/self_check_wasm_gen.mjs" --out "$MOCK_ROOT/web/ocarina.wasm" >/dev/null
    expect_fail_loud "web_strict_real_rejects_mock" "$TESTS_DIR/run_e2e.sh" --project-root "$MOCK_ROOT" --web-only --tier 1
  fi

  # CLI argument & conflict fail-loud checks
  expect_fail_loud "missing_tier" "$TESTS_DIR/run_e2e.sh" --tier
  expect_fail_loud "missing_tier_flagval" "$TESTS_DIR/run_e2e.sh" --tier --list
  expect_fail_loud "missing_feature" "$TESTS_DIR/run_e2e.sh" --feature
  expect_fail_loud "missing_filter" "$TESTS_DIR/run_e2e.sh" --filter
  expect_fail_loud "missing_project_root" "$TESTS_DIR/run_e2e.sh" --project-root
  expect_fail_loud "missing_artifacts_dir" "$TESTS_DIR/run_e2e.sh" --artifacts-dir
  expect_fail_loud "invalid_tier" "$TESTS_DIR/run_e2e.sh" --tier 99 --list
  expect_fail_loud "invalid_feature_0" "$TESTS_DIR/run_e2e.sh" --feature 0 --list
  expect_fail_loud "invalid_feature_41" "$TESTS_DIR/run_e2e.sh" --feature 41 --list
  expect_fail_loud "invalid_feature_abc" "$TESTS_DIR/run_e2e.sh" --feature abc --list
  expect_fail_loud "unknown_flag" "$TESTS_DIR/run_e2e.sh" --not-a-real-flag
  expect_fail_loud "both_only_conflict" "$TESTS_DIR/run_e2e.sh" --wasm-only --web-only
  expect_fail_loud "selfcheck_record_refused" "$TESTS_DIR/run_e2e.sh" --self-check --record-ledger
  expect_fail_loud "record_filter_refused" "$TESTS_DIR/run_e2e.sh" --record-ledger --filter T1-F36-01

  echo "=== ALL SELF-CHECK GATES PASSED ==="
  exit 0
fi

# --- Mode 4: Real E2E Execution Against Live <project-root>/web/ocarina.wasm & <project-root>/web/ ---
RUN_WASM=1
RUN_WEB=1
if [[ "$WASM_ONLY" -eq 1 ]]; then RUN_WEB=0; fi
if [[ "$WEB_ONLY" -eq 1 ]]; then RUN_WASM=0; fi

EFFECTIVE_WASM="${WASM_PATH:-$PROJECT_ROOT/web/ocarina.wasm}"

# Strict fail-loud artifact preflight (NEVER fall back to any mock fixture!)
if [[ "$RUN_WASM" -eq 1 ]]; then
  if [[ ! -s "$EFFECTIVE_WASM" ]]; then
    echo "[FAIL-LOUD] Missing or empty required WASM artifact: $EFFECTIVE_WASM" >&2
    exit 2
  fi
fi
if [[ "$RUN_WEB" -eq 1 ]]; then
  if [[ ! -s "$PROJECT_ROOT/web/index.html" || ! -s "$PROJECT_ROOT/web/ocarina.wasm" ]]; then
    echo "[FAIL-LOUD] Missing or empty required Web artifact(s) in $PROJECT_ROOT/web/ (need index.html and ocarina.wasm)" >&2
    exit 2
  fi
fi

OVERALL_RC=0
WASM_OUT=""
WEB_OUT=""

# Cross-layer --list --json match-count dispatch when BOTH layers are active with --filter or --feature.
# Skips a 0-match layer cleanly iff the other layer matches >= 1 test; exits 2 [FAIL-LOUD] when 0+0==0.
# Single-layer --wasm-only / --web-only bypasses this so 0 matches always fail-loud exit 2.
if [[ "$RUN_WASM" -eq 1 && "$RUN_WEB" -eq 1 && ( -n "$FILTER" || -n "$FEATURE" ) ]]; then
  LIST_ARGS=(--tier "$TIER")
  if [[ -n "$FEATURE" ]]; then LIST_ARGS+=(--feature "$FEATURE"); fi
  if [[ -n "$FILTER" ]]; then LIST_ARGS+=(--filter "$FILTER"); fi

  WASM_MATCH="$("$NODE_BIN" "$TESTS_DIR/wasm/run_wasm_tests.mjs" --list --json "${LIST_ARGS[@]}" | "$PYTHON_BIN" -B -c 'import json,sys; print(int(json.load(sys.stdin).get("total", 0)))')"
  WEB_MATCH="$("$PYTHON_BIN" -B "$TESTS_DIR/e2e/run_e2e_web.py" --list --json "${LIST_ARGS[@]}" | "$PYTHON_BIN" -B -c 'import json,sys; print(int(json.load(sys.stdin).get("total", 0)))')"

  if (( WASM_MATCH + WEB_MATCH == 0 )); then
    echo "[FAIL-LOUD] Zero E2E tests matched filter criteria across WASM and Web layers (tier=${TIER}, feature=${FEATURE:-all}, filter=${FILTER:-none})" >&2
    exit 2
  fi
  if (( WASM_MATCH == 0 )); then
    RUN_WASM=0
    WASM_OUT='{"layer":"wasm","executed":0,"passed":0,"failed":0,"skipped":0,"elapsedMs":0,"results":[]}'
  fi
  if (( WEB_MATCH == 0 )); then
    RUN_WEB=0
    WEB_OUT='{"layer":"web","executed":0,"passed":0,"failed":0,"skipped":0,"elapsedMs":0,"results":[]}'
  fi
fi

COMMON_ARGS=(--tier "$TIER" --project-root "$PROJECT_ROOT" --strict-real)
if [[ -n "$FEATURE" ]]; then COMMON_ARGS+=(--feature "$FEATURE"); fi
if [[ -n "$FILTER" ]]; then COMMON_ARGS+=(--filter "$FILTER"); fi

if [[ "$RUN_WASM" -eq 1 ]]; then
  WASM_ARGS=("${COMMON_ARGS[@]}")
  if [[ -n "$WASM_PATH" ]]; then WASM_ARGS+=(--wasm "$WASM_PATH"); fi
  if [[ "$JSON_MODE" -eq 1 ]]; then WASM_ARGS+=(--json); fi
  set +e
  if [[ "$JSON_MODE" -eq 1 ]]; then
    WASM_OUT="$("$NODE_BIN" "$TESTS_DIR/wasm/run_wasm_tests.mjs" "${WASM_ARGS[@]}")"
    W_RC=$?
  else
    "$NODE_BIN" "$TESTS_DIR/wasm/run_wasm_tests.mjs" "${WASM_ARGS[@]}"
    W_RC=$?
  fi
  set -e
  if [[ "$W_RC" -ne 0 ]]; then
    OVERALL_RC="$W_RC"
  fi
fi

if [[ "$RUN_WEB" -eq 1 ]]; then
  WEB_ARGS=("${COMMON_ARGS[@]}")
  if [[ -n "$ARTIFACTS_DIR" ]]; then WEB_ARGS+=(--artifacts-dir "$ARTIFACTS_DIR"); fi
  if [[ "$JSON_MODE" -eq 1 ]]; then WEB_ARGS+=(--json); fi
  if [[ "$RECORD_LEDGER" -eq 1 ]]; then WEB_ARGS+=(--record-ledger); fi
  set +e
  if [[ "$JSON_MODE" -eq 1 ]]; then
    WEB_OUT="$("$PYTHON_BIN" -B "$TESTS_DIR/e2e/run_e2e_web.py" "${WEB_ARGS[@]}")"
    B_RC=$?
  else
    "$PYTHON_BIN" -B "$TESTS_DIR/e2e/run_e2e_web.py" "${WEB_ARGS[@]}"
    B_RC=$?
  fi
  set -e
  if [[ "$B_RC" -ne 0 ]]; then
    if [[ "$OVERALL_RC" -eq 0 || "$B_RC" -eq 2 ]]; then
      OVERALL_RC="$B_RC"
    fi
  fi
fi

if [[ "$JSON_MODE" -eq 1 ]]; then
  REPORT_JSON="$("$PYTHON_BIN" -B -c '
import json, sys
parts = []
for raw in (sys.argv[1], sys.argv[2]):
    if raw.strip():
        parts.append(json.loads(raw))
executed = sum(p.get("executed", 0) for p in parts)
passed = sum(p.get("passed", 0) for p in parts)
failed = sum(p.get("failed", 0) for p in parts)
skipped = sum(p.get("skipped", 0) for p in parts)
elapsed_ms = round(sum(p.get("elapsedMs", 0.0) for p in parts), 2)
print(json.dumps({
    "executed": executed,
    "passed": passed,
    "failed": failed,
    "skipped": skipped,
    "elapsedMs": elapsed_ms,
    "layers": parts,
}, indent=2))
' "$WASM_OUT" "$WEB_OUT")"
  echo "$REPORT_JSON"
  if [[ -n "$ARTIFACTS_DIR" ]]; then
    mkdir -p "$ARTIFACTS_DIR"
    printf '%s\n' "$REPORT_JSON" > "$ARTIFACTS_DIR/e2e_report.json"
  fi
fi

exit "$OVERALL_RC"
