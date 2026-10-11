// Share of demand covered per isochrone band, computed only from GET /network/coverage data:
// a demand cell counts as covered when its H3 centre lies inside the isochrone (multi)polygon.
import type { CoverageResponse } from '@/api/payloads';
import type { ID } from '@/api/types';
import { pointInPrepared, prepareMultiPolygon, type Pt } from './geo';

export interface CoverageShares {
  /** Sum of the positive demand weights that could be located. */
  totalWeight: number;
  /** site_id → minutes → covered share (0..1); only bands the API returned for that site. */
  bySite: Map<ID, Map<number, number>>;
  /** minutes → share covered by at least one of the sites (0..1). */
  union: Map<number, number>;
}

/** null when there is no usable demand (then no share is shown at all). */
export function computeCoverageShares(
  sites: CoverageResponse['sites'],
  demand: CoverageResponse['demand'],
  minutes: number[],
  cellCenter: (h3: string) => Pt | null,
): CoverageShares | null {
  const cells: { w: number; pt: Pt }[] = [];
  for (const d of demand) {
    if (!Number.isFinite(d.weight) || d.weight <= 0) continue;
    const pt = cellCenter(d.h3);
    if (pt) cells.push({ w: d.weight, pt });
  }
  const totalWeight = cells.reduce((s, c) => s + c.w, 0);
  if (!(totalWeight > 0)) return null;

  const bySite = new Map<ID, Map<number, number>>();
  const covered = new Map<number, Set<number>>();
  for (const site of sites) {
    const perBand = new Map<number, number>();
    for (const iso of site.isochrones ?? []) {
      if (!minutes.includes(iso.minutes) || iso.geometry?.type !== 'MultiPolygon') continue;
      const prepared = prepareMultiPolygon(iso.geometry.coordinates);
      const set = covered.get(iso.minutes) ?? new Set<number>();
      let w = 0;
      cells.forEach((c, i) => {
        if (pointInPrepared(c.pt, prepared)) {
          w += c.w;
          set.add(i);
        }
      });
      covered.set(iso.minutes, set);
      perBand.set(iso.minutes, w / totalWeight);
    }
    bySite.set(site.site_id, perBand);
  }

  const union = new Map<number, number>();
  for (const m of minutes) {
    const set = covered.get(m);
    if (!set) continue;
    let w = 0;
    for (const i of set) w += cells[i].w;
    union.set(m, w / totalWeight);
  }
  return { totalWeight, bySite, union };
}
