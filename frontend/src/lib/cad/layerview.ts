import { ACI_COLORS } from "./edits";
import type { LayerEdit } from "./objmodel";

/** 12/22 점검 S10: a layer row as the viewer shows it (the saved record with this session's changes). */
export type ViewLayer = { name: string; color: string | null; visible: boolean; locked: boolean; aci?: number; linetype?: string; lwt?: number; plot?: boolean; off?: boolean; frozen?: boolean; description?: string };

/** One change per layer: a later change of the same layer overrides the fields it sets. */
export function mergeLayerEdit(pending: LayerEdit[], edit: LayerEdit): LayerEdit[] {
  const i = pending.findIndex((p) => p.name === edit.name);
  if (i < 0) return [...pending, edit];
  return pending.map((p, j) => (j === i ? { ...p, ...edit } : p));
}

/** The saved layers, then the layers made in this session, with the unsaved changes applied, so lock,
 * color and new layers show at once and are saved together with the next save. */
export function viewLayers(saved: ViewLayer[], created: string[], pending: LayerEdit[]): ViewLayer[] {
  const rows: ViewLayer[] = [...saved, ...created.filter((n) => !saved.some((l) => l.name === n)).map((name): ViewLayer => ({ name, color: null, visible: true, locked: false, aci: 7 }))];
  return rows.map((l) => {
    const p = pending.find((o) => o.name === l.name);
    if (!p) return l;
    const known = p.color === undefined ? undefined : ACI_COLORS.find(([a]) => a === p.color);
    return {
      ...l,
      ...(p.locked !== undefined ? { locked: p.locked } : {}),
      ...(p.color !== undefined ? { aci: p.color } : {}),
      ...(known ? { color: known[2] } : {}),
      ...(p.linetype ? { linetype: p.linetype } : {}),
      ...(p.lineweight !== undefined ? { lwt: p.lineweight } : {}),
      ...(p.plot !== undefined ? { plot: p.plot } : {}),
      ...(p.off !== undefined ? { off: p.off } : {}),
      ...(p.frozen !== undefined ? { frozen: p.frozen } : {}),
      ...(p.description !== undefined ? { description: p.description } : {}),
    };
  });
}
