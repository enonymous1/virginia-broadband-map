# ADR: tiles are built in CI, never committed

Status: accepted for v0.1.0, 2026-12-31.

## Context

The block layer is 163,491 polygons. A PMTiles archive for zooms 5 to
13 measures tens of megabytes: well under the GitHub Pages limits
(1 GB published site, 100 MiB single-file block), and range-request
serving means a visitor downloads only viewed tiles. The real budget
is repo history. Committing a fresh archive every semiannual vintage
bloats every clone forever, and the archive is a pure function of two
inputs: the committed block aggregates (1.1 MB parquet) and the Census
TIGER block geometry (311 MB zip, public domain, downloadable).

## Decision

Tiles are built in the Pages workflow and published as part of the
Pages artifact. They are never committed. The build step is
`python -m etl.tile`, the same command that produces the local archive
for development and screenshots, so CI and local runs cannot drift:
download TIGER (cached between runs), join aggregates to geometry with
the 163,491 of 163,491 gate, dissolve locality outlines, and run
tippecanoe to PMTiles with a 75 MB budget check. The block centroid
index used by GEOID search is produced by the same step and is also
gitignored.

Tippecanoe is installed from the Ubuntu archive in CI
(`apt-get install tippecanoe`, BSD-2-Clause) rather than vendored.
Locally any tippecanoe 2.x on PATH works.

## Consequences

- First push produces a working Pages site with no manual tile step,
  at the cost of a longer Pages build (TIGER download on cache miss,
  geometry processing, tippecanoe). The validate job stays fast and
  tile-free.
- A clone without running the tile step has a map with no tiles. The
  README states the one command, and `npm run prepare:site` reports
  whether tiles are present.
- If the archive ever exceeds the 75 MB budget, the build fails loud
  instead of silently publishing a heavier site. Raising the budget,
  dropping the maximum zoom, or sharding by locality are the reviewed
  options at that point, in that order.
- Block features start at zoom 9 in the archive. Below that, locality
  polygons carry the state view. This keeps low-zoom tiles honest:
  dropping 163,491 blocks down to a state-view tile would render
  dropped blocks as if they had no claim.
