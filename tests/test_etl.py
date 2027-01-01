"""ETL tests: transform and gates on a small synthetic fixture, plus
the committed-aggregate gates CI runs without the raw data.

Fixture geography is fictionalized counts in two real locality FIPS so
the owner-grouping, speed-cap, no-locations, and reconciliation paths
all fire: Cox plus Spectrum collapse to one brand, a 500,000 Mbps
business row hits the cap, an empty block stays no_locations, and a
fixed-wireless-only block reconciles terrestrial but not wired.
"""

from __future__ import annotations

import csv
from pathlib import Path

import duckdb
import pytest

from etl import sql_literal
from etl.fetch import fcc_token_configured, presigned_get_url
from etl.transform import transform
from etl.validate import validate_committed, validate_stats

ROOT = Path(__file__).resolve().parent.parent

RAW_COLUMNS = [
    "frn",
    "provider_id",
    "brand_name",
    "location_id",
    "max_advertised_download_speed",
    "max_advertised_upload_speed",
    "low_latency",
    "business_residential_code",
    "geoid_bl",
    "geoid_co",
    "file_time_stamp",
    "release",
    "state_usps",
    "technology",
]


def _row(brand, location, down, up, code, block, county, tech):
    return {
        "frn": "0000000001",
        "provider_id": "1",
        "brand_name": brand,
        "location_id": location,
        "max_advertised_download_speed": down,
        "max_advertised_upload_speed": up,
        "low_latency": "true",
        "business_residential_code": code,
        "geoid_bl": block,
        "geoid_co": county,
        "file_time_stamp": "2026-11-24",
        "release": "2026-06-01",
        "state_usps": "VA",
        "technology": tech,
    }


def fixture_rows():
    rows = []
    block_a, block_b = "511770101001000", "511770101001001"
    for i in range(1, 9):
        rows.append(_row("Xfinity", f"L{i}", 1000, 35, "R", block_a, "51177", 40))
    for i in range(1, 6):
        rows.append(_row("Verizon", f"L{i}", 940, 880, "R", block_a, "51177", 50))
    for i in (9, 10):
        rows.append(_row("Starlink", f"L{i}", 100, 20, "R", block_a, "51177", 61))
    rows.append(_row("Cox Communications", "L11", 500, 20, "R", block_b, "51177", 40))
    rows.append(_row("Cox Communications", "L12", 500, 20, "R", block_b, "51177", 40))
    rows.append(_row("Spectrum", "L12", 1000, 1000, "R", block_b, "51177", 50))
    rows.append(_row("Spectrum", "L13", 1000, 1000, "R", block_b, "51177", 50))
    rows.append(_row("Starlink", "L14", 100, 20, "R", block_b, "51177", 61))
    block_c = "510130101001000"
    for i in range(21, 26):
        rows.append(_row("T-Mobile", f"L{i}", 100, 20, "R", block_c, "51013", 71))
    block_d = "510130101001001"
    rows.append(_row("Cogent", "L31", 500000, 500000, "B", block_d, "51013", 50))
    for i in (31, 32):
        rows.append(_row("Starlink", f"L{i}", 100, 20, "R", block_d, "51013", 61))
    return rows


def write_fixture(tmp_path: Path):
    raw_csv = tmp_path / "raw.csv"
    with raw_csv.open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=RAW_COLUMNS)
        writer.writeheader()
        writer.writerows(fixture_rows())
    block_csv = tmp_path / "blocks.csv"
    blocks = [
        ("511770101001000", "51", "51177", 10),
        ("511770101001001", "51", "51177", 4),
        ("511770101001002", "51", "51177", None),
        ("510130101001000", "51", "51013", 5),
        ("510130101001001", "51", "51013", 2),
    ]
    with block_csv.open("w", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["geoid_bl", "geoid_st", "geoid_co", "cnt_total_locations"])
        writer.writerows(blocks)
    metrics_csv = tmp_path / "metrics.csv"
    metrics_csv.write_text(
        "fips,slug,name,type,t100\n"
        "51177,spotsylvania-county,Spotsylvania County,county,11\n"
        "51013,arlington-county,Arlington County,county,5\n"
    )
    con = duckdb.connect()
    raw_dir = tmp_path / "raw"
    for tech in (40, 50, 61, 71):
        partition = (
            raw_dir / "release=2026-06-01" / "state_usps=VA" / f"technology={tech}"
        )
        partition.mkdir(parents=True)
        con.execute(
            f"COPY (SELECT * EXCLUDE (technology, release, state_usps, geoid_bl, geoid_co), "
            f"geoid_bl::VARCHAR AS geoid_bl, geoid_co::VARCHAR AS geoid_co "
            f"FROM read_csv({sql_literal(str(raw_csv))}, header = true) "
            f"WHERE technology = {tech}) TO "
            f"{sql_literal(str(partition / 'data_0.parquet'))} (FORMAT parquet)"
        )
    block_parquet = tmp_path / "block.parquet"
    con.execute(
        f"COPY (SELECT geoid_bl::VARCHAR AS geoid_bl, geoid_st::VARCHAR AS geoid_st, "
        f"geoid_co::VARCHAR AS geoid_co, cnt_total_locations "
        f"FROM read_csv({sql_literal(str(block_csv))}, "
        f"header = true)) TO {sql_literal(str(block_parquet))} (FORMAT parquet)"
    )
    return (
        str(raw_dir / "**" / "*.parquet"),
        str(block_parquet),
        metrics_csv,
    )


def test_transform_fixture(tmp_path):
    raw_glob, block_file, metrics_csv = write_fixture(tmp_path)
    out_dir = tmp_path / "out"
    stats = transform(
        raw_glob,
        block_file,
        out_dir,
        public_data_dir=tmp_path / "public",
        metrics_csv=metrics_csv,
    )
    assert stats["block_aggregate_rows"] == 5
    assert stats["rows_above_speed_cap_excluded"] == 1
    assert stats["brand_count_distribution"] == {"0": 3, "1": 1, "2": 1}
    assert stats["tech_class_distribution"]["no_locations"] == 1
    assert stats["tech_class_distribution"]["no_wired_claim"] == 2
    assert stats["tech_class_distribution"]["fiber_and_cable"] == 2
    validate_stats(
        stats, expected_blocks=5, expected_localities=2, expected_cap_excluded=1
    )
    con = duckdb.connect()
    parquet = out_dir / "block-aggregates" / "vintage=2026-06-30" / "data_0.parquet"
    rows = {
        row[0]: row
        for row in con.execute(
            f"SELECT geoid, wired_brand_count, wired_brands, brand_detail, "
            f"share_wired_100_20, tech_class FROM read_parquet("
            f"{sql_literal(str(parquet))})"
        ).fetchall()
    }
    # Cox plus Spectrum owner-group to one brand with both technologies.
    grouped = rows["511770101001001"]
    assert grouped[1] == 1
    assert grouped[2] == "Spectrum"
    assert "Spectrum|cable|500/20" in grouped[3]
    assert "Spectrum|fiber|1000/1000" in grouped[3]
    assert grouped[4] == 0.75
    # Empty block: null share, distinct class, never a zero share.
    empty = rows["511770101001002"]
    assert empty[4] is None
    assert empty[5] == "no_locations"
    # Fixed-wireless-only block: no wired claim.
    assert rows["510130101001000"][5] == "no_wired_claim"
    providers = (out_dir / "provider-table-2026-06-30.csv").read_text()
    assert "Spectrum,Cox Communications|Spectrum" in providers
    assert "Cogent" not in providers


def test_committed_aggregate_gates():
    summary = validate_committed(ROOT / "data")
    assert summary["block_rows"] == 163_491
    assert summary["localities"] == 133
    assert summary["providers"] == 55


def test_fcc_token_design():
    assert not fcc_token_configured({})
    assert not fcc_token_configured({"FCC_BDC_USERNAME": "user"})
    assert fcc_token_configured(
        {"FCC_BDC_USERNAME": "user", "FCC_BDC_HASH_VALUE": "hash"}
    )


def test_presigned_url_shape():
    url = presigned_get_url(
        "nbm_block-J26/state_abbr=VA/data_0.parquet",
        access_key="AKIDEXAMPLE",
        secret_key="secret",
        session_token="token",
    )
    assert url.startswith("https://s3.us-east-1.amazonaws.com/cori.data.fcc/")
    assert "X-Amz-Signature=" in url
    assert "secret" not in url


def test_sql_literal_escapes_quotes():
    assert sql_literal("a'b") == "'a''b'"


@pytest.mark.parametrize(
    "relative",
    [
        "data/block-aggregates/vintage=2026-06-30/data_0.parquet",
        "data/block-aggregates-2026-06-30.csv.gz",
        "data/locality-rollup-2026-06-30.csv",
        "data/provider-table-2026-06-30.csv",
        "data/data-quality-2026-06-30.json",
        "public/data/localities.json",
        "public/data/providers.json",
        "public/data/summary.json",
    ],
)
def test_committed_outputs_exist(relative):
    assert (ROOT / relative).exists(), relative
