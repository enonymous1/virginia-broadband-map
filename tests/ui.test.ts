import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildDeepLink,
  compareLocalities,
  formatShare,
  formatTier,
  isBlockGeoid,
  labelMinZoom,
  METRICS,
  parseBrandDetail,
  parseDeepLink,
  searchByName,
  techClassLabel,
  type Locality,
} from "../src/lib";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function locality(overrides: Partial<Locality>): Locality {
  return {
    fips: "51177",
    name: "Spotsylvania County",
    slug: "spotsylvania-county",
    type: "county",
    blocks: 1859,
    blocks_with_locations: 1500,
    blocks_no_locations: 359,
    blocks_with_wired_claim: 1400,
    blocks_single_brand: 600,
    blocks_multi_brand: 800,
    blocks_fiber: 900,
    blocks_cable: 1000,
    blocks_fiber_and_cable: 700,
    blocks_cable_only: 300,
    locations_total: 60000,
    locations_wired_100_20: 57000,
    share_locations_wired_100_20: 0.95,
    share_blocks_single_brand: 0.4,
    share_blocks_fiber: 0.6,
    share_blocks_fiber_and_cable: 0.4667,
    share_blocks_cable_only: 0.2,
    ...overrides,
  };
}

describe("metric definitions", () => {
  it("ships the four MVP metrics with honest legends", () => {
    expect(METRICS.map((metric) => metric.id)).toEqual([
      "brands",
      "fiber",
      "tech",
      "share",
    ]);
    for (const metric of METRICS) {
      expect(metric.legend.at(-1)?.label).toContain("No Fabric locations");
      expect(metric.localityLegendTitle).toContain("Locality shading");
    }
  });
});

describe("brand detail parsing", () => {
  it("parses the tile encoding", () => {
    expect(
      parseBrandDetail("Spectrum|cable|1000/35;Spectrum|fiber|1000/500"),
    ).toEqual([
      { brand: "Spectrum", technology: "cable", downMbps: 1000, upMbps: 35 },
      { brand: "Spectrum", technology: "fiber", downMbps: 1000, upMbps: 500 },
    ]);
    expect(parseBrandDetail(null)).toEqual([]);
    expect(parseBrandDetail("")).toEqual([]);
  });
});

describe("formatting", () => {
  it("formats shares and tiers without claiming actual speed", () => {
    expect(formatShare(0.088)).toBe("8.8%");
    expect(formatShare(null)).toBe("n/a");
    expect(formatTier(1000, 35)).toBe("1 Gbps down / 35 Mbps up advertised");
    expect(techClassLabel("no_locations")).toBe("No Fabric locations");
  });
});

describe("deep links", () => {
  it("round-trips metric, locality, provider, and block", () => {
    const state = {
      metric: "fiber" as const,
      locality: "51177",
      provider: "Glo Fiber",
      block: "511770101001000",
    };
    expect(parseDeepLink(buildDeepLink(state))).toEqual(state);
  });

  it("rejects malformed block GEOIDs and metrics", () => {
    expect(parseDeepLink("#metric=nope&block=123").metric).toBe("brands");
    expect(parseDeepLink("#block=123").block).toBeNull();
    expect(isBlockGeoid("511770101001000")).toBe(true);
    expect(isBlockGeoid("51177")).toBe(false);
  });
});

describe("search and compare", () => {
  it("searches by substring with a limit", () => {
    const items = [{ name: "Spotsylvania County" }, { name: "Spottswood" }];
    expect(searchByName(items, "spotsyl")).toHaveLength(1);
    expect(searchByName(items, "")).toEqual([]);
  });

  it("compares block distributions", () => {
    const rows = compareLocalities(
      locality({}),
      locality({ name: "Arlington County", share_blocks_single_brand: 0.1 }),
    );
    expect(rows.map((row) => row.label)).toContain(
      "Blocks with exactly one wired brand",
    );
    expect(rows[3]).toEqual({
      label: "Blocks with exactly one wired brand",
      a: "40.0%",
      b: "10.0%",
    });
  });

  it("labels larger localities earlier", () => {
    expect(labelMinZoom(locality({ area_sq_deg: 0.4 }))).toBeLessThan(
      labelMinZoom(locality({ area_sq_deg: 0.001 })),
    );
  });
});

function textFiles(dir: string): string[] {
  const skip = new Set(["node_modules", "dist", ".git", ".work", "downloads", "tiles"]);
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (skip.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...textFiles(path));
    else if (/\.(md|html|ts|css|mjs|py|yml|yaml|json|txt)$/.test(name)) {
      out.push(path);
    }
  }
  return out;
}

describe("standing-rule guards", () => {
  it("contains no em dashes in shipped text", () => {
    const offenders = textFiles(ROOT).filter((path) =>
      readFileSync(path, "utf8").includes("\u2014"),
    );
    expect(offenders).toEqual([]);
  });

  it("opens every external link in a new tab with noopener", () => {
    const html = readFileSync(join(ROOT, "index.html"), "utf8");
    const anchors = [...html.matchAll(/<a\s[^>]*href="https?:[^"]*"[^>]*>/g)].map(
      (match) => match[0],
    );
    expect(anchors.length).toBeGreaterThan(0);
    for (const anchor of anchors) {
      expect(anchor).toContain('target="_blank"');
      expect(anchor).toContain('rel="noopener noreferrer"');
    }
  });

  it("defaults the theme to Auto with one top-bar icon control", () => {
    const html = readFileSync(join(ROOT, "index.html"), "utf8");
    expect(html).toContain('data-theme-mode="auto"');
    expect(html.match(/id="theme-button"/g)).toHaveLength(1);
    const css = readFileSync(join(ROOT, "src/styles.css"), "utf8");
    expect(css).toContain("scrollbar-gutter: stable");
    expect(css).toContain("scrollbar-width: thin");
  });

  it("hero numbers match the committed summary", () => {
    const summary = JSON.parse(
      readFileSync(join(ROOT, "public/data/summary.json"), "utf8"),
    );
    const html = readFileSync(join(ROOT, "index.html"), "utf8");
    expect(summary.raw_rows).toBe(20_291_077);
    expect(summary.block_aggregate_rows).toBe(163_491);
    expect(summary.brand_count_distribution["0"]).toBe(49_045);
    expect(summary.brand_count_distribution["1"]).toBe(47_542);
    expect(summary.tech_class_distribution.no_locations).toBe(37_960);
    expect(summary.tech_class_distribution.no_wired_claim).toBe(11_085);
    expect(summary.reconciliation_vs_planisphere).toEqual({
      localities: 133,
      exact: 133,
      max_abs_diff: 0,
    });
    for (const text of ["20,291,077", "163,491", "49,045", "47,542", "37,960", "11,085"]) {
      expect(html).toContain(text);
    }
  });

  it("never claims subscribers or address-level availability as a feature", () => {
    const html = readFileSync(join(ROOT, "index.html"), "utf8").toLowerCase();
    expect(html).toContain("reach is not");
    expect(html).toContain("not an address promise");
    expect(html).not.toContain("check your address");
    expect(html).not.toContain("enter your address");
  });

  it("screenshot manifest lists the full set with device descriptors", () => {
    const manifestPath = join(ROOT, "screenshots/manifest.json");
    expect(existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const names = manifest.shots.map((shot: { file: string }) => shot.file);
    for (const required of [
      "desktop-light.png",
      "desktop-dark.png",
      "mobile-light.png",
      "mobile-dark.png",
      "provider-footprint.png",
      "block-card.png",
    ]) {
      expect(names).toContain(required);
      expect(existsSync(join(ROOT, "screenshots", required))).toBe(true);
    }
    for (const shot of manifest.shots) {
      expect(shot.device).toBeTruthy();
      expect(shot.viewport.width).toBeGreaterThan(0);
      expect(shot.emulation).toContain("emulat");
    }
  });
});
