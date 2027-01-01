# Methodology

Vintage: FCC Broadband Data Collection as of June 30, 2026, fetched via
the CORI mirror for v1 and labeled as such everywhere. Block geometry:
Census TIGER/Line 2020 Virginia tabulation blocks, public domain.

## Unit and claim definition

The unit is the 2020 census block: 163,491 blocks, each exactly once in
the aggregates, including 37,960 blocks with no Fabric locations. Those
blocks are rendered and counted separately from the 11,085 blocks that
have locations but no wired 100/20 claim. Conflating the two would
overstate the unserved-block headline by more than three times.

A wired residential 100/20 claim is one provider record for one Fabric
location with:

- technology copper (FCC code 10), cable (40), or fiber (50);
- business/residential code R (residential) or X (mixed);
- maximum advertised download at least 100 Mbps and upload at least
  20 Mbps;
- maximum advertised download at most 10,000 Mbps, the plausibility
  cap. 44 raw rows claim more (all business fiber, up to 500,000 Mbps,
  from Cogent, Zayo, and Orange Business class filings). They are
  excluded from every metric and counted in the data-quality report.

Brands are owner-grouped before counting through `etl/owner_groups.csv`.
The standing example is Cox Communications counting as Spectrum after
the Charter acquisition. Grouping changes 38 blocks' brand counts
versus raw brand names and is reviewed every vintage. After grouping,
55 wired brands claim 100/20 service somewhere in Virginia, out of 90
brands across all technologies in the raw file.

Satellite (codes 60, 61) and fixed wireless (70, 71, 72) are excluded
from the wired metrics. Satellite alone is 10,566,376 of 20,291,077 raw
rows. Fixed wireless presence is a possible later layer; it is not
blended into wired counts.

## Metrics

1. Wired brand count at 100/20: distinct owner-grouped brands with a
   claim in the block, shown as 0, 1, 2, 3 or more. Statewide:
   0 brands in 49,045 blocks (37,960 with no locations, 11,085 with
   locations), 1 brand in 47,542, 2 in 60,663, 3 or more in 6,241.
2. Fiber presence: any fiber 100/20 claim in the block. 88,059 blocks.
3. Cable only versus fiber plus cable: the wired technology mix.
   Fiber plus cable 64,265 blocks, fiber only 23,794, cable only
   26,386, copper only 1, no wired claim with locations 11,085,
   no locations 37,960.
4. Share of locations with wired 100/20: distinct claimed locations
   divided by Fabric locations in the block. Null, never zero, for
   blocks with no locations.

Below zoom 9 the map shades localities instead of blocks, because a
block is sub-pixel statewide. The locality shading for each metric is
the matching block distribution (for example, share of blocks with
locations that have exactly one brand), and the legend title states
which level is on screen. Blocks render from zoom 9; tippecanoe drops
the densest features at zooms 9 and 10 to hold tile size, so a missing
polygon at those zooms in a dense city is a rendering limit, not a
no-claim block. Zoom in before reading a single block.

## Never claimed

- Address-level availability. Fabric location points are licensed and
  not public. A block claim means at least one location, or the stated
  share of locations, has the claim.
- Subscribers, market share, or take rate. Reach is not customers.
- Actual or typical speed. Tiers are advertised maximums.
- Price, data caps, or installability. Not in the data.
- Pole ownership or attachment. The territory proxy stays in
  planisphere.

## Validation gates

The pipeline fails loud unless all of these pass on the full data:

- Block aggregate rows equal 163,491.
- Geometry join matches 163,491 of 163,491 in both directions between
  TIGER geometry and aggregates.
- Locality terrestrial residential 100/20 locations, re-derived from
  raw, reconcile exactly to planisphere's shipped metrics for the same
  vintage: 133 of 133 localities, maximum difference 0.
- Per-block location counts cross-check the CORI block summary exactly
  over the 125,531 blocks with claims, total absolute difference 0.
- No null block GEOIDs and no null brand names in raw claims.
- Rows above the 10,000 Mbps cap are counted (44) and excluded.
- Committed aggregates, locality rollup, and provider table are
  internally consistent; CI runs these gates without the raw data.

## Refresh

BDC vintages are semiannual (June and December as-of dates, published
months later). The refresh workflow checks on a schedule and reports;
when a new vintage lands, the steps are: fetch, land, transform,
validate, review the owner-grouping table, rebuild tiles in the Pages
workflow, and open a pull request with the data-quality report. The
FCC BDC public data API needs a free account username plus hash token,
sent as headers with a 10 requests per minute limit. The token belongs
in `FCC_BDC_USERNAME` and `FCC_BDC_HASH_VALUE` environment variables
locally and Actions secrets in CI, never in the repo. Until it exists,
the CORI mirror is the fetch source and is labeled as such. Normal CI
never requires the token.

## Known limits

- Provider filings can overstate reach; the FCC challenge process
  exists because claims are not ground truth.
- A block where one of one hundred locations has a claim still shows
  the brand. The share metric and block card carry the counts for
  exactly this reason.
- Locations are Fabric locations, not households, housing units, or
  population. TIGER 2020 housing and population counts are recorded in
  the data-quality report as a sanity reference, not a denominator.
- The June 30, 2026 vintage is a dated snapshot. It does not describe
  availability today, and the vintage is stamped in the UI, README,
  and dataset filenames so it cannot quietly age into a current claim.
