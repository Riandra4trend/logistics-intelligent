// Map style resolution.
//  - VITE_MAP_STYLE_URL (default OpenFreeMap "liberty") is used as-is for https style JSON URLs.
//  - The `pmtiles` protocol is registered once, so styles may reference self-hosted
//    `pmtiles://https://…/file.pmtiles` sources.
//  - A style URL that itself starts with `pmtiles://` points at a basemap archive: a minimal
//    built-in vector style is generated for it (Protomaps and OpenMapTiles layer names; no labels).
//  - If the style cannot be loaded at all, BaseMap falls back to FALLBACK_STYLE so data layers still render.
import maplibregl from 'maplibre-gl';
import type { StyleSpecification } from 'maplibre-gl';
import { Protocol } from 'pmtiles';

export const DEFAULT_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

export function getStyleUrl(): string {
  const v = import.meta.env.VITE_MAP_STYLE_URL;
  return typeof v === 'string' && v.trim() ? v.trim() : DEFAULT_STYLE_URL;
}

let pmtilesRegistered = false;

export function ensurePmtilesProtocol(): void {
  if (pmtilesRegistered) return;
  const protocol = new Protocol();
  maplibregl.addProtocol('pmtiles', protocol.tile);
  pmtilesRegistered = true;
}

/** Minimal style for a `pmtiles://` basemap archive. */
export function buildPmtilesStyle(url: string): StyleSpecification {
  const src = 'basemap';
  return {
    version: 8,
    sources: { [src]: { type: 'vector', url, attribution: '© OpenStreetMap contributors' } },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#f1f5f9' } },
      // Protomaps schema
      { id: 'pm-earth', type: 'fill', source: src, 'source-layer': 'earth', paint: { 'fill-color': '#f8fafc' } },
      { id: 'pm-landuse', type: 'fill', source: src, 'source-layer': 'landuse', paint: { 'fill-color': '#e8f0e3', 'fill-opacity': 0.6 } },
      { id: 'pm-water', type: 'fill', source: src, 'source-layer': 'water', paint: { 'fill-color': '#bfdbfe' } },
      { id: 'pm-buildings', type: 'fill', source: src, 'source-layer': 'buildings', minzoom: 14, paint: { 'fill-color': '#e2e8f0' } },
      { id: 'pm-roads', type: 'line', source: src, 'source-layer': 'roads', paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.5, 16, 6] } },
      // OpenMapTiles schema
      { id: 'omt-water', type: 'fill', source: src, 'source-layer': 'water', paint: { 'fill-color': '#bfdbfe' } },
      { id: 'omt-landcover', type: 'fill', source: src, 'source-layer': 'landcover', paint: { 'fill-color': '#e8f0e3', 'fill-opacity': 0.6 } },
      { id: 'omt-building', type: 'fill', source: src, 'source-layer': 'building', minzoom: 14, paint: { 'fill-color': '#e2e8f0' } },
      { id: 'omt-transportation', type: 'line', source: src, 'source-layer': 'transportation', paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.5, 16, 6] } },
    ],
  };
}

/** Used when the configured style cannot be loaded (offline / bad URL): plain background, no glyphs. */
export const FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#e9eef4' } }],
};

export function resolveStyle(): string | StyleSpecification {
  ensurePmtilesProtocol();
  const url = getStyleUrl();
  if (url.startsWith('pmtiles://')) return buildPmtilesStyle(url);
  return url;
}

/** Symbol layers with text need glyphs; the fallback style has none. */
export function styleHasGlyphs(map: maplibregl.Map): boolean {
  try {
    return !!map.getStyle()?.glyphs;
  } catch {
    return false;
  }
}
