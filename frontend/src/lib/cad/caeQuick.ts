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
