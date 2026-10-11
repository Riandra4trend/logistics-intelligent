// DOM ids (scroll-into-view targets) and droppable ids used by the planning board.
export const columnDomId = (routeId: string) => `plan-col-${routeId}`;
export const stopDomId = (stopId: string) => `plan-stop-${stopId}`;
export const columnDroppableId = (routeId: string) => `col:${routeId}`;
export const endDroppableId = (routeId: string) => `end:${routeId}`;

/** Request to bring a route column (and optionally one of its stops) into view. */
export interface ScrollRequest {
  routeId: string;
  stopId?: string | null;
  seq: number;
}
