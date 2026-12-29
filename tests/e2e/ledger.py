"""12-column verify/ledger.tsv read-only validator and opt-in O7 --record-ledger helper."""
from __future__ import annotations

import datetime
from pathlib import Path
from typing import List, Sequence, Tuple

LEDGER_COLUMNS = (
    "timestamp_utc",
    "milestone",
    "layer",
    "tier",
    "test_id",
    "features",
    "properties",
    "profile",
    "verdict",
    "duration_ms",
    "artifact",
    "notes",
)


def validate_ledger_file(ledger_path: Path) -> Tuple[bool, List[str]]:
    errors: List[str] = []
    if not ledger_path.is_file():
        return False, [f"Ledger file not found: {ledger_path}"]
    lines = [ln for ln in ledger_path.read_text(encoding="utf-8").splitlines() if ln.strip()]
    if not lines:
        return False, [f"Ledger file is empty: {ledger_path}"]
    header = lines[0].split("\t")
    if len(header) != 12:
        errors.append(f"Expected 12 TSV columns in header, got {len(header)}")
    for idx, line in enumerate(lines[1:], start=2):
        cols = line.split("\t")
        if len(cols) != 12:
            errors.append(f"Line {idx}: expected 12 TSV columns, got {len(cols)}")
    return len(errors) == 0, errors


def append_ledger_rows(
    ledger_path: Path,
    rows: Sequence[Sequence[str]],
) -> None:
    ledger_path.parent.mkdir(parents=True, exist_ok=True)
    need_header = not ledger_path.is_file() or ledger_path.stat().st_size == 0
    with ledger_path.open("a", encoding="utf-8") as fh:
        if need_header:
            fh.write("\t".join(LEDGER_COLUMNS) + "\n")
        for row in rows:
            if len(row) != 12:
                raise ValueError(f"Ledger row must have 12 columns, got {len(row)}")
            fh.write("\t".join(str(c).replace("\t", " ").replace("\n", " ") for c in row) + "\n")


def make_ledger_row(
    *,
    milestone: str,
    layer: str,
    tier: int,
    test_id: str,
    features: Sequence[int],
    properties: Sequence[str],
    profile: str,
    verdict: str,
    duration_ms: float,
    artifact: str = "-",
    notes: str = "mobile_execution=EMULATED audio_review=MEASURED_ONLY",
) -> Tuple[str, ...]:
    ts = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return (
        ts,
        milestone,
        layer,
        f"T{tier}",
        test_id,
        ",".join(f"F{f:02d}" for f in features),
        ",".join(properties),
        profile,
        verdict,
        f"{duration_ms:.1f}",
        artifact,
        notes,
    )
