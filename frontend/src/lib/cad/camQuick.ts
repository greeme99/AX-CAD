// 12/22 점검 S1 다음 단계(CAM): pure helpers for the quick 2.5D machining panel on the 3D model page.
// The server recognises vertical holes and flat-floor pockets in the selected body; these helpers
// group them into operations with a tool each, so a toolpath and G-code come out in a few clicks.

export type CamTool = { tool_code: string; tool_type: string; diameter_mm: number; spindle_rpm: number; feed_xy_mm_min: number };
export type RecHole = { x: number; y: number; diameter_mm: number; depth_mm: number; z_top: number; through: boolean };
export type RecPocket = { loop: [number, number][]; depth_mm: number; z_top: number; area_mm2: number };
export type Recognized = { z_min: number; z_max: number; holes: RecHole[]; pockets: RecPocket[] };
export type OpIn = { op_type: "DRILL" | "POCKET" | "CONTOUR"; tool_code: string; params: Record<string, unknown> };

/** Holes of one diameter and top height, drilled together to the deepest of them. */
export type HoleGroup = { key: string; diameter_mm: number; z_top: number; depth_mm: number; points: [number, number][] };

export const POSTS = [
  { post_target: "FANUC_MILL", label: "FANUC (밀링)" },
  { post_target: "SIEMENS_840D", label: "SIEMENS 840D" },
  { post_target: "HEIDENHAIN_TNC", label: "HEIDENHAIN TNC" },
] as const;
export type Post = (typeof POSTS)[number]["post_target"];

const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function groupHoles(holes: RecHole[]): HoleGroup[] {
  const map = new Map<string, HoleGroup>();
  for (const h of holes) {
    const key = `${r3(h.diameter_mm)}@${r3(h.z_top)}`;
    const g = map.get(key) ?? { key, diameter_mm: r3(h.diameter_mm), z_top: r3(h.z_top), depth_mm: 0, points: [] };
    g.depth_mm = Math.max(g.depth_mm, r3(h.depth_mm));
    g.points.push([h.x, h.y]);
    map.set(key, g);
  }
  return [...map.values()].sort((a, b) => a.diameter_mm - b.diameter_mm || b.z_top - a.z_top);
}

export const drills = (tools: CamTool[]) => tools.filter((t) => t.tool_type === "DRILL");
export const endmills = (tools: CamTool[]) => tools.filter((t) => t.tool_type.startsWith("ENDMILL"));

/** The drill closest in diameter; `exact` is false when it is more than 0.05 mm off the hole. */
export function pickDrill(tools: CamTool[], diameter: number): { tool: CamTool | null; exact: boolean } {
  const best = [...drills(tools)].sort((a, b) => Math.abs(a.diameter_mm - diameter) - Math.abs(b.diameter_mm - diameter))[0] ?? null;
  return { tool: best, exact: !!best && Math.abs(best.diameter_mm - diameter) <= 0.05 };
}

/** The smallest flat end mill: it fits the most pockets; a bigger one is the user's choice. */
export function pickEndmill(tools: CamTool[]): CamTool | null {
  return [...endmills(tools)].sort((a, b) => a.diameter_mm - b.diameter_mm)[0] ?? null;
}

export type Plan = {
  holes: { group: HoleGroup; tool: string | null; on: boolean }[];
  pockets: { pocket: RecPocket; on: boolean }[];
  pocketTool: string | null;
  outline: { on: boolean; tool: string | null };
};

export function initialPlan(rec: Recognized, tools: CamTool[]): Plan {
  const em = pickEndmill(tools)?.tool_code ?? null;
  return {
    holes: groupHoles(rec.holes).map((group) => {
      const { tool, exact } = pickDrill(tools, group.diameter_mm);
      return { group, tool: tool?.tool_code ?? null, on: exact };
    }),
    pockets: rec.pockets.map((pocket) => ({ pocket, on: true })),
    pocketTool: em,
    outline: { on: false, tool: em },
  };
}

/** Operations in machining order: drilling, then pockets, then the outer profile last. */
export function planOps(plan: Plan, rec: Recognized, bbox: { min: [number, number, number]; max: [number, number, number] }): OpIn[] {
  const ops: OpIn[] = [];
  for (const h of plan.holes)
    if (h.on && h.tool) ops.push({ op_type: "DRILL", tool_code: h.tool, params: { points: h.group.points, depth_mm: h.group.depth_mm, top_z: h.group.z_top } });
  if (plan.pocketTool)
    for (const p of plan.pockets)
      if (p.on) ops.push({ op_type: "POCKET", tool_code: plan.pocketTool, params: { outer: p.pocket.loop, islands: [], depth_mm: r3(p.pocket.depth_mm), top_z: r3(p.pocket.z_top) } });
  if (plan.outline.on && plan.outline.tool) {
    const [x0, y0] = bbox.min;
    const [x1, y1] = bbox.max;
    ops.push({
      op_type: "CONTOUR",
      tool_code: plan.outline.tool,
      params: { loops: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]], depth_mm: r3(rec.z_max - rec.z_min), top_z: r3(rec.z_max), side: "OUTSIDE" },
    });
  }
  return ops;
}

/** Seconds as "1분 05초" for the cycle time. */
export function cycleText(s: number): string {
  const t = Math.max(0, Math.round(s));
  const m = Math.floor(t / 60);
  return m ? `${m}분 ${String(t % 60).padStart(2, "0")}초` : `${t}초`;
}

/** A program name the posts accept (same rule as the server), like O0001. */
export const programOk = (s: string) => /^[A-Za-z0-9_.-]{1,32}$/.test(s);
