# Virginia Broadband Map

Census-block broadband reach for Virginia, built as a data pipeline
first and a map second. A Python and DuckDB ETL turns 20,291,077 FCC
Broadband Data Collection claims into 163,491 block aggregates with
fail-loud validation gates, tippecanoe builds PMTiles in CI, and a
vanilla TypeScript plus MapLibre GL JS front end renders them with
zero external runtime calls.

**Live demo:** https://enonymous1.github.io/virginia-broadband-map/
(after the first push and Pages enablement; see the delivery note)

**Vintage:** FCC BDC as of June 30, 2026, via the CORI mirror, labeled
as such everywhere. Block geometry: Census TIGER/Line 2020, public
domain.

## Limitations, up front

- Block aggregates only. Fabric location points are licensed and not
  public, so a block claim means at least one location, or the stated
  share of locations, has the claim. It never promises service at an
  address.
- Reach is not subscribers. There is no market share, take rate,
  price, data cap, installability, or pole data in this repo.
- Tiers are provider-advertised maximums, not measured speed, and
  provider filings can overstate reach.
- June 30, 2026 is a dated snapshot. BDC vintages are semiannual and
  published months later; the vintage is stamped in the UI, here, and
  in dataset filenames.
- 37,960 of the 49,045 blocks with no wired 100/20 claim have no
  Fabric locations at all. The map renders those pale gray, distinct
  from the 11,085 blocks where locations exist and no wired claim
  does. Any headline that merges the two is wrong by 3x.

## Headline numbers, measured on the shipped data

| Measure | Value |
|---|---|
| Raw claim rows ingested | 20,291,077 across 8 technology partitions |
| Fabric locations | 2,923,222 in 125,531 blocks, 133 localities |
| Block aggregate rows | 163,491 (every Virginia block, exactly once) |
| Blocks with no wired 100/20 claim | 49,045 (30.0%); 11,085 with locations (8.8% of blocks with locations) |
| Blocks by wired brand count | 1 brand 47,542; 2 brands 60,663; 3 or more 6,241 |
| Fiber / cable block presence | 88,059 / 90,651 blocks; both in 64,265 |
| Wired brands after owner grouping | 55 (Cox Communications counts as Spectrum) |
| Rows excluded by the 10,000 Mbps cap | 44, all business fiber, counted not dropped silently |
| Locality reconciliation vs planisphere | 133/133 exact, maximum difference 0 |
| Geometry join | 163,491/163,491 in both directions |
| Transform runtime | 16.1 s over the full 20.3M rows (pipeline 16.5 s) |
| Tile archive | 70,411,099 bytes PMTiles, zooms 5 to 13, budget 75 MB |
| Front-end bundle | 435,582 bytes JS plus CSS gzip including the MapLibre worker, budget 480 KB |
| Committed block aggregates | 1,122,396 bytes parquet; 1,239,062 bytes CSV.gz |

## Architecture

```mermaid
flowchart LR
  FCC["FCC BDC claims<br/>CORI mirror v1, FCC API token later"] --> Fetch["etl.fetch<br/>signed downloads, checksums"]
  Fetch --> Land["etl.land<br/>immutable partitions, row counts"]
  Land --> Transform["etl.transform<br/>DuckDB SQL, owner grouping, speed cap"]
  Transform --> Validate["etl.validate<br/>reconciliation and consistency gates"]
  Validate --> Data["Committed datasets<br/>parquet, CSV, quality report"]
  Data --> Tile["etl.tile in CI<br/>TIGER join gate, tippecanoe"]
  TIGER["Census TIGER 2020 blocks<br/>311 MB zip, cached in CI"] --> Tile
  Tile --> PMTiles["PMTiles zooms 5-13<br/>Pages artifact, never committed"]
  PMTiles --> Map["MapLibre GL JS<br/>same-origin tiles only"]
  Data --> Map
```

Stages are scripted end to end; there is no manual data handling.
`etl.fetch` vends read-only CORI credentials and signs S3 requests
with the standard library, and carries the FCC API token design
(username plus hash token from environment variables or Actions
secrets, never the repo). `etl.land` verifies checksums and counts
rows per partition. `etl.transform` derives block aggregates, the
locality rollup, and the provider table in DuckDB SQL.
`etl.validate` fails loud on every gate in `docs/methodology.md`.
`etl.tile` joins aggregates to TIGER geometry on GEOID, dissolves
locality outlines, and runs tippecanoe. Tiles are CI-built and
published as a Pages artifact; see `docs/adr-tile-publishing.md`.

## The map

Four metrics: wired brand count at 100/20 (0, 1, 2, 3+), fiber
presence, cable only versus fiber plus cable, and share of block
locations with a wired 100/20 claim. Locality shading carries the
state view below zoom 9, where a block is sub-pixel, and the legend
states the level; census blocks render from zoom 9 with locality
outlines and labels above them. Search covers 133 localities, 55
provider footprints, and 15-digit block GEOIDs, with deep links for
metric, locality, provider, and block. A compare section puts two
localities' block distributions side by side. Datasets and
methodology sections ship on the same page. One palette: deep blue to
teal sequential, warm red reserved for no claim, pale gray for no
locations. Light, Dark, and Auto themes; Auto is the default.

Companion work: the blog post
[Why one wired provider is the norm](https://justinlyons.dev/blog/why-one-wired-provider-is-the-norm/)
and the locality layers in
[planisphere](https://enonymous1.github.io/planisphere/), whose
broadband metrics this pipeline reconciles against on every refresh.

## Screenshots

Captured from the built site with real tiles by
`scripts/capture-screenshots.mjs`; device descriptors and emulation
notes are in `screenshots/manifest.json`. These are emulated devices
in headless Chromium, not real hardware.

| Desktop light | Desktop dark |
|---|---|
| [![Desktop light](screenshots/desktop-light.png)](screenshots/desktop-light.png) | [![Desktop dark](screenshots/desktop-dark.png)](screenshots/desktop-dark.png) |

| Mobile light | Mobile dark |
|---|---|
| [![Mobile light](screenshots/mobile-light.png)](screenshots/mobile-light.png) | [![Mobile dark](screenshots/mobile-dark.png)](screenshots/mobile-dark.png) |

| Provider footprint | Block card |
|---|---|
| [![Provider footprint](screenshots/provider-footprint.png)](screenshots/provider-footprint.png) | [![Block card](screenshots/block-card.png)](screenshots/block-card.png) |

## Run it

Prerequisites: Node 22, Python 3.12, and tippecanoe 2.x for tiles
(Ubuntu: `sudo apt-get install tippecanoe`).

```text
npm ci
pip install -r requirements-etl.txt
npm run prepare:site
npm run dev
```

The map needs tiles. Either build them from the committed aggregates
(downloads the 311 MB TIGER zip once into `data/raw/`, then joins and
tiles; measured about 4 minutes on the build VM):

```text
python -m etl.fetch --tiger-only --dest data/raw
python -m etl.tile --tiger data/raw/tl_2020_51_tabblock20.zip
npm run prepare:site
npm run build
npm run preview
```

## Rebuild the data

```text
python -m etl.fetch --dest data/raw
python -m etl.pipeline --raw-dir data/raw
python -m etl.tile --tiger data/raw/tl_2020_51_tabblock20.zip
```

Fetch lands the CORI parquet partitions (about 193 MB with satellite)
plus the TIGER zip under `data/raw/`, which is gitignored. The
pipeline runs land, transform, and every validation gate, then writes
the committed datasets and `data/data-quality-2026-06-30.json`. Raw
parquet and the TIGER zip are never committed. A new vintage means:
fetch, review `etl/owner_groups.csv`, run the pipeline, update the
vintage stamps, and let the Pages workflow rebuild tiles. The
scheduled refresh workflow checks the CORI tag monthly and opens an
issue when it changes; it never requires the FCC token.

## Gates

```text
ruff check etl tests scripts
ruff format --check etl tests scripts
python -m pytest tests -q
python -m etl.validate --committed
npm run typecheck
npm test
npm run prepare:site
npm run build
npm run check:bundle
npm run screenshots
```

Pytest covers the ETL on a synthetic fixture (owner grouping, speed
cap, no-locations blocks, reconciliation) plus the committed
aggregate gates CI runs without raw data. Vitest covers UI logic and
standing-rule guards: no em dashes, external links in new tabs, Auto
theme default, hero numbers matching the committed summary, and the
screenshot set. The screenshot script asserts layout measurements,
same-origin network traffic, and zero axe violations. Bundle and tile
budgets fail the build when exceeded; raising one is a reviewed
change, not a fix.

## Datasets

Downloads ship same-origin from the site's Datasets section and live
in `data/`: block aggregates as hive-partitioned parquet
(`data/block-aggregates/vintage=2026-06-30/data_0.parquet`) and
CSV.gz, the locality rollup, the provider table, and the
data-quality report. `data/dictionary.md` is the schema contract,
including the tile property whitelist. Attribution: FCC BDC via the
CORI mirror; Census TIGER/Line 2020 is public domain. See `NOTICE.md`.

## Docs

- `docs/methodology.md`: definitions, exclusions, gates, limits.
- `docs/adr-tile-publishing.md`: why tiles are CI-built, not committed.
- `docs/workflows.md`: every workflow and action, vendor and usage.
- `AGENTS.md`: commands and boundaries for coding agents.

Code is MIT licensed. Version 0.1.0.
