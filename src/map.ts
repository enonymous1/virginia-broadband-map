/**
 * MapLibre GL JS map over the same-origin PMTiles archive. Zero external
 * runtime calls: tiles, data JSON, and downloads are all same-origin,
 * and there is no basemap beyond locality outlines and HTML labels.
 * Locality shading carries the state view below zoom 9, where a census
 * block is sub-pixel; blocks render from zoom 9. The legend states the
 * level in words for the current zoom.
 */

import * as maplibregl from "maplibre-gl";
import type {
  ExpressionSpecification,
  Map as MapLibreMap,
} from "maplibre-gl";
import { Protocol } from "pmtiles";
import {
  labelMinZoom,
  PALETTE,
  VERSION,
  type Locality,
  type MetricId,
} from "./lib";

export interface BlockProperties {
  geoid: string;
  locality_fips: string;
  locality_name: string;
  locations_total: number;
  locations_wired_100_20: number;
  share_wired_100_20?: number;
  wired_brand_count: number;
  wired_brands?: string;
  brand_detail?: string;
  has_fiber: number;
  has_cable: number;
  has_copper: number;
  tech_class: string;
  top_brand?: string;
  max_advertised_down_mbps?: number;
  max_advertised_up_mbps?: number;
}

const VIRGINIA_BOUNDS: [[number, number], [number, number]] = [
  [-84.3, 36.3],
  [-74.7, 39.7],
];

function blockColor(metric: MetricId): ExpressionSpecification {
  const noLocations: ExpressionSpecification = [
    "==",
    ["get", "locations_total"],
    0,
  ];
  switch (metric) {
    case "brands":
      return [
        "case",
        noLocations,
        PALETTE.noLocations,
        ["==", ["get", "wired_brand_count"], 0],
        PALETTE.noClaim,
        ["==", ["get", "wired_brand_count"], 1],
        PALETTE.one,
        ["==", ["get", "wired_brand_count"], 2],
        PALETTE.two,
        PALETTE.threePlus,
      ] as ExpressionSpecification;
    case "fiber":
      return [
        "case",
        noLocations,
        PALETTE.noLocations,
        ["==", ["get", "has_fiber"], 1],
        PALETTE.fiber,
        PALETTE.partial,
      ] as ExpressionSpecification;
    case "tech":
      return [
        "match",
        ["get", "tech_class"],
        "fiber_and_cable",
        PALETTE.threePlus,
        "fiber_only",
        PALETTE.fiber,
        "cable_only",
        PALETTE.cableOnly,
        "copper_only",
        PALETTE.copperOnly,
        "no_locations",
        PALETTE.noLocations,
        PALETTE.noClaim,
      ] as ExpressionSpecification;
    case "share":
      return [
        "case",
        noLocations,
        PALETTE.noLocations,
        ["==", ["coalesce", ["get", "share_wired_100_20"], 0], 0],
        PALETTE.noClaim,
        ["<", ["get", "share_wired_100_20"], 0.5],
        PALETTE.partial,
        ["<", ["get", "share_wired_100_20"], 1],
        PALETTE.one,
        PALETTE.threePlus,
      ] as ExpressionSpecification;
  }
}

function localityColor(metric: MetricId): ExpressionSpecification {
  switch (metric) {
    case "brands":
      return [
        "step",
        ["get", "share_blocks_single_brand"],
        PALETTE.threePlus,
        0.25,
        PALETTE.two,
        0.5,
        PALETTE.one,
        0.75,
        PALETTE.partial,
      ] as ExpressionSpecification;
    case "fiber":
      return [
        "step",
        ["get", "share_blocks_fiber"],
        PALETTE.partial,
        0.25,
        PALETTE.one,
        0.5,
        PALETTE.fiber,
        0.75,
        PALETTE.threePlus,
      ] as ExpressionSpecification;
    case "tech":
      return [
        "step",
        ["get", "share_blocks_fiber_and_cable"],
        PALETTE.cableOnly,
        0.25,
        PALETTE.one,
        0.5,
        PALETTE.fiber,
        0.75,
        PALETTE.threePlus,
      ] as ExpressionSpecification;
    case "share":
      return [
        "step",
        ["get", "share_locations_wired_100_20"],
        PALETTE.noClaim,
        0.5,
        PALETTE.partial,
        0.8,
        PALETTE.one,
        0.95,
        PALETTE.two,
        0.995,
        PALETTE.threePlus,
      ] as ExpressionSpecification;
  }
}

export class BroadbandMap {
  readonly map: MapLibreMap;
  private markers: { locality: Locality; marker: maplibregl.Marker }[] = [];
  private ready = false;

  constructor(
    container: string,
    localities: Locality[],
    onBlock: (block: BlockProperties) => void,
    onZoom: (zoom: number) => void,
  ) {
    maplibregl.setWorkerUrl(
      `${import.meta.env.BASE_URL}assets/maplibre-gl-worker.mjs?v=${VERSION}`,
    );
    const protocol = new Protocol();
    maplibregl.addProtocol("pmtiles", protocol.tile);
    const tilesUrl = `pmtiles://${new URL(
      `tiles/virginia.pmtiles?v=${VERSION}`,
      document.baseURI,
    ).href}`;
    this.map = new maplibregl.Map({
      container,
      style: {
        version: 8,
        sources: {
          virginia: { type: "vector", url: tilesUrl },
        },
        layers: [
          {
            id: "background",
            type: "background",
            paint: { "background-color": "#eef2f5" },
          },
          {
            id: "locality-fill",
            type: "fill",
            source: "virginia",
            "source-layer": "localities",
            maxzoom: 9,
            paint: {
              "fill-color": localityColor("brands"),
              "fill-opacity": 0.82,
            },
          },
          {
            id: "blocks-fill",
            type: "fill",
            source: "virginia",
            "source-layer": "blocks",
            minzoom: 9,
            paint: {
              "fill-color": blockColor("brands"),
              "fill-opacity": [
                "case",
                ["==", ["get", "locations_total"], 0],
                0.35,
                0.88,
              ],
            },
          },
          {
            id: "provider-footprint",
            type: "fill",
            source: "virginia",
            "source-layer": "blocks",
            minzoom: 9,
            filter: ["==", ["get", "geoid"], ""],
            paint: { "fill-color": "#ffcf3f", "fill-opacity": 0.55 },
          },
          {
            id: "provider-localities",
            type: "fill",
            source: "virginia",
            "source-layer": "localities",
            maxzoom: 9,
            filter: ["==", ["get", "fips"], ""],
            paint: { "fill-color": "#ffcf3f", "fill-opacity": 0.35 },
          },
          {
            id: "blocks-outline",
            type: "line",
            source: "virginia",
            "source-layer": "blocks",
            minzoom: 11,
            paint: {
              "line-color": "rgba(2,48,71,0.35)",
              "line-width": 0.4,
            },
          },
          {
            id: "locality-outline",
            type: "line",
            source: "virginia",
            "source-layer": "localities",
            paint: {
              "line-color": "rgba(2,48,71,0.65)",
              "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.7, 10, 1.4],
            },
          },
          {
            id: "locality-highlight",
            type: "line",
            source: "virginia",
            "source-layer": "localities",
            filter: ["==", ["get", "fips"], ""],
            paint: { "line-color": "#ffcf3f", "line-width": 3 },
          },
          {
            id: "selected-block",
            type: "line",
            source: "virginia",
            "source-layer": "blocks",
            minzoom: 9,
            filter: ["==", ["get", "geoid"], ""],
            paint: { "line-color": "#111111", "line-width": 2.5 },
          },
        ],
      },
      bounds: VIRGINIA_BOUNDS,
      fitBoundsOptions: { padding: 24 },
      minZoom: 5,
      maxZoom: 14,
      attributionControl: {
        compact: true,
        customAttribution:
          "FCC BDC via CORI mirror; Census TIGER/Line 2020 (public domain)",
      },
    });
    this.map.addControl(new maplibregl.NavigationControl(), "top-right");
    this.map.addControl(
      new maplibregl.ScaleControl({ unit: "imperial" }),
      "bottom-left",
    );
    this.map.on("load", () => {
      this.ready = true;
      this.updateLabels();
    });
    this.map.on("zoom", () => {
      onZoom(this.map.getZoom());
      this.updateLabels();
    });
    this.map.on("click", "blocks-fill", (event) => {
      const feature = event.features?.[0];
      if (feature) onBlock(feature.properties as unknown as BlockProperties);
    });
    this.map.on("mouseenter", "blocks-fill", () => {
      this.map.getCanvas().style.cursor = "pointer";
    });
    this.map.on("mouseleave", "blocks-fill", () => {
      this.map.getCanvas().style.cursor = "";
    });
    for (const locality of localities) {
      if (!locality.center) continue;
      const element = document.createElement("div");
      element.className = "locality-label";
      element.textContent = locality.name.replace(/ (County|City)$/, "");
      const marker = new maplibregl.Marker({ element })
        .setLngLat(locality.center)
        .addTo(this.map);
      this.markers.push({ locality, marker });
    }
  }

  private updateLabels(): void {
    const zoom = this.map.getZoom();
    for (const { locality, marker } of this.markers) {
      marker.getElement().style.display =
        zoom >= labelMinZoom(locality) ? "" : "none";
    }
  }

  setTheme(dark: boolean): void {
    if (!this.ready) {
      this.map.once("load", () => this.setTheme(dark));
      return;
    }
    this.map.setPaintProperty(
      "background",
      "background-color",
      dark ? "#0d1620" : "#eef2f5",
    );
    this.map.setPaintProperty(
      "locality-outline",
      "line-color",
      dark ? "rgba(200,225,245,0.55)" : "rgba(2,48,71,0.65)",
    );
  }

  setMetric(metric: MetricId): void {
    const apply = () => {
      this.map.setPaintProperty("blocks-fill", "fill-color", blockColor(metric));
      this.map.setPaintProperty(
        "locality-fill",
        "fill-color",
        localityColor(metric),
      );
    };
    if (this.ready) apply();
    else this.map.once("load", apply);
  }

  highlightLocality(fips: string | null): void {
    const apply = () =>
      this.map.setFilter("locality-highlight", [
        "==",
        ["get", "fips"],
        fips ?? "",
      ]);
    if (this.ready) apply();
    else this.map.once("load", apply);
  }

  highlightProvider(brand: string | null, localityFips: string[]): void {
    const apply = () => {
      this.map.setFilter(
        "provider-footprint",
        brand
          ? ([
              "!=",
              ["index-of", `|${brand}|`, ["concat", "|", ["coalesce", ["get", "wired_brands"], ""], "|"]],
              -1,
            ] as ExpressionSpecification)
          : ["==", ["get", "geoid"], ""],
      );
      this.map.setFilter(
        "provider-localities",
        localityFips.length
          ? (["in", ["get", "fips"], ["literal", localityFips]] as ExpressionSpecification)
          : ["==", ["get", "fips"], ""],
      );
    };
    if (this.ready) apply();
    else this.map.once("load", apply);
  }

  selectBlock(geoid: string | null): void {
    const apply = () =>
      this.map.setFilter("selected-block", ["==", ["get", "geoid"], geoid ?? ""]);
    if (this.ready) apply();
    else this.map.once("load", apply);
  }

  flyToLocality(locality: Locality): void {
    if (locality.bbox) {
      this.map.fitBounds(
        [
          [locality.bbox[0], locality.bbox[1]],
          [locality.bbox[2], locality.bbox[3]],
        ],
        { padding: 40, maxZoom: 11 },
      );
    }
  }

  /** Find a block feature in loaded tiles, zooming to its locality first. */
  async findBlock(geoid: string): Promise<BlockProperties | null> {
    const query = () =>
      this.map.querySourceFeatures("virginia", {
        sourceLayer: "blocks",
        filter: ["==", ["get", "geoid"], geoid],
      })[0];
    const feature = query();
    return feature
      ? (feature.properties as unknown as BlockProperties)
      : null;
  }
}
