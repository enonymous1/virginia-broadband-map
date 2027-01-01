import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const ROOT = dirname(fileURLToPath(import.meta.url));
const WORKER_SOURCE = join(
  ROOT,
  "node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs",
);

/**
 * MapLibre GL JS v6 loads its worker from a sibling module URL that
 * Vite does not emit on its own. Ship the worker file beside the
 * bundle (same-origin, cache-busted by the ?v= query set in src/map.ts)
 * and serve it in dev from node_modules.
 */
function maplibreWorker(): Plugin {
  return {
    name: "maplibre-worker",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url?.includes("/assets/maplibre-gl-worker.mjs")) {
          response.setHeader("Content-Type", "text/javascript");
          response.end(readFileSync(WORKER_SOURCE));
          return;
        }
        next();
      });
    },
    closeBundle() {
      const assetsDir = join(ROOT, "dist", "assets");
      if (existsSync(join(ROOT, "dist"))) {
        mkdirSync(assetsDir, { recursive: true });
        copyFileSync(WORKER_SOURCE, join(assetsDir, "maplibre-gl-worker.mjs"));
      }
    },
  };
}

// GitHub Pages project site:
// https://enonymous1.github.io/virginia-broadband-map/
// The base must match the repository name or built asset URLs 404.
export default defineConfig({
  base: "/virginia-broadband-map/",
  plugins: [maplibreWorker()],
  build: {
    target: "es2022",
    sourcemap: false,
    // MapLibre GL JS is the bulk of the bundle by design; the budget
    // guard in scripts/check-bundle.mjs states the measured total.
    chunkSizeWarningLimit: 1600,
  },
});
