"""Validate stage: fail-loud gates, never warnings.

Two modes:
- Full-data gates over the transform statistics (raw row counts,
  reconciliation against planisphere metrics, speed-cap exclusion
  count, null GEOIDs, locations cross-check).
- Committed-aggregate gates that CI runs without the raw data: schema,
  row counts, uniqueness, internal consistency between the block
  aggregates, locality rollup, and provider table.

Usage:
    python -m etl.validate --committed
    python -m etl.validate --stats data/data-quality-2026-06-30.json
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import duckdb

from etl import (
    EXPECTED_BLOCKS,
    EXPECTED_LOCALITIES,
    SPEED_CAP_MBPS,
    VINTAGE,
    sql_literal,
)

ROOT = Path(__file__).resolve().parent.parent


class GateFailure(AssertionError):
    pass


def check(condition: bool, message: str) -> None:
    print(f"{'OK  ' if condition else 'FAIL'} {message}", flush=True)
    if not condition:
        raise GateFailure(message)


def validate_stats(
    stats: dict[str, object],
    expected_blocks: int = EXPECTED_BLOCKS,
    expected_localities: int = EXPECTED_LOCALITIES,
    expected_cap_excluded: int | None = None,
) -> None:
    check(
        stats["block_aggregate_rows"] == expected_blocks,
        f"block aggregate rows {stats['block_aggregate_rows']:,} "
        f"== {expected_blocks:,}",
    )
    check(stats["null_block_geoids"] == 0, "no null block GEOIDs in raw claims")
    check(stats["null_brand_names"] == 0, "no null brand names in raw claims")
    recon = stats["reconciliation_vs_planisphere"]
    check(
        recon["localities"] == expected_localities
        and recon["exact"] == expected_localities
        and recon["max_abs_diff"] == 0,
        f"locality reconciliation vs planisphere "
        f"{recon['exact']}/{recon['localities']} exact, "
        f"max diff {recon['max_abs_diff']}",
    )
    cross = stats["locations_crosscheck"]
    check(
        cross["total_abs_diff"] == 0,
        f"per-block locations cross-check diff {cross['total_abs_diff']} "
        f"over {cross['blocks_compared']:,} blocks",
    )
    distribution_total = sum(stats["brand_count_distribution"].values())
    check(
        distribution_total == expected_blocks,
        f"brand-count distribution sums to {distribution_total:,}",
    )
    if expected_cap_excluded is not None:
        check(
            stats["rows_above_speed_cap_excluded"] == expected_cap_excluded,
            f"rows above {SPEED_CAP_MBPS:,} Mbps cap excluded: "
            f"{stats['rows_above_speed_cap_excluded']} "
            f"(expected {expected_cap_excluded})",
        )
    else:
        print(
            f"OK   rows above {SPEED_CAP_MBPS:,} Mbps cap excluded: "
            f"{stats['rows_above_speed_cap_excluded']}",
            flush=True,
        )


def validate_committed(data_dir: Path = ROOT / "data") -> dict[str, object]:
    parquet = data_dir / "block-aggregates" / f"vintage={VINTAGE}" / "data_0.parquet"
    locality_csv = data_dir / f"locality-rollup-{VINTAGE}.csv"
    provider_csv = data_dir / f"provider-table-{VINTAGE}.csv"
    for path in (parquet, locality_csv, provider_csv):
        check(path.exists(), f"committed output exists: {path.name}")
    con = duckdb.connect()
    con.execute(
        f"CREATE VIEW blocks AS SELECT * FROM read_parquet({sql_literal(str(parquet))})"
    )
    con.execute(
        "CREATE VIEW localities AS SELECT * FROM "
        f"read_csv({sql_literal(str(locality_csv))}, header = true)"
    )
    con.execute(
        "CREATE VIEW providers AS SELECT * FROM "
        f"read_csv({sql_literal(str(provider_csv))}, header = true)"
    )
    one = lambda sql: con.execute(sql).fetchone()[0]  # noqa: E731
    rows = one("SELECT count(*) FROM blocks")
    check(rows == EXPECTED_BLOCKS, f"committed block rows {rows:,} == 163,491")
    check(one("SELECT count(*) FROM blocks WHERE geoid IS NULL") == 0, "no null GEOIDs")
    check(
        one("SELECT count(*) - count(DISTINCT geoid) FROM blocks") == 0,
        "GEOIDs unique",
    )
    check(
        one("SELECT count(*) FROM blocks WHERE length(geoid) <> 15") == 0,
        "GEOIDs are 15 digits",
    )
    check(
        one("SELECT count(DISTINCT locality_fips) FROM blocks") == EXPECTED_LOCALITIES,
        "133 localities in block aggregates",
    )
    check(
        one("SELECT count(*) FROM localities") == EXPECTED_LOCALITIES,
        "133 rows in locality rollup",
    )
    check(
        one(
            "SELECT count(*) FROM blocks WHERE share_wired_100_20 < 0 "
            "OR share_wired_100_20 > 1"
        )
        == 0,
        "shares within 0..1",
    )
    check(
        one(
            "SELECT count(*) FROM blocks WHERE locations_total = 0 "
            "AND share_wired_100_20 IS NOT NULL"
        )
        == 0,
        "no-location blocks carry null share, not zero",
    )
    check(
        one(
            f"SELECT count(*) FROM blocks WHERE max_advertised_down_mbps "
            f"> {SPEED_CAP_MBPS}"
        )
        == 0,
        f"no advertised download above the {SPEED_CAP_MBPS:,} Mbps cap",
    )
    check(
        one(
            "SELECT count(*) FROM blocks WHERE wired_brand_count > 0 "
            "AND (wired_brands IS NULL OR brand_detail IS NULL)"
        )
        == 0,
        "claimed blocks carry brand list and detail",
    )
    check(
        one(
            "SELECT count(*) FROM blocks WHERE wired_brand_count = 0 "
            "AND wired_brands IS NOT NULL"
        )
        == 0,
        "unclaimed blocks carry no brand list",
    )
    check(
        one("SELECT abs(sum(blocks) - (SELECT count(*) FROM blocks)) FROM localities")
        == 0,
        "locality rollup block total matches aggregates",
    )
    check(
        one(
            "SELECT abs(sum(locations_total) - "
            "(SELECT sum(locations_total) FROM blocks)) FROM localities"
        )
        == 0,
        "locality rollup location total matches aggregates",
    )
    check(
        one("SELECT count(*) FROM providers WHERE locations_reached <= 0") == 0,
        "provider table reach positive",
    )
    check(
        one(f"SELECT count(*) FROM blocks WHERE vintage <> '{VINTAGE}'") == 0,
        f"vintage stamped {VINTAGE} on every block row",
    )
    summary = {
        "block_rows": rows,
        "localities": EXPECTED_LOCALITIES,
        "providers": one("SELECT count(*) FROM providers"),
        "parquet_bytes": parquet.stat().st_size,
    }
    print(f"committed gates done: {summary}", flush=True)
    return summary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--committed", action="store_true")
    parser.add_argument("--stats", type=Path)
    parser.add_argument("--data-dir", type=Path, default=ROOT / "data")
    args = parser.parse_args(argv)
    try:
        if args.stats:
            validate_stats(json.loads(args.stats.read_text()))
        if args.committed or not args.stats:
            validate_committed(args.data_dir)
    except GateFailure as error:
        print(f"GATE FAILURE: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
