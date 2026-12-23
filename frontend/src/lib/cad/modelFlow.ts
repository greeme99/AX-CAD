// Pure-TS helpers for the 2D Draft -> 3D Model handoff path, query params, and profile auto-selection.
import type { RenderEntity } from "@/components/cad/CanvasViewport";
import type { Geom } from "./geom";

export type ModelAction = "extrude" | "revolve";

export const PROFILE_GEOM_TYPES = new Set(["LINE", "ARC", "CIRCLE", "LWPOLYLINE"]);

/** Build the /model/<docId> URL carrying the source 2D revision, desired 3D action, and selected handles. */
export function buildSendTo3dModelUrl(
  docId: string,
  revisionId: string | number,
  opts?: { action?: ModelAction; handles?: string[] },
): string {
  const q = new URLSearchParams();
  q.set("from_rev", String(revisionId));
  q.set("action", opts?.action ?? "extrude");
  const cleanHandles = (opts?.handles ?? []).filter((h) => h && !h.startsWith("new-")).slice(0, 200);
  if (cleanHandles.length > 0) q.set("handles", cleanHandles.join(","));
  return `/model/${encodeURIComponent(docId)}?${q.toString()}`;
}

/** Parse 2D->3D handoff query parameters on the 3D Model screen. */
export function parseFrom2dParams(sp: Pick<URLSearchParams, "get">): {
  fromRev: string | null;
  action: ModelAction | null;
  handles: string[];
} {
  const fromRev = sp.get("from_rev")?.trim() || null;
  const rawAction = sp.get("action")?.toLowerCase();
  const action: ModelAction | null = rawAction === "extrude" || rawAction === "revolve" ? rawAction : null;
  const rawHandles = sp.get("handles") ?? "";
  const handles = rawHandles
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^[A-Za-z0-9_-]{1,64}$/.test(s))
    .slice(0, 200);
  return { fromRev, action, handles };
}

/** Ends of a LINE or ARC (DXF angles in degrees, counter-clockwise), or null for other entities. */
function ends(g: Geom | undefined): [number, number][] | null {
  if (g?.type === "LINE") return [[g.start[0], g.start[1]], [g.end[0], g.end[1]]];
  if (g?.type === "ARC") {
    const at = (deg: number): [number, number] => [g.center[0] + g.radius * Math.cos((deg * Math.PI) / 180), g.center[1] + g.radius * Math.sin((deg * Math.PI) / 180)];
    return [at(g.start_angle), at(g.end_angle)];
  }
  return null;
}

/** Select all pickable 2D profile entities: closed circles/polylines, plus lines/arcs whose ends all
 * meet another line or arc (outlines drawn as separate segments, like a gear or a wall ring), leaving
 * loose construction lines out; with neither, every visible line/arc. */
export function pickAllClosedProfiles(entities: RenderEntity[], hiddenLayers: Set<string>): string[] {
  const visible = entities.filter((e) => !!e.geom && PROFILE_GEOM_TYPES.has(e.geom.type) && !hiddenLayers.has(e.layer));
  const closed = visible.filter(
    (e) => e.geom?.type === "CIRCLE" || (e.geom?.type === "LWPOLYLINE" && e.geom.closed),
  );
  // 12/23 Playbook-03: segments of a closed chain count as closed too
  const key = ([x, y]: [number, number]) => `${Math.round(x * 1000)},${Math.round(y * 1000)}`;
  const segs = visible.map((e) => [e, ends(e.geom)] as const).filter((x): x is readonly [RenderEntity, [number, number][]] => x[1] !== null);
  const seen = new Map<string, number>();
  for (const [, pts] of segs) for (const p of pts) seen.set(key(p), (seen.get(key(p)) ?? 0) + 1);
  const chained = segs.filter(([, pts]) => pts.every((p) => (seen.get(key(p)) ?? 0) >= 2)).map(([e]) => e);
  const picked = new Set([...closed, ...chained]);
  const chosen = picked.size > 0 ? visible.filter((e) => picked.has(e)) : visible;
  return chosen.map((e) => e.handle);
}
