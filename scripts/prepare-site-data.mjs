#!/usr/bin/env node
/**
 * Copy the committed datasets into public/downloads/ so Vite ships
 * them same-origin with the site. The copies are gitignored; data/ is
 * the single committed source. Tiles are separate: etl.tile writes
 * public/tiles/virginia.pmtiles plus the block index, also gitignored,
 * built in CI for Pages.
 *
 * Usage: npm run prepare:site
 */
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const VINTAGE = "2026-06-30";
const copies = [
  [
    join("data", "block-aggregates", `vintage=${VINTAGE}`, "data_0.parquet"),
    `block-aggregates-${VINTAGE}.parquet`,
  ],
  [join("data", `block-aggregates-${VINTAGE}.csv.gz`), `block-aggregates-${VINTAGE}.csv.gz`],
  [join("data", `locality-rollup-${VINTAGE}.csv`), `locality-rollup-${VINTAGE}.csv`],
  [join("data", `provider-table-${VINTAGE}.csv`), `provider-table-${VINTAGE}.csv`],
  [join("data", `data-quality-${VINTAGE}.json`), `data-quality-${VINTAGE}.json`],
];
const destDir = join(ROOT, "public", "downloads");
mkdirSync(destDir, { recursive: true });
for (const [source, name] of copies) {
  const from = join(ROOT, source);
  if (!existsSync(from)) {
    console.error(`missing dataset: ${source} (run the ETL pipeline first)`);
    process.exit(1);
  }
  copyFileSync(from, join(destDir, name));
  console.log(`prepared downloads/${name} (${statSync(from).size.toLocaleString()} bytes)`);
}
const tiles = join(ROOT, "public", "tiles", "virginia.pmtiles");
if (existsSync(tiles)) {
  console.log(
    `tiles present: public/tiles/virginia.pmtiles (${statSync(tiles).size.toLocaleString()} bytes)`,
  );
} else {
  console.log(
    "tiles missing: run python -m etl.tile before preview or screenshots " +
      "(CI builds them for Pages)",
  );
}
