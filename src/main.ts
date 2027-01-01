import "maplibre-gl/dist/maplibre-gl.css";
import "./styles.css";
import {
  buildDeepLink,
  compareLocalities,
  formatCount,
  formatShare,
  formatTier,
  isBlockGeoid,
  METRICS,
  metricById,
  parseBrandDetail,
  parseDeepLink,
  techClassLabel,
  VERSION,
  VINTAGE_LABEL,
  type DeepLinkState,
  type Locality,
  type MetricId,
  type Provider,
} from "./lib";
import { BroadbandMap, type BlockProperties } from "./map";
import { initTheme, resolvedTheme } from "./theme";

const state: DeepLinkState = parseDeepLink(window.location.hash);
let localities: Locality[] = [];
let providers: Provider[] = [];
let broadbandMap: BroadbandMap | null = null;
let blockIndex: { geoids: string[]; lon: number[]; lat: number[] } | null = null;

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`missing element #${id}`);
  return found as T;
}

function setStatus(message: string): void {
  element("search-status").textContent = message;
}

function syncDeepLink(): void {
  history.replaceState(null, "", buildDeepLink(state));
}

function renderLegend(zoom: number): void {
  const metric = metricById(state.metric);
  element("legend-title").textContent =
    zoom >= 9 ? metric.blockLegendTitle : metric.localityLegendTitle;
  const list = element<HTMLUListElement>("legend-items");
  list.innerHTML = "";
  for (const item of zoom >= 9 ? metric.legend : metric.localityLegend) {
    const row = document.createElement("li");
    const swatch = document.createElement("span");
    swatch.className = "swatch";
    swatch.style.background = item.color;
    row.append(swatch, document.createTextNode(item.label));
    list.append(row);
  }
}

function renderMetricOptions(): void {
  const wrap = element("metric-options");
  wrap.innerHTML = "";
  for (const metric of METRICS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "metric-option";
    button.textContent = metric.label;
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", String(metric.id === state.metric));
    button.addEventListener("click", () => {
      state.metric = metric.id as MetricId;
      renderMetricOptions();
      broadbandMap?.setMetric(state.metric);
      renderLegend(broadbandMap?.map.getZoom() ?? 6);
      syncDeepLink();
    });
    wrap.append(button);
  }
}

function renderBlockCard(block: BlockProperties): void {
  state.block = block.geoid;
  state.locality = block.locality_fips;
  broadbandMap?.selectBlock(block.geoid);
  broadbandMap?.highlightLocality(block.locality_fips);
  syncDeepLink();
  const claims = parseBrandDetail(block.brand_detail);
  const card = element("block-card");
  const share =
    block.locations_total > 0
      ? block.locations_wired_100_20 / block.locations_total
      : null;
  const claimItems = claims.length
    ? claims
        .map(
          (claim) => `<li>
            <span class="claim-brand">${escapeHtml(claim.brand)}</span>
            <div class="claim-meta">${escapeHtml(claim.technology)} · ${formatTier(
              claim.downMbps,
              claim.upMbps,
            )}</div>
          </li>`,
        )
        .join("")
    : "<li>No wired brand claims 100/20 service in this block.</li>";
  card.innerHTML = `
    <h3>Census block ${escapeHtml(block.geoid)}</h3>
    <dl>
      <dt>Locality</dt><dd>${escapeHtml(block.locality_name)}</dd>
      <dt>Locations</dt><dd>${formatCount(block.locations_total)}</dd>
      <dt>With wired 100/20 claim</dt>
      <dd>${formatCount(block.locations_wired_100_20)} (${formatShare(share)})</dd>
      <dt>Wired brands</dt><dd>${block.wired_brand_count} owner-grouped</dd>
      <dt>Technology mix</dt><dd>${techClassLabel(block.tech_class)}</dd>
      ${
        block.top_brand
          ? `<dt>Top brand by reach</dt><dd>${escapeHtml(block.top_brand)}</dd>`
          : ""
      }
    </dl>
    <h4>Brands claiming wired 100/20</h4>
    <ul class="claim-list">${claimItems}</ul>
    <p class="card-note">
      Vintage ${VINTAGE_LABEL}. Tiers are maximum advertised speeds.
      Reach is locations with a claim, not subscribers, and a block claim
      does not promise service at any single address.
    </p>`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function selectLocality(locality: Locality, fly = true): void {
  state.locality = locality.fips;
  state.block = null;
  broadbandMap?.highlightLocality(locality.fips);
  broadbandMap?.selectBlock(null);
  if (fly) broadbandMap?.flyToLocality(locality);
  syncDeepLink();
  setStatus(
    `${locality.name}: ${formatCount(locality.blocks_with_locations)} blocks with locations, ` +
      `${formatShare(locality.share_blocks_single_brand)} single-brand blocks, ` +
      `${formatShare(locality.share_locations_wired_100_20)} of locations with a wired 100/20 claim. ` +
      `Click a block for detail.`,
  );
}

function selectProvider(provider: Provider | null): void {
  const card = element("provider-card");
  if (!provider) {
    state.provider = null;
    card.hidden = true;
    card.innerHTML = "";
    broadbandMap?.highlightProvider(null, []);
    syncDeepLink();
    return;
  }
  state.provider = provider.brand;
  broadbandMap?.highlightProvider(
    provider.brand,
    provider.locality_fips ? provider.locality_fips.split("|") : [],
  );
  card.hidden = false;
  card.innerHTML = `
    <p><strong>${escapeHtml(provider.brand)}</strong> footprint highlighted in yellow.
    Wired technology: ${escapeHtml(provider.technologies.replaceAll("|", ", "))}.</p>
    <p>Reach: ${formatCount(provider.locations_reached)} locations in
    ${formatCount(provider.blocks_reached)} blocks across
    ${provider.localities_reached} localities. Maximum advertised tier
    ${formatTier(provider.max_advertised_down_mbps, provider.max_advertised_up_mbps)}.
    Reach is not subscribers. Vintage ${VINTAGE_LABEL}.</p>
    <p><button type="button" id="provider-clear">Clear footprint</button></p>`;
  element("provider-clear").addEventListener("click", () => {
    element<HTMLInputElement>("provider-search").value = "";
    selectProvider(null);
    setStatus("Provider footprint cleared.");
  });
  syncDeepLink();
  setStatus(
    `${provider.brand} footprint highlighted. Zoom in to see claimed blocks; ` +
      `locality shading below zoom 9 marks localities with at least one claimed block.`,
  );
}

async function loadBlockIndex(): Promise<typeof blockIndex> {
  if (blockIndex) return blockIndex;
  const response = await fetch(`tiles/block-index.json.gz?v=${VERSION}`);
  if (!response.ok || !response.body) {
    throw new Error("block index unavailable; tiles may not be built yet");
  }
  const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
  blockIndex = (await new Response(stream).json()) as typeof blockIndex;
  return blockIndex;
}

async function findBlockByGeoid(geoid: string): Promise<void> {
  if (!isBlockGeoid(geoid)) {
    setStatus("Enter a 15-digit census block GEOID, for example 511770101001000.");
    return;
  }
  setStatus(`Finding block ${geoid}...`);
  try {
    const index = await loadBlockIndex();
    if (!index) throw new Error("block index unavailable");
    const position = index.geoids.indexOf(geoid);
    if (position < 0) {
      setStatus(`Block ${geoid} is not a Virginia 2020 census block in this dataset.`);
      return;
    }
    const center: [number, number] = [index.lon[position], index.lat[position]];
    broadbandMap?.map.flyTo({ center, zoom: 13 });
    broadbandMap?.selectBlock(geoid);
    // Wait for tiles at the target, then read the feature properties.
    await new Promise<void>((resolve) => {
      const map = broadbandMap?.map;
      if (!map) return resolve();
      const done = () => resolve();
      map.once("idle", done);
      window.setTimeout(done, 4000);
    });
    const block = await broadbandMap?.findBlock(geoid);
    if (block) {
      renderBlockCard(block);
      setStatus(`Block ${geoid} in ${block.locality_name}.`);
    } else {
      state.block = geoid;
      syncDeepLink();
      setStatus(
        `Zoomed to block ${geoid}. Click the highlighted block for its card ` +
          `if the tile feature has not loaded yet.`,
      );
    }
  } catch (error) {
    setStatus(
      `Block lookup failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function renderCompare(): void {
  const aSelect = element<HTMLSelectElement>("compare-a");
  const bSelect = element<HTMLSelectElement>("compare-b");
  const a = localities.find((item) => item.fips === aSelect.value);
  const b = localities.find((item) => item.fips === bSelect.value);
  if (!a || !b) return;
  element("compare-a-name").textContent = a.name;
  element("compare-b-name").textContent = b.name;
  const body = element<HTMLTableElement>("compare-table").querySelector("tbody");
  if (!body) return;
  body.innerHTML = compareLocalities(a, b)
    .map(
      (row) =>
        `<tr><td>${row.label}</td><td>${row.a}</td><td>${row.b}</td></tr>`,
    )
    .join("");
}

function fillSearchLists(): void {
  const localityList = element<HTMLDataListElement>("locality-list");
  for (const locality of localities) {
    const option = document.createElement("option");
    option.value = locality.name;
    localityList.append(option);
  }
  const providerList = element<HTMLDataListElement>("provider-list");
  for (const provider of providers) {
    const option = document.createElement("option");
    option.value = provider.brand;
    providerList.append(option);
  }
  for (const id of ["compare-a", "compare-b"]) {
    const select = element<HTMLSelectElement>(id);
    for (const locality of localities) {
      const option = document.createElement("option");
      option.value = locality.fips;
      option.textContent = locality.name;
      select.append(option);
    }
    select.addEventListener("change", renderCompare);
  }
  const spotsylvania = localities.find((item) => item.name === "Spotsylvania County");
  const arlington = localities.find((item) => item.name === "Arlington County");
  if (spotsylvania) element<HTMLSelectElement>("compare-a").value = spotsylvania.fips;
  if (arlington) element<HTMLSelectElement>("compare-b").value = arlington.fips;
  renderCompare();
}

function wireSearch(): void {
  const localityInput = element<HTMLInputElement>("locality-search");
  localityInput.addEventListener("change", () => {
    const locality = localities.find(
      (item) => item.name.toLowerCase() === localityInput.value.trim().toLowerCase(),
    );
    if (locality) selectLocality(locality);
    else if (localityInput.value.trim()) {
      setStatus(`No locality named "${localityInput.value.trim()}". Pick from the list.`);
    }
  });
  const providerInput = element<HTMLInputElement>("provider-search");
  providerInput.addEventListener("change", () => {
    const provider = providers.find(
      (item) => item.brand.toLowerCase() === providerInput.value.trim().toLowerCase(),
    );
    if (provider) selectProvider(provider);
    else if (providerInput.value.trim()) {
      setStatus(
        `No wired 100/20 brand named "${providerInput.value.trim()}". Pick from the list.`,
      );
    }
  });
  const geoidInput = element<HTMLInputElement>("geoid-search");
  element("geoid-go").addEventListener("click", () => {
    void findBlockByGeoid(geoidInput.value.trim());
  });
  geoidInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") void findBlockByGeoid(geoidInput.value.trim());
  });
}

async function loadJson<T>(path: string): Promise<T> {
  const response = await fetch(`${path}?v=${VERSION}`);
  if (!response.ok) throw new Error(`failed to load ${path}: ${response.status}`);
  return (await response.json()) as T;
}

async function init(): Promise<void> {
  const mode = initTheme((nextMode) => {
    broadbandMap?.setTheme(resolvedTheme(nextMode) === "dark");
  });
  renderMetricOptions();
  renderLegend(6);
  const [localityPayload, providerPayload] = await Promise.all([
    loadJson<{ localities: Locality[] }>("data/localities.json"),
    loadJson<{ providers: Provider[] }>("data/providers.json"),
  ]);
  localities = localityPayload.localities;
  providers = providerPayload.providers;
  fillSearchLists();
  wireSearch();
  broadbandMap = new BroadbandMap(
    "map",
    localities,
    renderBlockCard,
    (zoom) => renderLegend(zoom),
  );
  broadbandMap.setTheme(resolvedTheme(mode) === "dark");
  // Exposed for screenshot and axe automation to await tile loading.
  (window as unknown as { __virginiaBroadbandMap?: BroadbandMap }).__virginiaBroadbandMap =
    broadbandMap;
  broadbandMap.setMetric(state.metric);
  if (state.locality) {
    const locality = localities.find((item) => item.fips === state.locality);
    if (locality) {
      element<HTMLInputElement>("locality-search").value = locality.name;
      selectLocality(locality);
    }
  }
  if (state.provider) {
    const provider = providers.find((item) => item.brand === state.provider);
    if (provider) {
      element<HTMLInputElement>("provider-search").value = provider.brand;
      selectProvider(provider);
    }
  }
  if (state.block) {
    element<HTMLInputElement>("geoid-search").value = state.block;
    void findBlockByGeoid(state.block);
  }
}

void init().catch((error: unknown) => {
  setStatus(
    `Map data failed to load: ${error instanceof Error ? error.message : String(error)}`,
  );
});
