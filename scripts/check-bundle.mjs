#!/usr/bin/env node
/**
 * Bundle and tile budget guard. Fails if the shipped JS plus CSS
 * (gzip) or the PMTiles archive grows past budget, or if any built
 * asset references an external URL beyond documentation links. The
 * zero-external-runtime-calls claim is checked here, not asserted.
 *
 * Budgets, measured at v0.1.0 and stated in the README: MapLibre GL JS
 * dominates by design (about 415 KB gzip including its worker); the
 * tile archive budget is 75 MB against the 100 MiB Pages file limit.
 * Raising a budget is a deliberate, reviewed change.
 *
 * Usage: npm run build, then npm run check:bundle
 * Tile budget is checked when public/tiles/virginia.pmtiles exists
 * (locally after etl.tile, and in the Pages build); CI validate runs
 * without tiles and says so.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const BUDGETS = {
  jsCssGzip: 480 * 1024,
  tilesBytes: 75 * 1024 * 1024,
};

if (!existsSync(DIST)) {
  console.error("dist/ missing: run npm run build first.");
  process.exit(1);
}

let failed = false;
const assets = readdirSync(join(DIST, "assets")).filter((name) =>
  /\.(js|css|mjs)$/.test(name),
);
let gzipTotal = 0;
for (const name of assets) {
  const size = gzipSync(readFileSync(join(DIST, "assets", name))).length;
  gzipTotal += size;
  console.log(`asset ${name}: ${size.toLocaleString()} B gzip`);
}
const bundleOk = gzipTotal <= BUDGETS.jsCssGzip;
if (!bundleOk) failed = true;
console.log(
  `${bundleOk ? "OK  " : "FAIL"} JS+CSS gzip ${gzipTotal.toLocaleString()} B / ` +
    `budget ${BUDGETS.jsCssGzip.toLocaleString()} B`,
);

const tilesPath = join(ROOT, "public", "tiles", "virginia.pmtiles");
const distTiles = join(DIST, "tiles", "virginia.pmtiles");
const tileFile = existsSync(distTiles) ? distTiles : tilesPath;
if (existsSync(tileFile)) {
  const size = statSync(tileFile).size;
  const ok = size <= BUDGETS.tilesBytes;
  if (!ok) failed = true;
  console.log(
    `${ok ? "OK  " : "FAIL"} PMTiles ${size.toLocaleString()} B / ` +
      `budget ${BUDGETS.tilesBytes.toLocaleString()} B`,
  );
} else {
  console.log("SKIP PMTiles budget: archive not built in this job");
}

// Zero external runtime calls: documentation links are allowed, asset
// references are not. The allowlist is link targets in copy, never
// fetched by the page.
const allowed = [
  "https://justinlyons.dev/",
  "https://enonymous1.github.io/planisphere",
  "https://github.com/enonymous1/virginia-broadband-map",
  "http://www.w3.org/",
  "https://maplibre.org/",
  "https://www.openstreetmap.org/copyright",
  // Library-internal strings, never fetched: MapLibre placeholder and
  // WebGL help link, PMTiles source reference in an error message.
  "https://maplibre.invalid/",
  "https://wiki.openstreetmap.org/",
  "https://github.com/protomaps/PMTiles",
  "https://github.com/maplibre/maplibre-gl-js",
  "https://github.com/mapbox/mapbox-gl-js",
];
const textFiles = [
  join(DIST, "index.html"),
  ...assets.map((name) => join(DIST, "assets", name)),
];
for (const path of textFiles) {
  const text = readFileSync(path, "utf8");
  const urls = text.match(/https?:\/\/[^\s"'`)\\]+/g) ?? [];
  for (const url of urls) {
    if (!allowed.some((prefix) => url.startsWith(prefix))) {
      console.error(`FAIL external URL in ${path}: ${url}`);
      failed = true;
    }
  }
}
if (!failed) console.log("OK   zero external asset URLs in built HTML/JS/CSS");

// Cache-busting guard: index asset references carry ?v=.
const html = readFileSync(join(DIST, "index.html"), "utf8");
const refs = [...html.matchAll(/(?:src|href)="([^"]*assets\/[^"]+\.(?:js|css)(?:\?[^"]*)?)"/g)].map(
  (match) => match[1],
);
for (const ref of refs) {
  if (!ref.includes("?v=")) {
    console.error(`FAIL asset reference without cache-bust query: ${ref}`);
    failed = true;
  }
}
if (refs.length) console.log(`OK   ${refs.length} index asset reference(s) cache-busted`);

process.exit(failed ? 1 : 0);
