import type { Geom } from "./geom";
import type { Pt } from "./view";

/** 12/22 점검 S2: the 2D constraint dialog (POST /constraint2d/solve) works on lines, circles, arcs
 * and points of the drawing; these turn the viewer's entities into its input and its answer back. */
export const CONSTRAINT_TYPES = new Set(["LINE", "CIRCLE", "ARC", "POINT"]);
export const CONSTRAINT_MAX = 500; // the API takes at most 500 entities

type Ent = { handle: string; layer: string; geom?: Geom };
export type ConstraintEntity = { handle: string; dxf_type: string; geom: Record<string, unknown> };
export type SolvedEntity = { handle: string; type: string; [k: string]: unknown };

/** Selected, editable entities the solver understands (unsaved new ones included). */
export function constraintInput(selected: Ent[], locked: Set<string>): ConstraintEntity[] {
  return selected.flatMap((e) => {
    const g = e.geom;
    if (!g || !CONSTRAINT_TYPES.has(g.type) || locked.has(e.layer)) return [];
    const { type, ...rest } = g as Geom & Record<string, unknown>;
    return [{ handle: e.handle, dxf_type: type, geom: rest }];
  }).slice(0, CONSTRAINT_MAX);
}

const pt = (v: unknown): v is Pt => Array.isArray(v) && v.length >= 2 && v.slice(0, 2).every((n) => typeof n === "number" && Number.isFinite(n));
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** The solved geometry of one entity, or null when the answer does not fit it (other type, bad numbers). */
export function solvedGeom(g: Geom, s: SolvedEntity): Geom | null {
  if (s.type !== g.type) return null;
  if (g.type === "LINE" && pt(s.start) && pt(s.end)) return { ...g, start: [s.start[0], s.start[1]], end: [s.end[0], s.end[1]] };
  if (g.type === "CIRCLE" && pt(s.center) && num(s.radius) && s.radius > 0) return { ...g, center: [s.center[0], s.center[1]], radius: s.radius };
  if (g.type === "ARC" && pt(s.center) && num(s.radius) && s.radius > 0 && num(s.start_angle) && num(s.end_angle))
    return { ...g, center: [s.center[0], s.center[1]], radius: s.radius, start_angle: s.start_angle, end_angle: s.end_angle };
  if (g.type === "POINT" && pt(s.point)) return { ...g, point: [s.point[0], s.point[1]] };
  return null;
}

/** The entities with the solver's answer applied; only handles that were sent are touched.
 * Returns the count changed so the caller can say so (0 = nothing moved). */
export function applySolved<E extends Ent>(ents: E[], sent: Set<string>, solved: SolvedEntity[]): { next: E[]; changed: number } {
  const by = new Map(solved.map((s) => [s.handle, s]));
  let changed = 0;
  const next = ents.map((e) => {
    const s = sent.has(e.handle) ? by.get(e.handle) : undefined;
    if (!s || !e.geom) return e;
    const g = solvedGeom(e.geom, s);
    if (!g || JSON.stringify(g) === JSON.stringify(e.geom)) return e;
    changed++;
    return { ...e, geom: g };
  });
  return { next, changed };
}

/** OK and REDUNDANT are solved; CONFLICT leaves the drawing as it is. */
export const solvedOk = (status: string) => status === "OK" || status === "REDUNDANT";
