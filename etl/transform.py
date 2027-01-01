"""Transform stage: raw BDC claims to block aggregates with DuckDB.

Definitions (docs/methodology.md is the contract):
- Wired residential 100/20 claim: technology copper (10), cable (40),
  or fiber (50); business_residential_code R or X; advertised download
  at least 100 Mbps and upload at least 20 Mbps; download at most the
  10,000 Mbps plausibility cap. Rows above the cap are excluded and
  counted in the data-quality report, never silently dropped.
- Brands are owner-grouped through etl/owner_groups.csv before counting
  (Cox Communications counts as Spectrum).
- The block universe is the CORI block summary file: every Virginia
  census block appears exactly once, including blocks with no Fabric
  locations, which stay distinct from blocks with locations and no
  wired claim.
- Reach is locations with a claim. It is not subscribers.

Outputs (committed): partitioned block aggregates parquet, locality
rollup CSV, provider table CSV, and the site JSON under public/data/.
Raw parquet is never committed.

Usage:
    python -m etl.transform --raw-glob "data/raw/nbm_raw/**/*.parquet" \
        --block-file data/raw/nbm_block-J26/state_abbr=VA/data_0.parquet
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import duckdb

from etl import SOURCE_LABEL, SPEED_CAP_MBPS, VINTAGE, VINTAGE_LABEL, sql_literal

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_METRICS = ROOT / "data" / "reference" / "planisphere-metrics.csv"
DEFAULT_OWNER_GROUPS = Path(__file__).resolve().parent / "owner_groups.csv"

WIRED = "technology IN (10, 40, 50)"
RESIDENTIAL = "business_residential_code IN ('R', 'X')"
TIER_100_20 = (
    "max_advertised_download_speed >= 100 AND max_advertised_upload_speed >= 20"
)


def _views(
    con: duckdb.DuckDBPyConnection,
    raw_glob: str,
    block_file: str,
    metrics_csv: Path,
    owner_groups_csv: Path,
) -> None:
    con.execute(
        "CREATE OR REPLACE VIEW raw AS SELECT * FROM read_parquet("
        f"{sql_literal(raw_glob)}, hive_partitioning = true)"
    )
    con.execute(
        "CREATE OR REPLACE VIEW block_universe AS SELECT * FROM "
        f"read_parquet({sql_literal(block_file)})"
    )
    con.execute(
        "CREATE OR REPLACE VIEW metrics AS SELECT * FROM "
        f"read_csv({sql_literal(str(metrics_csv))}, header = true)"
    )
    con.execute(
        "CREATE OR REPLACE VIEW owner_map AS SELECT * FROM "
        f"read_csv({sql_literal(str(owner_groups_csv))}, header = true)"
    )
    con.execute(
        """
        CREATE OR REPLACE VIEW claims AS
        SELECT r.*, coalesce(o.grouped_brand, r.brand_name) AS grouped_brand
        FROM raw r LEFT JOIN owner_map o ON o.brand_name = r.brand_name
        """
    )
    con.execute(
        f"""
        CREATE OR REPLACE VIEW wired_claims AS
        SELECT * FROM claims
        WHERE {WIRED} AND {RESIDENTIAL} AND {TIER_100_20}
          AND max_advertised_download_speed <= {SPEED_CAP_MBPS}
        """
    )


def _block_aggregates_sql() -> str:
    return """
    WITH brand_tech AS (
        SELECT geoid_bl, grouped_brand, technology,
               max(max_advertised_download_speed) AS max_down,
               max(max_advertised_upload_speed) AS max_up
        FROM wired_claims GROUP BY 1, 2, 3
    ),
    brand_locations AS (
        SELECT geoid_bl, grouped_brand, count(DISTINCT location_id) AS locations
        FROM wired_claims GROUP BY 1, 2
    ),
    detail AS (
        SELECT geoid_bl,
               string_agg(
                   grouped_brand || '|' ||
                   CASE technology WHEN 10 THEN 'copper' WHEN 40 THEN 'cable'
                        WHEN 50 THEN 'fiber' END || '|' ||
                   max_down || '/' || max_up,
                   ';' ORDER BY grouped_brand, technology
               ) AS brand_detail
        FROM brand_tech GROUP BY 1
    ),
    brands AS (
        SELECT geoid_bl,
               string_agg(grouped_brand, '|' ORDER BY grouped_brand) AS wired_brands
        FROM (SELECT DISTINCT geoid_bl, grouped_brand FROM wired_claims)
        GROUP BY 1
    ),
    top_brand AS (
        SELECT geoid_bl, grouped_brand AS top_brand, locations AS top_brand_locations
        FROM brand_locations
        QUALIFY row_number() OVER (
            PARTITION BY geoid_bl ORDER BY locations DESC, grouped_brand
        ) = 1
    ),
    block_wired AS (
        SELECT geoid_bl,
               count(DISTINCT location_id) AS locations_wired,
               count(DISTINCT grouped_brand) AS brand_count,
               max(CASE WHEN technology = 50 THEN 1 ELSE 0 END) AS has_fiber,
               max(CASE WHEN technology = 40 THEN 1 ELSE 0 END) AS has_cable,
               max(CASE WHEN technology = 10 THEN 1 ELSE 0 END) AS has_copper,
               max(max_advertised_download_speed) AS max_down,
               max(max_advertised_upload_speed) AS max_up
        FROM wired_claims GROUP BY 1
    )
    SELECT
        u.geoid_bl AS geoid,
        u.geoid_co AS locality_fips,
        m.name AS locality_name,
        coalesce(u.cnt_total_locations, 0) AS locations_total,
        coalesce(w.locations_wired, 0) AS locations_wired_100_20,
        CASE WHEN coalesce(u.cnt_total_locations, 0) > 0
             THEN round(coalesce(w.locations_wired, 0)::DOUBLE
                        / u.cnt_total_locations, 4)
        END AS share_wired_100_20,
        coalesce(w.brand_count, 0) AS wired_brand_count,
        b.wired_brands,
        d.brand_detail,
        coalesce(w.has_fiber, 0) AS has_fiber,
        coalesce(w.has_cable, 0) AS has_cable,
        coalesce(w.has_copper, 0) AS has_copper,
        CASE
            WHEN coalesce(u.cnt_total_locations, 0) = 0 THEN 'no_locations'
            WHEN w.geoid_bl IS NULL THEN 'no_wired_claim'
            WHEN w.has_fiber = 1 AND w.has_cable = 1 THEN 'fiber_and_cable'
            WHEN w.has_fiber = 1 THEN 'fiber_only'
            WHEN w.has_cable = 1 THEN 'cable_only'
            ELSE 'copper_only'
        END AS tech_class,
        t.top_brand,
        t.top_brand_locations,
        w.max_down AS max_advertised_down_mbps,
        w.max_up AS max_advertised_up_mbps,
        '{vintage}'::VARCHAR AS vintage
    FROM block_universe u
    LEFT JOIN metrics m ON m.fips = u.geoid_co
    LEFT JOIN block_wired w ON w.geoid_bl = u.geoid_bl
    LEFT JOIN brands b ON b.geoid_bl = u.geoid_bl
    LEFT JOIN detail d ON d.geoid_bl = u.geoid_bl
    LEFT JOIN top_brand t ON t.geoid_bl = u.geoid_bl
    ORDER BY u.geoid_bl
    """.format(vintage=VINTAGE)


def _locality_rollup_sql() -> str:
    return """
    SELECT
        a.locality_fips AS fips,
        m.name,
        m.slug,
        m.type,
        count(*) AS blocks,
        count(*) FILTER (a.locations_total > 0) AS blocks_with_locations,
        count(*) FILTER (a.locations_total = 0) AS blocks_no_locations,
        count(*) FILTER (a.wired_brand_count >= 1) AS blocks_with_wired_claim,
        count(*) FILTER (a.wired_brand_count = 1) AS blocks_single_brand,
        count(*) FILTER (a.wired_brand_count >= 2) AS blocks_multi_brand,
        count(*) FILTER (a.has_fiber = 1) AS blocks_fiber,
        count(*) FILTER (a.has_cable = 1) AS blocks_cable,
        count(*) FILTER (a.tech_class = 'fiber_and_cable')
            AS blocks_fiber_and_cable,
        count(*) FILTER (a.tech_class = 'cable_only') AS blocks_cable_only,
        sum(a.locations_total) AS locations_total,
        sum(a.locations_wired_100_20) AS locations_wired_100_20,
        round(sum(a.locations_wired_100_20)::DOUBLE
              / nullif(sum(a.locations_total), 0), 4)
            AS share_locations_wired_100_20,
        round(count(*) FILTER (a.wired_brand_count = 1)::DOUBLE
              / nullif(count(*) FILTER (a.locations_total > 0), 0), 4)
            AS share_blocks_single_brand,
        round(count(*) FILTER (a.has_fiber = 1)::DOUBLE
              / nullif(count(*) FILTER (a.locations_total > 0), 0), 4)
            AS share_blocks_fiber,
        round(count(*) FILTER (a.tech_class = 'fiber_and_cable')::DOUBLE
              / nullif(count(*) FILTER (a.locations_total > 0), 0), 4)
            AS share_blocks_fiber_and_cable,
        round(count(*) FILTER (a.tech_class = 'cable_only')::DOUBLE
              / nullif(count(*) FILTER (a.locations_total > 0), 0), 4)
            AS share_blocks_cable_only,
        '{vintage}'::VARCHAR AS vintage
    FROM block_aggregates a
    JOIN metrics m ON m.fips = a.locality_fips
    GROUP BY 1, 2, 3, 4
    ORDER BY m.name
    """.format(vintage=VINTAGE)


def _provider_table_sql() -> str:
    return """
    SELECT
        grouped_brand AS brand,
        string_agg(DISTINCT brand_name, '|' ORDER BY brand_name) AS raw_brand_names,
        string_agg(
            DISTINCT CASE technology WHEN 10 THEN 'copper' WHEN 40 THEN 'cable'
                 WHEN 50 THEN 'fiber' END, '|'
            ORDER BY CASE technology WHEN 10 THEN 'copper' WHEN 40 THEN 'cable'
                 WHEN 50 THEN 'fiber' END
        ) AS technologies,
        count(DISTINCT location_id) AS locations_reached,
        count(DISTINCT geoid_bl) AS blocks_reached,
        count(DISTINCT geoid_co) AS localities_reached,
        string_agg(DISTINCT geoid_co, '|' ORDER BY geoid_co) AS locality_fips,
        max(max_advertised_download_speed) AS max_advertised_down_mbps,
        max(max_advertised_upload_speed) AS max_advertised_up_mbps,
        '{vintage}'::VARCHAR AS vintage
    FROM wired_claims
    GROUP BY 1
    ORDER BY locations_reached DESC, brand
    """.format(vintage=VINTAGE)


def quality_stats(con: duckdb.DuckDBPyConnection) -> dict[str, object]:
    one = lambda sql: con.execute(sql).fetchone()  # noqa: E731
    rows_by_tech = con.execute(
        "SELECT technology, count(*) FROM raw GROUP BY 1 ORDER BY 1"
    ).fetchall()
    totals = one(
        "SELECT count(*), count(DISTINCT location_id), count(DISTINCT geoid_bl), "
        "count(DISTINCT brand_name), count(DISTINCT provider_id), "
        "count(DISTINCT geoid_co) FROM raw"
    )
    cap = one(
        f"SELECT count(*) FROM raw WHERE max_advertised_download_speed "
        f"> {SPEED_CAP_MBPS}"
    )[0]
    nulls = one(
        "SELECT count(*) FILTER (geoid_bl IS NULL), "
        "count(*) FILTER (brand_name IS NULL) FROM raw"
    )
    distribution = con.execute(
        "SELECT wired_brand_count, count(*) FROM block_aggregates GROUP BY 1 ORDER BY 1"
    ).fetchall()
    classes = con.execute(
        "SELECT tech_class, count(*) FROM block_aggregates GROUP BY 1 ORDER BY 1"
    ).fetchall()
    reconciliation = con.execute(
        f"""
        WITH derived AS (
            SELECT geoid_co, count(DISTINCT location_id) AS t100
            FROM claims
            WHERE technology IN (10, 40, 50, 70, 71, 72)
              AND {RESIDENTIAL} AND {TIER_100_20}
            GROUP BY 1
        )
        SELECT count(*),
               count(*) FILTER (coalesce(d.t100, 0) = m.t100),
               max(abs(coalesce(d.t100, 0) - m.t100))
        FROM metrics m LEFT JOIN derived d ON d.geoid_co = m.fips
        """
    ).fetchone()
    locations_crosscheck = one(
        """
        WITH per_block AS (
            SELECT geoid_bl, count(DISTINCT location_id) AS n FROM raw GROUP BY 1
        )
        SELECT count(*), sum(abs(p.n - coalesce(u.cnt_total_locations, 0)))
        FROM per_block p JOIN block_universe u USING (geoid_bl)
        """
    )
    return {
        "vintage": VINTAGE,
        "vintage_label": VINTAGE_LABEL,
        "source": SOURCE_LABEL,
        "raw_rows": totals[0],
        "distinct_locations": totals[1],
        "distinct_blocks_with_claims": totals[2],
        "distinct_brands_all_technologies": totals[3],
        "distinct_provider_ids": totals[4],
        "distinct_localities": totals[5],
        "rows_by_technology": {str(t): n for t, n in rows_by_tech},
        "speed_cap_mbps": SPEED_CAP_MBPS,
        "rows_above_speed_cap_excluded": cap,
        "null_block_geoids": nulls[0],
        "null_brand_names": nulls[1],
        "brand_count_distribution": {str(k): v for k, v in distribution},
        "tech_class_distribution": {k: v for k, v in classes},
        "reconciliation_vs_planisphere": {
            "localities": reconciliation[0],
            "exact": reconciliation[1],
            "max_abs_diff": reconciliation[2],
        },
        "locations_crosscheck": {
            "blocks_compared": locations_crosscheck[0],
            "total_abs_diff": locations_crosscheck[1],
        },
    }


def transform(
    raw_glob: str,
    block_file: str,
    out_dir: Path,
    public_data_dir: Path | None = None,
    metrics_csv: Path = DEFAULT_METRICS,
    owner_groups_csv: Path = DEFAULT_OWNER_GROUPS,
) -> dict[str, object]:
    started = time.time()
    con = duckdb.connect()
    _views(con, raw_glob, block_file, metrics_csv, owner_groups_csv)
    print("transform: building block aggregates", flush=True)
    con.execute(
        f"CREATE OR REPLACE TABLE block_aggregates AS {_block_aggregates_sql()}"
    )
    con.execute(f"CREATE OR REPLACE TABLE locality_rollup AS {_locality_rollup_sql()}")
    con.execute(f"CREATE OR REPLACE TABLE provider_table AS {_provider_table_sql()}")
    stats = quality_stats(con)
    block_rows = con.execute("SELECT count(*) FROM block_aggregates").fetchone()[0]
    stats["block_aggregate_rows"] = block_rows
    print(f"transform: {block_rows:,} block rows", flush=True)

    partition_dir = out_dir / "block-aggregates" / f"vintage={VINTAGE}"
    partition_dir.mkdir(parents=True, exist_ok=True)
    parquet_path = partition_dir / "data_0.parquet"
    con.execute(
        f"COPY block_aggregates TO {sql_literal(str(parquet_path))} "
        "(FORMAT parquet, COMPRESSION zstd)"
    )
    block_csv_gz = out_dir / f"block-aggregates-{VINTAGE}.csv.gz"
    con.execute(
        f"COPY block_aggregates TO {sql_literal(str(block_csv_gz))} "
        "(HEADER, DELIMITER ',', COMPRESSION gzip)"
    )
    locality_csv = out_dir / f"locality-rollup-{VINTAGE}.csv"
    provider_csv = out_dir / f"provider-table-{VINTAGE}.csv"
    con.execute(
        f"COPY locality_rollup TO {sql_literal(str(locality_csv))} "
        "(HEADER, DELIMITER ',')"
    )
    con.execute(
        f"COPY provider_table TO {sql_literal(str(provider_csv))} "
        "(HEADER, DELIMITER ',')"
    )
    stats["outputs"] = {
        "block_aggregates_parquet": "data/block-aggregates/vintage="
        f"{VINTAGE}/data_0.parquet",
        "block_aggregates_parquet_bytes": parquet_path.stat().st_size,
        "block_aggregates_csv_gz": f"data/block-aggregates-{VINTAGE}.csv.gz",
        "block_aggregates_csv_gz_bytes": block_csv_gz.stat().st_size,
        "locality_rollup_csv": f"data/locality-rollup-{VINTAGE}.csv",
        "provider_table_csv": f"data/provider-table-{VINTAGE}.csv",
    }
    if public_data_dir is not None:
        public_data_dir.mkdir(parents=True, exist_ok=True)
        (public_data_dir / "localities.json").write_text(
            json.dumps(
                {
                    "vintage": VINTAGE,
                    "localities": _records(
                        con, "SELECT * FROM locality_rollup ORDER BY name"
                    ),
                },
                indent=1,
            )
            + "\n"
        )
        (public_data_dir / "providers.json").write_text(
            json.dumps(
                {
                    "vintage": VINTAGE,
                    "providers": _records(con, "SELECT * FROM provider_table"),
                },
                indent=1,
            )
            + "\n"
        )
        (public_data_dir / "summary.json").write_text(
            json.dumps(stats, indent=1) + "\n"
        )
    stats["transform_seconds"] = round(time.time() - started, 1)
    print(f"transform done in {stats['transform_seconds']}s", flush=True)
    return stats


def _records(con: duckdb.DuckDBPyConnection, sql: str) -> list[dict[str, object]]:
    cursor = con.execute(sql)
    columns = [desc[0] for desc in cursor.description]
    return [dict(zip(columns, row)) for row in cursor.fetchall()]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--raw-glob",
        default="data/raw/nbm_raw/release=2026-06-01/state_usps=VA/**/*.parquet",
    )
    parser.add_argument(
        "--block-file",
        default="data/raw/nbm_block-J26/state_abbr=VA/data_0.parquet",
    )
    parser.add_argument("--out-dir", type=Path, default=ROOT / "data")
    parser.add_argument(
        "--public-data-dir", type=Path, default=ROOT / "public" / "data"
    )
    args = parser.parse_args(argv)
    stats = transform(
        args.raw_glob, args.block_file, args.out_dir, args.public_data_dir
    )
    print(json.dumps(stats, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
