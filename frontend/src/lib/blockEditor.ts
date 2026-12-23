// 12/23 블록 편집기 통합: text fields of the dynamic block editor's actions, read and written.

/** The actions that change a drawn block (the engine's _ACTION_DISPATCH; TEMPLATE_ACTIONS). */
export const ACTION_TYPES: Record<string, string> = { Move: "이동", Scale: "축척", Rotate: "회전", Flip: "반전", Stretch: "신축" };

/** A new action of a type, set to do nothing until its fields are filled. */
export function defaultAction(type: string, trigger: string): Record<string, unknown> {
  const base = { action_type: type, trigger_param: trigger, entities: [] as number[] };
  switch (type) {
    case "Scale":
      return { ...base, base_point: [0, 0], scale_expr: "1" };
    case "Rotate":
      return { ...base, base_point: [0, 0], angle_expr: "0" };
    case "Flip":
      return { ...base, mirror_line: [[0, 0], [0, 1]] };
    case "Stretch":
      return { ...base, stretch_frame: [[0, 0], [10, 0], [10, 10], [0, 10]], distance_x: "0", distance_y: "0" };
    default:
      return { ...base, distance_x: "0", distance_y: "0" };
  }
}

/** "1, 3" as entity numbers; empty means every entity; null when a part is not a whole number ≥ 0. */
export function parseEntities(text: string): number[] | null {
  const parts = text.split(",").map((s) => s.trim()).filter(Boolean);
  const nums = parts.map(Number);
  return nums.every((n) => Number.isInteger(n) && n >= 0) ? nums : null;
}

/** "0,0; 10,0; 10,10" as points; null when a point is not two numbers. */
export function parsePoints(text: string): number[][] | null {
  const pts = text.split(";").map((s) => s.trim()).filter(Boolean).map((p) => p.split(",").map((v) => Number(v.trim())));
  return pts.every((p) => p.length === 2 && p.every(Number.isFinite)) ? pts : null;
}

export const pointsText = (pts: unknown): string => (Array.isArray(pts) ? pts.map((p) => (Array.isArray(p) ? p.join(",") : "")).join("; ") : "");
