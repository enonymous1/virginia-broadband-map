#!/usr/bin/env node
/**
 * Cache-busting for the whole shipped asset graph: every JS and CSS
 * asset referenced from dist/index.html, and every chunk or worker
 * reference inside the built JS, gains ?v=<package version>. Vite
 * content hashes already rename changed files; the version query is
 * the belt-and-suspenders rule for returning browsers behind a stale
 * HTML or service-worker cache. Data JSON, tiles, and the block index
 * carry the same query in src code.
 *
 * Runs as part of npm run build, after vite build.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const version = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;

const indexPath = join(DIST, "index.html");
let html = readFileSync(indexPath, "utf8");
html = html.replace(
  /(src|href)="([^"]+\.(?:js|css))(?=")/g,
  (match, attr, url) =>
    url.includes("?v=") ? match : `${attr}="${url}?v=${version}"`,
);
writeFileSync(indexPath, html);

let rewritten = 0;
for (const name of readdirSync(join(DIST, "assets"))) {
  if (!name.endsWith(".js")) continue;
  const path = join(DIST, "assets", name);
  const before = readFileSync(path, "utf8");
  const after = before.replace(
    /(["'`])(\.?\/?[A-Za-z0-9._-]+\.(?:js|css))\1/g,
    (match, quote, url) =>
      url.includes("?v=") ? match : `${quote}${url}?v=${version}${quote}`,
  );
  if (after !== before) {
    writeFileSync(path, after);
    rewritten += 1;
  }
}
console.log(
  `cache-bust: ?v=${version} on index assets and ${rewritten} JS chunk file(s)`,
);
