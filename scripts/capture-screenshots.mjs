#!/usr/bin/env node
/**
 * Screenshot and axe gate against the built site with real tiles.
 *
 * Serves dist/ on a loopback port with HTTP range support (PMTiles
 * needs it), drives headless Chromium through playwright-core, and
 * captures the full README set: light and dark desktop, mobile pair,
 * provider footprint, and block card states. Device descriptors are
 * recorded in screenshots/manifest.json; these are emulated devices,
 * not real hardware, and the manifest says so.
 *
 * Assertions per shot: no horizontal overflow, header and legend
 * measured in the viewport, map canvas present with tiles loaded,
 * every network request same-origin, and axe-core reporting zero
 * violations on the desktop light page.
 *
 * Prereqs: npm run prepare:site, tiles built (python -m etl.tile),
 * npm run build. Chromium: CHROME_PATH, or a Playwright browser cache.
 * Usage: npm run screenshots
 */
import { createReadStream, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const OUT = join(ROOT, "screenshots");
const BASE = "/virginia-broadband-map/";

if (!existsSync(join(DIST, "tiles", "virginia.pmtiles"))) {
  console.error(
    "dist tiles missing: run python -m etl.tile, npm run prepare:site, npm run build",
  );
  process.exit(1);
}

const MIME = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".pmtiles": "application/octet-stream",
  ".gz": "application/gzip",
  ".csv": "text/csv",
  ".parquet": "application/octet-stream",
  ".png": "image/png",
};

function serve() {
  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    let path = decodeURIComponent(url.pathname);
    if (path.startsWith(BASE)) path = path.slice(BASE.length);
    if (path === "" || path.endsWith("/")) path += "index.html";
    const file = normalize(join(DIST, path));
    if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) {
      response.writeHead(404).end("not found");
      return;
    }
    const size = statSync(file).size;
    const range = request.headers.range?.match(/bytes=(\d*)-(\d*)/);
    response.setHeader("Content-Type", MIME[extname(file)] ?? "application/octet-stream");
    response.setHeader("Accept-Ranges", "bytes");
    if (range && (range[1] || range[2])) {
      // Suffix range bytes=-N means the last N bytes (PMTiles header).
      const start = range[1]
        ? Number(range[1])
        : Math.max(0, size - Number(range[2]));
      const end = range[1] && range[2] ? Number(range[2]) : size - 1;
      response.writeHead(206, {
        "Content-Range": `bytes ${start}-${end}/${size}`,
        "Content-Length": end - start + 1,
      });
      createReadStream(file, { start, end }).pipe(response);
    } else {
      response.writeHead(200, { "Content-Length": size });
      createReadStream(file).pipe(response);
    }
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () =>
      resolve({ server, port: server.address().port }),
    );
  });
}

function findChromium() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const cache = join(homedir(), ".cache", "ms-playwright");
  if (existsSync(cache)) {
    for (const entry of readdirSync(cache).sort().reverse()) {
      for (const candidate of [
        join(cache, entry, "chrome-linux", "chrome"),
        join(cache, entry, "chrome-linux", "headless_shell"),
        join(cache, entry, "chrome-headless-shell-linux64", "chrome-headless-shell"),
      ]) {
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  return undefined;
}

const DESKTOP = {
  device: "Desktop Chrome (emulated)",
  viewport: { width: 1440, height: 1000 },
  deviceScaleFactor: 1,
  isMobile: false,
  hasTouch: false,
  userAgent:
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
};
const MOBILE = {
  device: "Pixel 7 (emulated)",
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2.625,
  isMobile: true,
  hasTouch: true,
  userAgent:
    "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
};

async function waitForMap(page) {
  await page.waitForFunction(
    () => {
      const holder = window.__virginiaBroadbandMap;
      return Boolean(holder && holder.map.loaded() && holder.map.areTilesLoaded());
    },
    null,
    { timeout: 30000 },
  );
  await page.waitForTimeout(600);
}

async function assertLayout(page, label) {
  const metrics = await page.evaluate(() => {
    const header = document.querySelector(".topbar")?.getBoundingClientRect();
    const legend = document.querySelector(".legend")?.getBoundingClientRect();
    const canvas = document.querySelector("#map canvas");
    return {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      headerHeight: header?.height ?? 0,
      legendWidth: legend?.width ?? 0,
      legendItems: document.querySelectorAll("#legend-items li").length,
      canvas: Boolean(canvas),
      theme: document.documentElement.dataset.theme,
    };
  });
  const problems = [];
  if (metrics.scrollWidth > metrics.clientWidth + 1) {
    problems.push(
      `horizontal overflow ${metrics.scrollWidth} > ${metrics.clientWidth}`,
    );
  }
  if (!(metrics.headerHeight > 30 && metrics.headerHeight < 90)) {
    problems.push(`header height ${metrics.headerHeight}`);
  }
  if (!(metrics.legendWidth > 150)) problems.push(`legend width ${metrics.legendWidth}`);
  if (metrics.legendItems < 4) problems.push(`legend items ${metrics.legendItems}`);
  if (!metrics.canvas) problems.push("map canvas missing");
  console.log(
    `${label}: theme=${metrics.theme} header=${Math.round(metrics.headerHeight)}px ` +
      `legend=${Math.round(metrics.legendWidth)}px items=${metrics.legendItems} ` +
      `overflow=${metrics.scrollWidth - metrics.clientWidth}px`,
  );
  if (problems.length) throw new Error(`${label}: ${problems.join("; ")}`);
  return metrics;
}

async function capture(browser, origin, shot) {
  const context = await browser.newContext({
    viewport: shot.descriptor.viewport,
    deviceScaleFactor: shot.descriptor.deviceScaleFactor,
    isMobile: shot.descriptor.isMobile,
    hasTouch: shot.descriptor.hasTouch,
    userAgent: shot.descriptor.userAgent,
    colorScheme: shot.theme,
  });
  await context.addInitScript((mode) => {
    window.localStorage.setItem("virginia-broadband-map-theme", mode);
  }, shot.theme);
  const page = await context.newPage();
  const external = [];
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") {
      console.log(`browser ${message.type()}: ${message.text().slice(0, 300)}`);
    }
  });
  page.on("pageerror", (error) =>
    console.log(`pageerror: ${String(error).slice(0, 500)}`),
  );
  page.on("response", (response) => {
    if (response.status() >= 400) {
      console.log(`http ${response.status()}: ${response.url()}`);
    }
  });
  page.on("requestfailed", (request) =>
    console.log(`request failed: ${request.url()} ${request.failure()?.errorText}`),
  );
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin !== origin && !request.url().startsWith("data:")) {
      external.push(request.url());
    }
  });
  await page.goto(`${origin}${BASE}${shot.hash ?? ""}`, {
    waitUntil: "domcontentloaded",
  });
  await waitForMap(page);
  if (shot.setup) await shot.setup(page);
  await waitForMap(page);
  await assertLayout(page, shot.file);
  if (external.length) {
    throw new Error(`${shot.file}: external requests ${external.join(", ")}`);
  }
  await page.screenshot({ path: join(OUT, shot.file) });
  console.log(`captured screenshots/${shot.file}`);
  const entry = {
    file: shot.file,
    state: shot.state,
    theme: shot.theme,
    device: shot.descriptor.device,
    viewport: shot.descriptor.viewport,
    deviceScaleFactor: shot.descriptor.deviceScaleFactor,
    touch: shot.descriptor.hasTouch,
    userAgent: shot.descriptor.userAgent,
    emulation: "emulated device descriptor in headless Chromium, not real hardware",
  };
  await context.close();
  return entry;
}

async function runAxe(browser, origin) {
  const context = await browser.newContext({
    viewport: DESKTOP.viewport,
    userAgent: DESKTOP.userAgent,
    colorScheme: "light",
  });
  const page = await context.newPage();
  await page.goto(`${origin}${BASE}`, { waitUntil: "domcontentloaded" });
  await waitForMap(page);
  const axeSource = await import("node:fs").then((fs) =>
    fs.readFileSync(join(ROOT, "node_modules", "axe-core", "axe.min.js"), "utf8"),
  );
  await page.evaluate(axeSource);
  const results = await page.evaluate(async () => {
    return await window.axe.run(document, {
      resultTypes: ["violations"],
    });
  });
  await context.close();
  const violations = results.violations ?? [];
  console.log(`axe: ${violations.length} violation(s)`);
  for (const violation of violations) {
    console.log(
      `  ${violation.id} (${violation.impact}): ${violation.nodes.length} node(s), ` +
        violation.nodes.map((node) => node.target.join(" ")).join("; "),
    );
  }
  if (violations.length) throw new Error("axe violations present");
  return violations.length;
}

const { server, port } = await serve();
const origin = `http://127.0.0.1:${port}`;
console.log(`serving dist at ${origin}${BASE}`);
mkdirSync(OUT, { recursive: true });
const executablePath = findChromium();
console.log(`chromium: ${executablePath ?? "playwright default"}`);
const browser = await chromium.launch({
  executablePath,
  args: ["--no-sandbox", "--use-gl=swiftshader"],
});
try {
  const scrollToMap = async (page) => {
    await page.evaluate(() =>
      document.querySelector(".map-layout")?.scrollIntoView(),
    );
    await page.waitForTimeout(400);
  };
  const shots = [
    {
      file: "desktop-light.png",
      state: "State view, wired brand count, light",
      theme: "light",
      descriptor: DESKTOP,
      setup: scrollToMap,
    },
    {
      file: "desktop-dark.png",
      state: "State view, wired brand count, dark",
      theme: "dark",
      descriptor: DESKTOP,
      setup: scrollToMap,
    },
    {
      file: "mobile-light.png",
      state: "Mobile state view, light",
      theme: "light",
      descriptor: MOBILE,
      setup: scrollToMap,
    },
    {
      file: "mobile-dark.png",
      state: "Mobile state view, dark",
      theme: "dark",
      descriptor: MOBILE,
      setup: scrollToMap,
    },
    {
      file: "provider-footprint.png",
      state: "Glo Fiber footprint in Spotsylvania County",
      theme: "light",
      descriptor: DESKTOP,
      hash: "#metric=brands&locality=51177&provider=Glo%20Fiber",
      setup: scrollToMap,
    },
    {
      file: "block-card.png",
      state: "Block detail card from a map click in Spotsylvania County",
      theme: "light",
      descriptor: DESKTOP,
      hash: "#metric=brands&locality=51177",
      setup: async (page) => {
        await scrollToMap(page);
        const box = await page.locator("#map").boundingBox();
        if (!box) throw new Error("map bounding box missing");
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await page.waitForFunction(
          () =>
            document
              .querySelector("#block-card h3")
              ?.textContent?.startsWith("Census block"),
          null,
          { timeout: 10000 },
        );
        await page.waitForTimeout(400);
      },
    },
  ];
  const manifest = { generated: "scripts/capture-screenshots.mjs", shots: [] };
  for (const shot of shots) {
    manifest.shots.push(await capture(browser, origin, shot));
  }
  writeFileSync(join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  await runAxe(browser, origin);
  console.log("screenshots and axe done");
} finally {
  await browser.close();
  server.close();
}
