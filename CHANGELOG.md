# Changelog

## v0.1.0 (2027-01-01)

- Initial release: census-block broadband map for Virginia, FCC BDC
  June 30, 2026 vintage via the CORI mirror.
- Python and DuckDB ETL over 20,291,077 claims into 163,491 block
  aggregates, with fail-loud validation gates including locality
  reconciliation against planisphere at 133/133 exact.
- PMTiles zooms 5 to 13 built in CI from committed aggregates plus
  Census TIGER/Line 2020 block geometry; tiles are never committed.
- MapLibre GL JS front end with four metrics, locality, provider, and
  block search, compare two localities, datasets, and methodology.
- Light, Dark, and Auto themes; zero external runtime calls.
