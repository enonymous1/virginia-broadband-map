# AGENTS.md

Virginia census-block broadband map: Python and DuckDB ETL over FCC
Broadband Data Collection claims, tippecanoe PMTiles built in CI, and a
vanilla TypeScript plus MapLibre GL JS front end. Block aggregates only:
never address-level availability, subscribers, actual speed, price, or
pole claims. Advertised claims and reach, labeled as such everywhere.

## Commands

- Install: `npm ci` (Node 22) and `pip install -r requirements-etl.txt`
  (Python 3.12) in a virtual environment.
- Dev/run: `npm run prepare:site` then `npm run dev` (next-available-port
  wrapper; tiles need `python -m etl.tile` first, see README).
- Test: `npm test` and `python -m pytest tests -q`.
- Lint/typecheck/build: `ruff check etl tests scripts`,
  `ruff format --check etl tests scripts`, `npm run typecheck`,
  `npm run build`, `npm run check:bundle`.

Done means: ruff check and format, pytest, typecheck, Vitest, build,
bundle and tile budgets, and the screenshot plus axe script pass on the
exact tree, reported with real numbers. Never claim a gate passed
without running it.

## Boundaries

Always:
- Keep the vintage (June 30, 2026) stamped in UI, README, and dataset
  filenames, and the CORI mirror labeled as the v1 fetch source.
- Render blocks with no Fabric locations distinctly from blocks with
  locations and no wired 100/20 claim. They are different facts.
- Owner-group brands through `etl/owner_groups.csv` (Cox Communications
  counts as Spectrum) and review that table every vintage.
- Tiles are built in CI from committed aggregates plus downloaded TIGER
  geometry and published as a Pages artifact. Do not commit the archive.

Ask first:
- Adding a dependency, changing the block aggregate schema, changing a
  metric definition, or any live or deploy step.

Never:
- Commit raw FCC parquet, the TIGER zip, `.env` files, or an FCC token.
  The token lives in environment variables and Actions secrets only.
- Weaken the reconciliation, geometry-join, speed-cap, em dash, external
  link, cache-busting, or budget guard tests to go green.
- Approximate Fabric location points or present a block claim as an
  address promise.

## Further context

- `README.md` leads with the pipeline, validation gates, and limits.
- `docs/methodology.md` defines every metric; read before changing one.
- `docs/adr-tile-publishing.md` records why tiles are CI-built.
- `docs/workflows.md` names each workflow and action vendor and usage.
- `data/dictionary.md` is the dataset schema contract.
