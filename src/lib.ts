/**
 * Pure UI logic: metric definitions, legends, formatting, deep links,
 * brand-detail parsing, and locality comparison. Kept free of DOM and
 * MapLibre so Vitest covers it directly.
 *
 * Copy rule: advertised claims and reach, never subscribers, never
 * address-level availability, never actual speed.
 */

export const VERSION = "0.1.0";
export const VINTAGE = "2026-06-30";
export const VINTAGE_LABEL = "June 30, 2026";

export type MetricId = "brands" | "fiber" | "tech" | "share";

export interface LegendItem {
  color: string;
  label: string;
}

export interface Metric {
  id: MetricId;
  label: string;
  blockLegendTitle: string;
  localityLegendTitle: string;
  legend: LegendItem[];
  localityLegend: LegendItem[];
}

/** One palette: deep blue to teal sequential, warm red reserved for the
 * no-claim fact, pale gray for blocks with no Fabric locations. */
export const PALETTE = {
  noLocations: "#c9ced6",
  noClaim: "#c75146",
  one: "#8ecae6",
  two: "#219ebc",
  threePlus: "#023047",
  fiber: "#0a9396",
  cableOnly: "#ee9b00",
  copperOnly: "#9b2226",
  partial: "#e9c46a",
} as const;

export const METRICS: Metric[] = [
  {
    id: "brands",
    label: "Wired brands at 100/20",
    blockLegendTitle: "Owner-grouped wired brands claiming 100/20 in the block",
    localityLegendTitle:
      "Locality shading: share of blocks with locations that have exactly one wired brand",
    legend: [
      { color: PALETTE.noClaim, label: "0 brands, locations present" },
      { color: PALETTE.one, label: "1 brand" },
      { color: PALETTE.two, label: "2 brands" },
      { color: PALETTE.threePlus, label: "3 or more brands" },
      { color: PALETTE.noLocations, label: "No Fabric locations in block" },
    ],
    localityLegend: [
      { color: PALETTE.threePlus, label: "25% or fewer single-brand blocks" },
      { color: PALETTE.two, label: "Above 25% to 50%" },
      { color: PALETTE.one, label: "Above 50% to 75%" },
      { color: PALETTE.partial, label: "Above 75% single-brand blocks" },
    ],
  },
  {
    id: "fiber",
    label: "Fiber presence",
    blockLegendTitle: "Fiber claim at 100/20 in the block",
    localityLegendTitle:
      "Locality shading: share of blocks with locations that have a fiber claim",
    legend: [
      { color: PALETTE.fiber, label: "Fiber present" },
      { color: PALETTE.partial, label: "No fiber claim, locations present" },
      { color: PALETTE.noLocations, label: "No Fabric locations in block" },
    ],
    localityLegend: [
      { color: PALETTE.partial, label: "25% or fewer fiber blocks" },
      { color: PALETTE.one, label: "Above 25% to 50%" },
      { color: PALETTE.fiber, label: "Above 50% to 75%" },
      { color: PALETTE.threePlus, label: "Above 75% fiber blocks" },
    ],
  },
  {
    id: "tech",
    label: "Cable only vs fiber plus cable",
    blockLegendTitle: "Wired technology mix claiming 100/20 in the block",
    localityLegendTitle:
      "Locality shading: share of blocks with locations that have fiber plus cable",
    legend: [
      { color: PALETTE.threePlus, label: "Fiber plus cable" },
      { color: PALETTE.fiber, label: "Fiber only" },
      { color: PALETTE.cableOnly, label: "Cable only" },
      { color: PALETTE.copperOnly, label: "Copper only" },
      { color: PALETTE.noClaim, label: "No wired 100/20 claim" },
      { color: PALETTE.noLocations, label: "No Fabric locations in block" },
    ],
    localityLegend: [
      { color: PALETTE.cableOnly, label: "25% or fewer fiber-plus-cable blocks" },
      { color: PALETTE.one, label: "Above 25% to 50%" },
      { color: PALETTE.fiber, label: "Above 50% to 75%" },
      { color: PALETTE.threePlus, label: "Above 75% fiber-plus-cable blocks" },
    ],
  },
  {
    id: "share",
    label: "Share of locations with wired 100/20",
    blockLegendTitle: "Share of block locations with a wired 100/20 claim",
    localityLegendTitle:
      "Locality shading: share of locality locations with a wired 100/20 claim",
    legend: [
      { color: PALETTE.noClaim, label: "0 percent" },
      { color: PALETTE.partial, label: "Above 0, below 50 percent" },
      { color: PALETTE.one, label: "50 to below 100 percent" },
      { color: PALETTE.threePlus, label: "100 percent" },
      { color: PALETTE.noLocations, label: "No Fabric locations in block" },
    ],
    localityLegend: [
      { color: PALETTE.noClaim, label: "Below 50% of locations claimed" },
      { color: PALETTE.partial, label: "50% to below 80%" },
      { color: PALETTE.one, label: "80% to below 95%" },
      { color: PALETTE.two, label: "95% to below 99.5%" },
      { color: PALETTE.threePlus, label: "99.5% or more" },
    ],
  },
];

export function metricById(id: string | null | undefined): Metric {
  return METRICS.find((metric) => metric.id === id) ?? METRICS[0];
}

export interface Locality {
  fips: string;
  name: string;
  slug: string;
  type: string;
  blocks: number;
  blocks_with_locations: number;
  blocks_no_locations: number;
  blocks_with_wired_claim: number;
  blocks_single_brand: number;
  blocks_multi_brand: number;
  blocks_fiber: number;
  blocks_cable: number;
  blocks_fiber_and_cable: number;
  blocks_cable_only: number;
  locations_total: number;
  locations_wired_100_20: number;
  share_locations_wired_100_20: number;
  share_blocks_single_brand: number;
  share_blocks_fiber: number;
  share_blocks_fiber_and_cable: number;
  share_blocks_cable_only: number;
  bbox?: [number, number, number, number];
  center?: [number, number];
  area_sq_deg?: number;
}

export interface Provider {
  brand: string;
  raw_brand_names: string;
  technologies: string;
  locations_reached: number;
  blocks_reached: number;
  localities_reached: number;
  locality_fips: string;
  max_advertised_down_mbps: number;
  max_advertised_up_mbps: number;
}

export interface BrandClaim {
  brand: string;
  technology: string;
  downMbps: number;
  upMbps: number;
}

/** Parse the tile brand_detail encoding: Brand|tech|down/up;Brand|... */
export function parseBrandDetail(detail: string | null | undefined): BrandClaim[] {
  if (!detail) return [];
  return detail
    .split(";")
    .filter(Boolean)
    .map((part) => {
      const [brand, technology, tier] = part.split("|");
      const [down, up] = (tier ?? "").split("/");
      return {
        brand: brand ?? "",
        technology: technology ?? "",
        downMbps: Number(down ?? 0),
        upMbps: Number(up ?? 0),
      };
    })
    .filter((claim) => claim.brand.length > 0);
}

export function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

export function formatShare(share: number | null | undefined): string {
  if (share === null || share === undefined || Number.isNaN(share)) return "n/a";
  return `${(share * 100).toFixed(1)}%`;
}

export function formatTier(downMbps: number, upMbps: number): string {
  const down = downMbps >= 1000 ? `${downMbps / 1000} Gbps` : `${downMbps} Mbps`;
  const up = upMbps >= 1000 ? `${upMbps / 1000} Gbps` : `${upMbps} Mbps`;
  return `${down} down / ${up} up advertised`;
}

export interface DeepLinkState {
  metric: MetricId;
  locality: string | null;
  provider: string | null;
  block: string | null;
}

export function parseDeepLink(hash: string): DeepLinkState {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const metric = params.get("metric");
  const block = params.get("block");
  return {
    metric: metricById(metric).id,
    locality: params.get("locality"),
    provider: params.get("provider"),
    block: block && /^[0-9]{15}$/.test(block) ? block : null,
  };
}

export function buildDeepLink(state: DeepLinkState): string {
  const params = new URLSearchParams();
  params.set("metric", state.metric);
  if (state.locality) params.set("locality", state.locality);
  if (state.provider) params.set("provider", state.provider);
  if (state.block) params.set("block", state.block);
  return `#${params.toString()}`;
}

export function isBlockGeoid(value: string): boolean {
  return /^[0-9]{15}$/.test(value.trim());
}

export function searchByName<T extends { name?: string; brand?: string }>(
  items: T[],
  query: string,
  limit = 8,
): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  return items
    .filter((item) =>
      (item.name ?? item.brand ?? "").toLowerCase().includes(needle),
    )
    .slice(0, limit);
}

export interface CompareRow {
  label: string;
  a: string;
  b: string;
}

export function compareLocalities(a: Locality, b: Locality): CompareRow[] {
  const row = (
    label: string,
    pick: (locality: Locality) => string,
  ): CompareRow => ({ label, a: pick(a), b: pick(b) });
  return [
    row("Blocks with locations", (l) => formatCount(l.blocks_with_locations)),
    row("Locations", (l) => formatCount(l.locations_total)),
    row(
      "Locations with wired 100/20 claim",
      (l) => formatShare(l.share_locations_wired_100_20),
    ),
    row(
      "Blocks with exactly one wired brand",
      (l) => formatShare(l.share_blocks_single_brand),
    ),
    row("Blocks with a fiber claim", (l) => formatShare(l.share_blocks_fiber)),
    row(
      "Blocks fiber plus cable",
      (l) => formatShare(l.share_blocks_fiber_and_cable),
    ),
    row("Blocks cable only", (l) => formatShare(l.share_blocks_cable_only)),
    row(
      "Blocks with no wired claim (locations present)",
      (l) =>
        formatShare(
          (l.blocks_with_locations - l.blocks_with_wired_claim) /
            Math.max(1, l.blocks_with_locations),
        ),
    ),
  ];
}

/** Label visibility: larger localities label earlier as the map zooms. */
export function labelMinZoom(locality: Locality): number {
  const area = locality.area_sq_deg ?? 0;
  if (area >= 0.25) return 6.5;
  if (area >= 0.1) return 7.5;
  if (area >= 0.03) return 8.5;
  if (area >= 0.008) return 9.5;
  return 10.5;
}

export function techClassLabel(techClass: string): string {
  switch (techClass) {
    case "fiber_and_cable":
      return "Fiber plus cable";
    case "fiber_only":
      return "Fiber only";
    case "cable_only":
      return "Cable only";
    case "copper_only":
      return "Copper only";
    case "no_wired_claim":
      return "No wired 100/20 claim";
    case "no_locations":
      return "No Fabric locations";
    default:
      return techClass;
  }
}
