// 12/23 Playbook-03 follow-up: extrude a 2D drawing layer by layer in one go (a house: 1F walls,
// 2F slab, 2F walls, roof), each layer with its own length and start height, and cut opening layers
// (doors, windows drawn as closed outlines across a wall) out of an earlier layer's body.
import type { RenderEntity } from "@/components/cad/CanvasViewport";
import { pickAllClosedProfiles, PROFILE_GEOM_TYPES } from "./modelFlow";

export type BatchRow = { layer: string; on: boolean; distance: string; offset: string; cutFrom: string };
export type BatchStep = { layer: string; handles: string[]; distance: number; offset: number; cutFrom: string | null };

/** The visible layers that hold profile entities, in drawing order. */
export function profileLayers(entities: RenderEntity[], hidden: Set<string>): string[] {
  const out: string[] = [];
  for (const e of entities) if (e.geom && PROFILE_GEOM_TYPES.has(e.geom.type) && !hidden.has(e.layer) && !out.includes(e.layer)) out.push(e.layer);
  return out;
}

export const batchRows = (layers: string[]): BatchRow[] => layers.map((layer) => ({ layer, on: false, distance: "", offset: "0", cutFrom: "" }));

/** The steps to run, in row order, or a Korean message naming what is wrong. */
export function batchPlan(rows: BatchRow[], entities: RenderEntity[], hidden: Set<string>, allLayers: string[]): BatchStep[] | string {
  const steps: BatchStep[] = [];
  const bodies = new Set<string>(); // layers made into a body earlier in the list
  for (const r of rows.filter((x) => x.on)) {
    const distance = Number(r.distance);
    const offset = r.offset.trim() === "" ? 0 : Number(r.offset);
    if (!(distance > 0 && distance <= 1e6)) return `${r.layer}: 거리는 0보다 크고 1,000,000 mm 이하입니다.`;
    if (!(Math.abs(offset) <= 1e6)) return `${r.layer}: 시작 높이는 -1,000,000~1,000,000 mm입니다.`;
    if (r.cutFrom && !bodies.has(r.cutFrom)) return `${r.layer}: 빼낼 몸체(${r.cutFrom})는 목록에서 먼저 만드는 레이어여야 합니다.`;
    const only = new Set([...hidden, ...allLayers.filter((l) => l !== r.layer)]);
    const handles = pickAllClosedProfiles(entities, only);
    if (!handles.length) return `${r.layer}: 닫힌 외곽이 없습니다.`;
    steps.push({ layer: r.layer, handles, distance, offset, cutFrom: r.cutFrom || null });
    if (!r.cutFrom) bodies.add(r.layer);
  }
  return steps.length ? steps : "돌출할 레이어를 하나 이상 고르세요.";
}
