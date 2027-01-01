"""Tile stage: TIGER block geometry plus aggregates to PMTiles.

Geometry: Census TIGER/Line 2020 Virginia tabulation blocks
(tl_2020_51_tabblock20.zip, public domain), simplified at 0.0001
degrees with topology preserved, coordinates rounded to 5 decimals.
The join to block aggregates is on the 15-digit GEOID and must match
163,491 of 163,491 in both directions or the stage fails loud.

Layers in the archive (zooms 5 to 13 overall):
- blocks: census blocks, zooms 9 to 13. Below zoom 9 a block is
  sub-pixel statewide, so locality shading carries the state view and
  the legend says so. Property whitelist below; nothing else ships.
- localities: dissolved locality outlines with rollup properties,
  zooms 5 to 12.
- locality_labels: label anchor points, zooms 5 to 12. The site
  renders labels as HTML markers for theme-aware text with zero
  external calls (no glyph server); the layer ships for reuse.

Tiles are built by tippecanoe (BSD-2-Clause) in CI from the committed
aggregates plus downloaded TIGER geometry and published as a Pages
artifact, never committed. See docs/adr-tile-publishing.md.

Usage:
    python -m etl.tile --tiger data/raw/tl_2020_51_tabblock20.zip
"""

from __future__ import annotations

import argparse
import gzip
import json
import shutil
import subprocess
import sys
import time
from pathlib import Path

import duckdb
import pyogrio
import shapely
from shapely.geometry import mapping

from etl import EXPECTED_BLOCKS, VINTAGE, sql_literal
from etl.transform import ROOT

SIMPLIFY_TOLERANCE = 0.0001
COORD_DECIMALS = 5
BLOCK_MINZOOM = 9
MAXZOOM = 13
MINZOOM = 5  # locality layer; Virginia must fit a 390px phone
TILE_BUDGET_BYTES = 75 * 1024 * 1024

BLOCK_PROPERTIES = (
    "geoid",
    "locality_fips",
    "locality_name",
    "locations_total",
    "locations_wired_100_20",
    "share_wired_100_20",
    "wired_brand_count",
    "wired_brands",
    "brand_detail",
    "has_fiber",
    "has_cable",
    "has_copper",
    "tech_class",
    "top_brand",
    "max_advertised_down_mbps",
    "max_advertised_up_mbps",
)


def _round_coords(node):
    if isinstance(node, (list, tuple)):
        if node and isinstance(node[0], (int, float)):
            return [
                round(float(node[0]), COORD_DECIMALS),
                round(float(node[1]), COORD_DECIMALS),
            ]
        return [_round_coords(child) for child in node]
    return node


def _feature(geometry, properties):
    # No per-feature "tippecanoe" member: its minzoom key makes
    # tippecanoe 2.49 density-drop polygons until one feature per tile
    # remains (measured on a two-square fixture). Layer zoom ranges
    # come from separate tippecanoe runs merged with tile-join.
    geom = mapping(geometry)
    geom = {"type": geom["type"], "coordinates": _round_coords(geom["coordinates"])}
    return {
        "type": "Feature",
        "geometry": geom,
        "properties": {k: v for k, v in properties.items() if v is not None},
    }


def load_aggregates(data_dir: Path) -> dict[str, dict[str, object]]:
    parquet = data_dir / "block-aggregates" / f"vintage={VINTAGE}" / "data_0.parquet"
    con = duckdb.connect()
    cursor = con.execute(
        f"SELECT {', '.join(BLOCK_PROPERTIES)} FROM "
        f"read_parquet({sql_literal(str(parquet))})"
    )
    columns = [desc[0] for desc in cursor.description]
    return {row[0]: dict(zip(columns, row)) for row in cursor.fetchall()}


def load_localities(public_data_dir: Path) -> list[dict[str, object]]:
    payload = json.loads((public_data_dir / "localities.json").read_text())
    return payload["localities"]


def build_geojsonseq(
    tiger_zip: Path,
    data_dir: Path,
    public_data_dir: Path,
    work_dir: Path,
    expected_blocks: int = EXPECTED_BLOCKS,
) -> dict[str, object]:
    started = time.time()
    aggregates = load_aggregates(data_dir)
    localities = {row["fips"]: row for row in load_localities(public_data_dir)}
    print(f"tile: reading TIGER geometry from {tiger_zip}", flush=True)
    frame = pyogrio.read_dataframe(
        tiger_zip, columns=["GEOID20", "COUNTYFP20", "HOUSING20", "POP20"]
    )
    geometry_geoids = set(frame["GEOID20"])
    print(f"tile: {len(frame):,} geometry rows", flush=True)
    missing_aggregates = geometry_geoids - set(aggregates)
    missing_geometry = set(aggregates) - geometry_geoids
    if missing_aggregates or missing_geometry:
        raise RuntimeError(
            f"geometry join failed: {len(missing_aggregates)} geometry rows "
            f"without aggregates, {len(missing_geometry)} aggregates without "
            "geometry"
        )
    if len(frame) != expected_blocks:
        raise RuntimeError(
            f"geometry rows {len(frame):,} != expected {expected_blocks:,}"
        )
    print(
        f"OK   geometry join {len(frame):,}/{expected_blocks:,} both directions",
        flush=True,
    )
    simplified = shapely.simplify(
        frame.geometry.values, SIMPLIFY_TOLERANCE, preserve_topology=True
    )
    work_dir.mkdir(parents=True, exist_ok=True)
    blocks_path = work_dir / "blocks.geojsonl"
    by_locality: dict[str, list] = {}
    index_geoids: list[str] = []
    index_lon: list[float] = []
    index_lat: list[float] = []
    housing = 0
    population = 0
    with blocks_path.open("w") as out:
        for geoid, county_fp, house, pop, geometry in zip(
            frame["GEOID20"],
            frame["COUNTYFP20"],
            frame["HOUSING20"],
            frame["POP20"],
            simplified,
        ):
            housing += int(house or 0)
            population += int(pop or 0)
            by_locality.setdefault(f"51{county_fp}", []).append(geometry)
            point = geometry.representative_point()
            index_geoids.append(geoid)
            index_lon.append(round(point.x, 5))
            index_lat.append(round(point.y, 5))
            feature = _feature(geometry, aggregates[geoid])
            out.write(json.dumps(feature, separators=(",", ":")) + "\n")
    print(
        f"tile: wrote {blocks_path} ({blocks_path.stat().st_size:,} bytes)", flush=True
    )

    localities_path = work_dir / "localities.geojsonl"
    labels_path = work_dir / "locality_labels.geojsonl"
    enriched = []
    with localities_path.open("w") as loc_out, labels_path.open("w") as lab_out:
        for fips in sorted(by_locality):
            dissolved = shapely.simplify(
                shapely.unary_union(by_locality[fips]),
                0.0005,
                preserve_topology=True,
            )
            row = dict(localities[fips])
            bounds = dissolved.bounds
            center = dissolved.representative_point()
            row["bbox"] = [round(value, 5) for value in bounds]
            row["center"] = [round(center.x, 5), round(center.y, 5)]
            row["area_sq_deg"] = round(dissolved.area, 6)
            enriched.append(row)
            props = {
                key: row[key]
                for key in (
                    "fips",
                    "name",
                    "slug",
                    "type",
                    "blocks",
                    "blocks_with_locations",
                    "blocks_single_brand",
                    "blocks_fiber",
                    "blocks_cable_only",
                    "blocks_fiber_and_cable",
                    "locations_total",
                    "locations_wired_100_20",
                    "share_locations_wired_100_20",
                    "share_blocks_single_brand",
                    "share_blocks_fiber",
                    "share_blocks_fiber_and_cable",
                    "share_blocks_cable_only",
                )
            }
            loc_out.write(
                json.dumps(
                    _feature(dissolved, props),
                    separators=(",", ":"),
                )
                + "\n"
            )
            label = {
                "type": "Feature",
                "geometry": {
                    "type": "Point",
                    "coordinates": row["center"],
                },
                "properties": {"fips": fips, "name": row["name"]},
            }
            lab_out.write(json.dumps(label, separators=(",", ":")) + "\n")
    index_path = public_data_dir.parent / "tiles" / "block-index.json.gz"
    index_path.parent.mkdir(parents=True, exist_ok=True)
    index_payload = json.dumps(
        {
            "vintage": VINTAGE,
            "geoids": index_geoids,
            "lon": index_lon,
            "lat": index_lat,
        },
        separators=(",", ":"),
    ).encode()
    index_path.write_bytes(gzip.compress(index_payload, compresslevel=9))
    print(
        f"tile: block index {index_path} {index_path.stat().st_size:,} bytes",
        flush=True,
    )
    enriched.sort(key=lambda row: row["name"])
    (public_data_dir / "localities.json").write_text(
        json.dumps({"vintage": VINTAGE, "localities": enriched}, indent=1) + "\n"
    )
    stats = {
        "geometry_rows": len(frame),
        "geometry_join": f"{len(frame)}/{expected_blocks}",
        "localities": len(enriched),
        "tiger_housing_units_2020": housing,
        "tiger_population_2020": population,
        "simplify_tolerance_degrees": SIMPLIFY_TOLERANCE,
        "geojsonseq_seconds": round(time.time() - started, 1),
    }
    print(f"tile: dissolved {len(enriched)} localities", flush=True)
    return stats


def _tippecanoe_run(binary, out_path, minzoom, layers, maxzoom=MAXZOOM):
    command = [
        binary,
        "-o",
        str(out_path),
        "-Z",
        str(minzoom),
        "-z",
        str(maxzoom),
        "--force",
        # No zoom-based dropping: choropleth polygons must not vanish
        # at low zooms. Densest dropping only enforces tile size.
        "--drop-rate=1",
        "--drop-densest-as-needed",
        # Dense urban zoom 9 tiles exceed the 500 KB default; the cap
        # is raised so densest-dropping never removes a block polygon.
        "--maximum-tile-bytes=1000000",
        "--no-tile-stats",
        "--attribution",
        "FCC BDC via CORI mirror; Census TIGER/Line 2020 (public domain)",
        "--name",
        "Virginia census-block broadband",
        "--description",
        f"Block aggregates, advertised wired 100/20 reach, vintage {VINTAGE}",
    ]
    for layer, path in layers:
        command += ["-L", f"{layer}:{path}"]
    print("tile: running " + " ".join(command), flush=True)
    subprocess.run(command, check=True)


def _archive_metadata(path: Path) -> dict[str, object]:
    import gzip
    import struct

    data = path.read_bytes()
    if data[:7] != b"PMTiles":
        raise RuntimeError(f"{path} is not a PMTiles archive")
    metadata_offset, metadata_length = struct.unpack_from("<QQ", data, 24)
    raw = data[metadata_offset : metadata_offset + metadata_length]
    return json.loads(gzip.decompress(raw))


def run_tippecanoe(work_dir: Path, out_path: Path) -> dict[str, object]:
    binary = shutil.which("tippecanoe")
    join_binary = shutil.which("tile-join")
    if not binary or not join_binary:
        raise RuntimeError(
            "tippecanoe and tile-join not found: install them (Ubuntu: "
            "apt-get install tippecanoe) or see docs/adr-tile-publishing.md"
        )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    blocks_archive = work_dir / "blocks.pmtiles"
    localities_archive = work_dir / "localities.pmtiles"
    started = time.time()
    _tippecanoe_run(
        binary,
        blocks_archive,
        BLOCK_MINZOOM,
        [("blocks", work_dir / "blocks.geojsonl")],
    )
    _tippecanoe_run(
        binary,
        localities_archive,
        MINZOOM,
        [
            ("localities", work_dir / "localities.geojsonl"),
            ("locality_labels", work_dir / "locality_labels.geojsonl"),
        ],
        # Locality outlines overzoom cleanly past 12; tiling them to
        # 13 cost 17 MB for no visible gain.
        maxzoom=12,
    )
    print(f"tile: merging with tile-join into {out_path}", flush=True)
    subprocess.run(
        [
            join_binary,
            "-f",
            "-o",
            str(out_path),
            str(blocks_archive),
            str(localities_archive),
        ],
        check=True,
    )
    size = out_path.stat().st_size
    print(
        f"tile: {out_path} {size:,} bytes in {time.time() - started:.1f}s",
        flush=True,
    )
    if size > TILE_BUDGET_BYTES:
        raise RuntimeError(
            f"tile archive {size:,} bytes exceeds budget {TILE_BUDGET_BYTES:,} bytes"
        )
    metadata = _archive_metadata(out_path)
    strategies = metadata.get("strategies") or []
    dropped_by_rate = sum(
        int(strategy.get("dropped_by_rate", 0)) for strategy in strategies
    )
    print(f"tile: dropped_by_rate total {dropped_by_rate}", flush=True)
    if dropped_by_rate:
        raise RuntimeError(
            f"tippecanoe density-dropped {dropped_by_rate} features; "
            "choropleth tiles must keep every polygon"
        )
    return {
        "pmtiles_bytes": size,
        "pmtiles_budget_bytes": TILE_BUDGET_BYTES,
        "dropped_by_rate": dropped_by_rate,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--tiger",
        type=Path,
        default=ROOT / "data" / "raw" / "tl_2020_51_tabblock20.zip",
    )
    parser.add_argument("--data-dir", type=Path, default=ROOT / "data")
    parser.add_argument(
        "--public-data-dir", type=Path, default=ROOT / "public" / "data"
    )
    parser.add_argument("--work-dir", type=Path, default=ROOT / "etl" / ".work")
    parser.add_argument(
        "--out", type=Path, default=ROOT / "public" / "tiles" / "virginia.pmtiles"
    )
    parser.add_argument("--geojson-only", action="store_true")
    args = parser.parse_args(argv)
    stats = build_geojsonseq(
        args.tiger, args.data_dir, args.public_data_dir, args.work_dir
    )
    if not args.geojson_only:
        stats.update(run_tippecanoe(args.work_dir, args.out))
    elif args.out.exists():
        stats["pmtiles_bytes"] = args.out.stat().st_size
        stats["pmtiles_budget_bytes"] = TILE_BUDGET_BYTES
    report_path = args.data_dir / f"data-quality-{VINTAGE}.json"
    if report_path.exists():
        report = json.loads(report_path.read_text())
        report["tiles"] = stats
        report_path.write_text(json.dumps(report, indent=1) + "\n")
    print(json.dumps(stats, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
