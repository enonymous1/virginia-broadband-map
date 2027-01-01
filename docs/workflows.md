# Workflows

Every workflow and action, its vendor, and its typical usage. Action
versions were verified against current majors on 2026-12-31 and are
kept current by grouped monthly Dependabot.

## CI (`.github/workflows/ci.yml`)

Runs on pushes and pull requests to `main`. Installs Node and Python
dependencies, then runs the full local gate minus screenshots: ruff
check and format, pytest (ETL fixture gates plus committed-aggregate
gates), the committed validation CLI, TypeScript typecheck, Vitest,
site data preparation, the Vite build with cache-busting, and the
bundle budget guard. The tile budget is reported as skipped here
because tiles are built only in the Pages build job and locally.

## Pages (`.github/workflows/pages.yml`)

Runs on pushes to `main` and manual dispatch. Validate, build, and
deploy are separate jobs: uploading the Pages artifact and deploying
from one job can hit the "Found 0 artifact(s)" transient, and a split
deploy job can simply be re-run. The build job installs tippecanoe
from the Ubuntu archive, restores the cached Census TIGER zip or
downloads it, builds PMTiles from the committed aggregates with the
geometry-join gate, prepares dataset downloads, builds the site, and
checks bundle and tile budgets before uploading the artifact. First
push therefore produces a working site with real tiles and no manual
step, after Pages is set to GitHub Actions as the source.

## Refresh check (`.github/workflows/refresh.yml`)

Runs monthly and on manual dispatch. Reads the CORI mirror release
tag and reports it beside the committed tag in the job summary. When
a new vintage appears, it opens one tracking issue with the refresh
steps. It reads the `FCC_BDC_USERNAME` and `FCC_BDC_HASH_VALUE`
secrets only to report whether the direct FCC API path is configured;
it never requires the token, and normal CI does not depend on it.

## Actions used

| Action | Vendor | Usage here |
|---|---|---|
| `actions/checkout@v7` | GitHub | Check out the repo, credentials not persisted. |
| `actions/setup-node@v7` | GitHub | Node 22 with npm cache. |
| `actions/setup-python@v7` | GitHub | Python 3.12 with pip cache where dependencies install. |
| `actions/cache@v6` | GitHub | Cache the 311 MB Census TIGER zip between Pages builds. |
| `actions/configure-pages@v6` | GitHub | Configure the Pages deployment. |
| `actions/upload-pages-artifact@v5` | GitHub | Upload `dist/` as the Pages artifact. |
| `actions/deploy-pages@v5` | GitHub | Deploy the artifact in its own job. |

Dependabot (`.github/dependabot.yml`) groups npm, pip, and GitHub
Actions updates into one monthly pull request per ecosystem.
