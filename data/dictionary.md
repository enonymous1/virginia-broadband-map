# Data dictionary

Vintage June 30, 2026 for every dataset. Source: FCC Broadband Data
Collection via the CORI mirror. Reach is locations with an advertised
claim, never subscribers. See `docs/methodology.md` for definitions.

## Block aggregates

Committed as hive-partitioned parquet at
`data/block-aggregates/vintage=2026-06-30/data_0.parquet` (partitioned
by vintage; one partition per BDC release, so a refresh adds a
directory instead of rewriting history) and as
`data/block-aggregates-2026-06-30.csv.gz` with identical rows and
columns. 163,491 rows, one per 2020 census block.

| Column | Type | Meaning |
|---|---|---|
| `geoid` | string | 15-digit 2020 census block GEOID. |
| `locality_fips` | string | 5-digit locality FIPS (county or independent city). |
| `locality_name` | string | Locality name. |
| `locations_total` | integer | Fabric locations in the block. 0 means no locations, a distinct fact from no claim. |
| `locations_wired_100_20` | integer | Distinct locations with a wired residential 100/20 claim. |
| `share_wired_100_20` | double, nullable | Claimed share of locations, rounded to 4 decimals. Null when `locations_total` is 0. |
| `wired_brand_count` | integer | Distinct owner-grouped wired brands claiming 100/20 (Cox counts as Spectrum). |
| `wired_brands` | string, nullable | Pipe-separated owner-grouped brand names, sorted. Null when count is 0. |
| `brand_detail` | string, nullable | Semicolon-separated `Brand\|technology\|down/up` entries with maximum advertised Mbps per brand and technology. |
| `has_fiber` | integer 0/1 | Any fiber 100/20 claim in the block. |
| `has_cable` | integer 0/1 | Any cable 100/20 claim in the block. |
| `has_copper` | integer 0/1 | Any copper 100/20 claim in the block. |
| `tech_class` | string | One of `fiber_and_cable`, `fiber_only`, `cable_only`, `copper_only`, `no_wired_claim`, `no_locations`. |
| `top_brand` | string, nullable | Owner-grouped brand reaching the most locations in the block. Ties break alphabetically. |
| `top_brand_locations` | integer, nullable | Locations reached by `top_brand`. |
| `max_advertised_down_mbps` | integer, nullable | Highest advertised download among wired 100/20 claims, capped at 10,000 by construction. |
| `max_advertised_up_mbps` | integer, nullable | Highest advertised upload among wired 100/20 claims. |
| `vintage` | string | BDC as-of date, `2026-06-30`. |

## Locality rollup

`data/locality-rollup-2026-06-30.csv`, 133 rows. Columns: `fips`,
`name`, `slug`, `type` (county or city), block counts (`blocks`,
`blocks_with_locations`, `blocks_no_locations`,
`blocks_with_wired_claim`, `blocks_single_brand`, `blocks_multi_brand`,
`blocks_fiber`, `blocks_cable`, `blocks_fiber_and_cable`,
`blocks_cable_only`), location counts (`locations_total`,
`locations_wired_100_20`), shares (`share_locations_wired_100_20` over
locations; `share_blocks_single_brand`, `share_blocks_fiber`,
`share_blocks_fiber_and_cable`, and `share_blocks_cable_only` over
blocks with locations), and `vintage`.

## Provider table

`data/provider-table-2026-06-30.csv`, 55 owner-grouped wired brands
claiming 100/20 somewhere in Virginia, sorted by locations reached.
Columns: `brand` (owner-grouped), `raw_brand_names` (pipe-separated
filed names), `technologies` (pipe-separated), `locations_reached`,
`blocks_reached`, `localities_reached`, `locality_fips`
(pipe-separated), `max_advertised_down_mbps`,
`max_advertised_up_mbps`, `vintage`. Reach is not subscribers.

## Data-quality report

`data/data-quality-2026-06-30.json`: raw row counts by technology,
distinct locations, blocks, brands, and localities; speed-cap
exclusion count; null counts; brand-count and technology-class
distributions; reconciliation against planisphere metrics; the
per-block locations cross-check; committed-output validation; tile
archive size and geometry join result; pipeline runtime.

## Reference data

`data/reference/planisphere-metrics.csv` is the planisphere locality
metrics table for the same vintage, committed so the reconciliation
gate can run in CI. `etl/owner_groups.csv` is the reviewed
brand-to-owner grouping table.

## Tile property whitelist

The PMTiles archive carries three layers. `blocks` (zooms 9 to 13)
carries exactly the block aggregate columns above except `vintage`.
`localities` (zooms 5 to 12) carries `fips`, `name`, `slug`, `type`,
block and location counts, and the locality shares. `locality_labels`
(zooms 5 to 12) carries label anchor points with `fips` and `name`.
Nothing else ships in tiles.
