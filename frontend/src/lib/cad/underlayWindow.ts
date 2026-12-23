// 12/23 속도 점검: which window of an underlay page to fetch, and when the one already here will do.
// Pure, with no app imports, so its tests run without the app's path aliases.
import type { ImageWindow } from "../underlayApi";

/** The widest window (pixels) fetched for a zoomed-in page. */
export const WINDOW_PX = 3000;

/** 12/23 속도 점검: the visible box grown by `pad` of its size on each side (within the page), so small
 * pans and zooms stay inside the window already fetched; its width in pixels stays under `maxPx`. */
export function paddedWindow(box: ImageWindow, page: [number, number], pxPerMm: number, pad = 0.5, maxPx = WINDOW_PX): { box: ImageWindow; px: number } {
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  const room = Math.max(0, (maxPx / pxPerMm - w) / 2); // extra mm per side the pixel cap still allows
  const dx = Math.min(w * pad, room);
  const dy = Math.min(h * pad, room * (h / Math.max(w, 1e-9)));
  const out = { x0: Math.max(0, box.x0 - dx), y0: Math.max(0, box.y0 - dy), x1: Math.min(page[0], box.x1 + dx), y1: Math.min(page[1], box.y1 + dy) };
  return { box: out, px: Math.min(maxPx, Math.ceil((out.x1 - out.x0) * pxPerMm)) };
}

/** True when a window already here shows all of `box` at least `reuse` of the wanted sharpness. */
export function windowCovers(have: { box: ImageWindow; px: number }, box: ImageWindow, pxPerMm: number, reuse = 0.8): boolean {
  const e = 1e-6;
  const inside = have.box.x0 <= box.x0 + e && have.box.y0 <= box.y0 + e && have.box.x1 >= box.x1 - e && have.box.y1 >= box.y1 - e;
  const density = have.px / Math.max(have.box.x1 - have.box.x0, 1e-9);
  return inside && density >= Math.min(pxPerMm, WINDOW_PX / Math.max(box.x1 - box.x0, 1e-9)) * reuse;
}
