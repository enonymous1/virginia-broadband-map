"""Pipeline entry point: land, transform, validate, report.

Runs the full-data gates and writes the committed data-quality report.
Tile building is a separate stage (etl.tile) because it also runs in CI
from the committed aggregates without the raw data.

Usage:
    python -m etl.pipeline --raw-dir data/raw
    python -m etl.pipeline --raw-glob "..." --block-file "..."
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

from etl import VINTAGE
from etl.land import land
from etl.transform import ROOT, transform
from etl.validate import validate_committed, validate_stats


def run(
    raw_glob: str,
    block_file: str,
    raw_dir: Path | None = None,
    expected_cap_excluded: int | None = 44,
) -> dict[str, object]:
    started = time.time()
    print(f"pipeline start, vintage {VINTAGE}", flush=True)
    if raw_dir is not None:
        land(raw_dir)
    stats = transform(raw_glob, block_file, ROOT / "data", ROOT / "public" / "data")
    validate_stats(stats, expected_cap_excluded=expected_cap_excluded)
    committed = validate_committed(ROOT / "data")
    report = {
        **stats,
        "committed_validation": committed,
        "pipeline_seconds": round(time.time() - started, 1),
        "gates": {
            "block_rows": "pass",
            "null_geoids": "pass",
            "reconciliation_vs_planisphere_133_of_133": "pass",
            "locations_crosscheck": "pass",
            "speed_cap_exclusion_counted": "pass",
            "committed_aggregate_consistency": "pass",
        },
    }
    report_path = ROOT / "data" / f"data-quality-{VINTAGE}.json"
    report_path.write_text(json.dumps(report, indent=1) + "\n")
    print(f"pipeline done in {report['pipeline_seconds']}s: {report_path}", flush=True)
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--raw-dir", type=Path)
    parser.add_argument(
        "--raw-glob",
        default="data/raw/nbm_raw/release=2026-06-01/state_usps=VA/**/*.parquet",
    )
    parser.add_argument(
        "--block-file",
        default="data/raw/nbm_block-J26/state_abbr=VA/data_0.parquet",
    )
    args = parser.parse_args(argv)
    run(args.raw_glob, args.block_file, raw_dir=args.raw_dir)
    return 0


if __name__ == "__main__":
    sys.exit(main())
