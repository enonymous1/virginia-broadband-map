"""Land stage: checksum the fetched partitions and count rows per file.

Landing is immutable: this stage never rewrites a parquet file. It
verifies sha256 against the fetch manifest when one exists, counts rows
per technology partition with DuckDB, and writes ``landed-manifest.json``
beside the data. A checksum mismatch fails loud.

Usage:
    python -m etl.land --raw data/raw
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

import duckdb

from etl import sql_literal


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while chunk := handle.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def land(raw_dir: Path) -> dict[str, object]:
    parquet_files = sorted(raw_dir.rglob("*.parquet"))
    if not parquet_files:
        raise RuntimeError(f"no parquet files under {raw_dir}: run etl.fetch first")
    manifest_path = raw_dir / "manifest.json"
    expected: dict[str, str] = {}
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text())
        expected = {entry["key"]: entry["sha256"] for entry in manifest["files"]}
    con = duckdb.connect()
    entries = []
    for path in parquet_files:
        rel = str(path.relative_to(raw_dir))
        digest = sha256_of(path)
        if rel in expected and expected[rel] != digest:
            raise RuntimeError(f"checksum mismatch for {rel}: landed data changed")
        rows = con.execute(
            f"SELECT count(*) FROM read_parquet({sql_literal(str(path))})"
        ).fetchone()[0]
        entries.append(
            {"key": rel, "bytes": path.stat().st_size, "sha256": digest, "rows": rows}
        )
        print(f"landed {rel}: {rows:,} rows", flush=True)
    landed = {
        "files": entries,
        "total_rows": sum(entry["rows"] for entry in entries),
        "total_bytes": sum(entry["bytes"] for entry in entries),
    }
    (raw_dir / "landed-manifest.json").write_text(json.dumps(landed, indent=2) + "\n")
    return landed


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--raw", type=Path, default=Path("data/raw"))
    args = parser.parse_args(argv)
    landed = land(args.raw)
    print(f"land done: {landed['total_rows']:,} rows", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
