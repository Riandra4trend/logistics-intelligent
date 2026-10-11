/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** REST base path or absolute URL (default /api/v1). */
  readonly VITE_API_BASE?: string;
  /** MapLibre style URL (default OpenFreeMap liberty); pmtiles:// supported. */
  readonly VITE_MAP_STYLE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
