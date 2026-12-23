import type { BBox } from "./mesh";

/** 12/22 점검 S1 1단계: a quick static check of one body (POST /documents/{id}/cae/studies, then
 * /cae/studies/{id}/solve). Faces are the body's bounding-box sides, sent as the solver's axis-plane
 * selector {axis, value} (core/cae/mesh.py select_face_nodes), so no face picking is needed. */
export type Side = "X-" | "X+" | "Y-" | "Y+" | "Z-" | "Z+";
export const SIDES: { side: Side; label: string }[] = [
  { side: "X-", label: "왼쪽 (X−)" },
  { side: "X+", label: "오른쪽 (X+)" },
  { side: "Y-", label: "앞 (Y−)" },
  { side: "Y+", label: "뒤 (Y+)" },
  { side: "Z-", label: "아래 (Z−)" },
  { side: "Z+", label: "위 (Z+)" },
];
export const AXES = ["x", "y", "z"] as const;
export type Axis = (typeof AXES)[number];

export function sideRef(b: BBox, side: Side): { axis: Axis; value: number } {
  const i = "XYZ".indexOf(side[0]);
  return { axis: AXES[i], value: side[1] === "-" ? b.min[i] : b.max[i] };
}

/** A mesh size that keeps a small body detailed and a big one solvable: a tenth of the largest
 * side, 1 to 50 mm (the API allows up to 500). */
export function defaultMesh(b: BBox): number {
  const big = Math.max(...[0, 1, 2].map((i) => b.max[i] - b.min[i]));
  return Math.round(Math.min(50, Math.max(1, big / 10)) * 10) / 10;
}

export type Steel = { material_code: string; youngs_modulus_mpa: number; poissons_ratio: number; yield_strength_mpa: number; density_kg_m3: number };
export const MATERIALS: Steel[] = [
  { material_code: "SS400", youngs_modulus_mpa: 206000, poissons_ratio: 0.3, yield_strength_mpa: 245, density_kg_m3: 7850 },
  { material_code: "SUS304", youngs_modulus_mpa: 193000, poissons_ratio: 0.29, yield_strength_mpa: 205, density_kg_m3: 7930 },
  { material_code: "AL6061", youngs_modulus_mpa: 68900, poissons_ratio: 0.33, yield_strength_mpa: 276, density_kg_m3: 2700 },
];

export type QuickInput = { featureId: number; bbox: BBox; fixed: Side; loaded: Side; forceN: number; dir: Axis; sign: 1 | -1; material: Steel; meshMm: number };

/** What is wrong with the input, in words, or null when it can be sent. */
export function quickProblem(q: QuickInput): string | null {
  if (q.fixed === q.loaded) return "고정면과 하중면은 달라야 합니다";
  if (!(Number.isFinite(q.forceN) && q.forceN > 0 && q.forceN <= 1e7)) return "하중은 0보다 크고 10,000,000 N 이하여야 합니다";
  if (!(Number.isFinite(q.meshMm) && q.meshMm > 0 && q.meshMm <= 500)) return "요소 크기는 0보다 크고 500 mm 이하여야 합니다";
  if ([0, 1, 2].some((i) => !(q.bbox.max[i] > q.bbox.min[i]))) return "형상 크기를 읽지 못했습니다";
  return null;
}

/** The POST /documents/{id}/cae/studies body (routes_cae.CaeStudyCreateIn). */
export function studyBody(q: QuickInput) {
  const v: [number, number, number] = [0, 0, 0];
  v[AXES.indexOf(q.dir)] = q.sign * q.forceN;
  return {
    feature_id: q.featureId,
    analysis_type: "STATIC" as const,
    ...q.material,
    mesh_size_mm: q.meshMm,
    restraints: [sideRef(q.bbox, q.fixed)],
    loads: [{ type: "FORCE", face_ref: sideRef(q.bbox, q.loaded), vector_n: v }],
  };
}

/** Pass/fail in words for the minimum safety factor (yield / von Mises). */
export function verdict(minSafety: number | null): { ok: boolean; text: string } | null {
  if (minSafety === null || !Number.isFinite(minSafety)) return null;
  if (minSafety >= 2) return { ok: true, text: "여유 있음 (안전율 2 이상)" };
  if (minSafety >= 1) return { ok: true, text: "항복 전이지만 여유가 적음 (안전율 1~2)" };
  return { ok: false, text: "항복 응력을 넘음 (안전율 1 미만): 형상·재질·하중을 다시 보세요" };
}

// 12/23 구조 해석 이력: past studies of this body (GET /documents/{id}/cae/studies?feature_id=)
export type PastStudy = {
  study_id: number;
  status: string;
  created_at: string;
  material_code: string;
  restraints: { axis?: string; value?: number }[];
  loads: { face_ref?: { axis?: string; value?: number }; vector_n?: number[] }[];
  node_count: number | null;
  element_count: number | null;
  max_disp_mm: number | null;
  max_von_mises_mpa: number | null;
  min_safety_factor: number | null;
};

/** The box side an axis-plane selector stands for, in words, or the plane itself when it is not
 * a side of the body as it is now (the body may have changed since the study). */
export function sideLabel(ref: { axis?: string; value?: number } | undefined, b: BBox): string {
  if (!ref || typeof ref.axis !== "string" || typeof ref.value !== "number") return "-";
  const tol = 1e-6 * Math.max(1, ...[0, 1, 2].map((i) => Math.abs(b.max[i] - b.min[i])));
  const hit = SIDES.find(({ side }) => {
    const r = sideRef(b, side);
    return r.axis === ref.axis && Math.abs(r.value - (ref.value as number)) <= tol;
  });
  return hit ? hit.label : `${ref.axis.toUpperCase()}=${ref.value}`;
}

/** One line for a past study: when, what was fixed and pushed, how hard, and the result. */
export function historyLine(s: PastStudy, b: BBox): string {
  const when = new Date(s.created_at).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const load = s.loads[0];
  const n = Math.hypot(...(load?.vector_n ?? [0]));
  const base = `${when} · ${s.material_code} · 고정 ${sideLabel(s.restraints[0], b)} · 하중 ${sideLabel(load?.face_ref, b)} ${Math.round(n).toLocaleString("ko-KR")} N`;
  if (s.status !== "SOLVED") return `${base} · ${s.status === "FAILED" ? "실패" : "풀지 않음"}`;
  return `${base} · 안전율 ${s.min_safety_factor === null ? "-" : s.min_safety_factor.toLocaleString("ko-KR", { maximumFractionDigits: 2 })}`;
}
