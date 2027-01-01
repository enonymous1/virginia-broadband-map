"""Virginia block-level broadband ETL.

Stages: fetch, land, transform, validate, tile. Block aggregates only.
Advertised provider claims and reach, never subscribers or address-level
availability. See docs/methodology.md for definitions.
"""

VERSION = "0.1.0"
VINTAGE = "2026-06-30"
VINTAGE_LABEL = "June 30, 2026"
SOURCE_LABEL = "FCC Broadband Data Collection via the CORI mirror"
SPEED_CAP_MBPS = 10_000
WIRED_TECHNOLOGIES = (10, 40, 50)  # copper, cable, fiber (FCC codes)
TERRESTRIAL_TECHNOLOGIES = (10, 40, 50, 70, 71, 72)
TECHNOLOGY_NAMES = {10: "copper", 40: "cable", 50: "fiber"}
EXPECTED_BLOCKS = 163_491
EXPECTED_LOCALITIES = 133


def sql_literal(value: str) -> str:
    """Quote a string as a SQL literal (DuckDB cannot prepare COPY/VIEW)."""
    return "'" + value.replace("'", "''") + "'"
