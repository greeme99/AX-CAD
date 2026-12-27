import type { BBox, Sig } from "./mesh";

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

export type Steel = { material_code: string; youngs_modulus_mpa: number; poissons_ratio: number; yield_strength_mpa: number; density_kg_m3: number; note?: string };
export const MATERIALS: Steel[] = [
  { material_code: "SS400", youngs_modulus_mpa: 206000, poissons_ratio: 0.3, yield_strength_mpa: 245, density_kg_m3: 7850 },
  { material_code: "SUS304", youngs_modulus_mpa: 193000, poissons_ratio: 0.29, yield_strength_mpa: 205, density_kg_m3: 7930 },
  { material_code: "AL6061", youngs_modulus_mpa: 68900, poissons_ratio: 0.33, yield_strength_mpa: 276, density_kg_m3: 2700 },
  // 12/23 Playbook-03: a small electronics case (PC, ABS) and a building slab (concrete, KDS 14 20 10:
  // Ec = 8,500·∛(fck+4) ≈ 25,800 MPa for fck 24). For concrete the "yield" is fck, so the safety
  // factor is only a rough first look (no cracking or reinforcement).
  { material_code: "PC", youngs_modulus_mpa: 2400, poissons_ratio: 0.37, yield_strength_mpa: 62, density_kg_m3: 1200, note: "폴리카보네이트" },
  { material_code: "ABS", youngs_modulus_mpa: 2200, poissons_ratio: 0.35, yield_strength_mpa: 40, density_kg_m3: 1050, note: "ABS 수지" },
  { material_code: "C24", youngs_modulus_mpa: 25800, poissons_ratio: 0.18, yield_strength_mpa: 24, density_kg_m3: 2400, note: "콘크리트 fck 24, 개략 검토" },
];
export const materialLabel = (m: Steel) => `${m.material_code}${m.note ? ` ${m.note}` : ""} (${m.material_code === "C24" ? "압축강도" : "항복"} ${m.yield_strength_mpa} MPa)`;

// 12/23 Playbook-03: static (a force on one side) or modal (natural frequencies with one side fixed)
export type QuickKind = "STATIC" | "MODAL";
export const MODE_COUNT = 3;

// 12/23: faces picked in the 3D view instead of a box side (sent as their signatures)
export type QuickInput = { featureId: number; bbox: BBox; fixed: Side; loaded: Side; forceN: number; dir: Axis; sign: 1 | -1; material: Steel; meshMm: number; kind?: QuickKind; fixedFaces?: Sig[]; loadedFaces?: Sig[] };
export const MAX_PICKED_FACES = 20; // core/cae/faces.py
const where = (b: BBox, side: Side, faces?: Sig[]) => (faces?.length ? { face_sigs: faces } : sideRef(b, side));

/** What is wrong with the input, in words, or null when it can be sent. */
export function quickProblem(q: QuickInput): string | null {
  const modal = q.kind === "MODAL";
  if ((q.fixedFaces?.length ?? 0) > MAX_PICKED_FACES || (q.loadedFaces?.length ?? 0) > MAX_PICKED_FACES) return `면은 ${MAX_PICKED_FACES}개까지 고를 수 있습니다`;
  if (!modal && !q.fixedFaces?.length && !q.loadedFaces?.length && q.fixed === q.loaded) return "고정면과 하중면은 달라야 합니다";
  if (!modal && q.fixedFaces?.length && q.loadedFaces?.length && q.fixedFaces.some((a) => q.loadedFaces!.some((b) => sameFace(a, b)))) return "고정면과 하중면은 달라야 합니다";
  if (!modal && !(Number.isFinite(q.forceN) && q.forceN > 0 && q.forceN <= 1e7)) return "하중은 0보다 크고 10,000,000 N 이하여야 합니다";
  if (!(Number.isFinite(q.meshMm) && q.meshMm > 0 && q.meshMm <= 500)) return "요소 크기는 0보다 크고 500 mm 이하여야 합니다";
  if ([0, 1, 2].some((i) => !(q.bbox.max[i] > q.bbox.min[i]))) return "형상 크기를 읽지 못했습니다";
  return null;
}

/** The POST /documents/{id}/cae/studies body (routes_cae.CaeStudyCreateIn). */
export function studyBody(q: QuickInput) {
  const { material_code, youngs_modulus_mpa, poissons_ratio, yield_strength_mpa, density_kg_m3 } = q.material;
  const material = { material_code, youngs_modulus_mpa, poissons_ratio, yield_strength_mpa, density_kg_m3 };
  if (q.kind === "MODAL")
    return { feature_id: q.featureId, analysis_type: "MODAL" as const, ...material, mesh_size_mm: q.meshMm, mode_count: MODE_COUNT, restraints: [where(q.bbox, q.fixed, q.fixedFaces)], loads: [] };
  const v: [number, number, number] = [0, 0, 0];
  v[AXES.indexOf(q.dir)] = q.sign * q.forceN;
  return {
    feature_id: q.featureId,
    analysis_type: "STATIC" as const,
    ...material,
    mesh_size_mm: q.meshMm,
    restraints: [where(q.bbox, q.fixed, q.fixedFaces)],
    loads: [{ type: "FORCE", face_ref: where(q.bbox, q.loaded, q.loadedFaces), vector_n: v }],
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
  restraints: Ref[];
  loads: { face_ref?: Ref; vector_n?: number[] }[];
  node_count: number | null;
  element_count: number | null;
  max_disp_mm: number | null;
  max_von_mises_mpa: number | null;
  min_safety_factor: number | null;
  analysis_type?: string;
  summary_metrics?: { frequencies_hz?: number[] };
};

/** Natural frequencies in words: "1차 120 Hz · 2차 340 Hz". */
export const freqText = (hz: number[] | undefined) =>
  hz && hz.length ? hz.map((f, i) => `${i + 1}차 ${f.toLocaleString("ko-KR", { maximumFractionDigits: 1 })} Hz`).join(" · ") : "-";

/** The box side an axis-plane selector stands for, in words, or the plane itself when it is not
 * a side of the body as it is now (the body may have changed since the study). */
type Ref = { axis?: string; value?: number; face_sigs?: unknown[] };
export const sameFace = (a: Sig, b: Sig) => a.kind === b.kind && a.mid.every((v, i) => Math.abs(v - b.mid[i]) < 1e-6);

export function sideLabel(ref: Ref | undefined, b: BBox): string {
  if (ref && Array.isArray(ref.face_sigs)) return `선택한 면 ${ref.face_sigs.length}개`;
  if (!ref || typeof ref.axis !== "string" || typeof ref.value !== "number") return "-";
  const tol = 1e-6 * Math.max(1, ...[0, 1, 2].map((i) => Math.abs(b.max[i] - b.min[i])));
  const hit = SIDES.find(({ side }) => {
    const r = sideRef(b, side);
    return r.axis === ref.axis && Math.abs(r.value - (ref.value as number)) <= tol;
  });
  return hit ? hit.label : `${ref.axis.toUpperCase()}=${ref.value}`;
}

// the server's study status (routes_cae: PENDING / RUNNING while a thread solves it / SOLVED / ERROR)
const unsolved = (status: string) => (status === "ERROR" ? "실패" : status === "RUNNING" ? "해석 중" : "풀지 않음");

/** One line for a past study: when, what was fixed and pushed, how hard, and the result. */
export function historyLine(s: PastStudy, b: BBox): string {
  const when = new Date(s.created_at).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  if (s.analysis_type === "MODAL") {
    const head = `${when} · ${s.material_code} · 고정 ${sideLabel(s.restraints[0], b)} · 고유진동수`;
    return s.status === "SOLVED" ? `${head} ${freqText(s.summary_metrics?.frequencies_hz)}` : `${head} · ${unsolved(s.status)}`;
  }
  const load = s.loads[0];
  const n = Math.hypot(...(load?.vector_n ?? [0]));
  const base = `${when} · ${s.material_code} · 고정 ${sideLabel(s.restraints[0], b)} · 하중 ${sideLabel(load?.face_ref, b)} ${Math.round(n).toLocaleString("ko-KR")} N`;
  if (s.status !== "SOLVED") return `${base} · ${unsolved(s.status)}`;
  return `${base} · 안전율 ${s.min_safety_factor === null ? "-" : s.min_safety_factor.toLocaleString("ko-KR", { maximumFractionDigits: 2 })}`;
}

// 12/28 운영: the free host solves a thin-walled modal study in minutes, and requests past about
// two minutes are cut on the way, so the panel starts the solve in the background and polls it
export const POLL_MS = 3000;
export const WAIT_MS = 12 * 60 * 1000;
type Polled = { status: string; error_code?: string | null; summary_metrics?: { error_message?: string } };

/** Ask for the study until it is SOLVED; throw the server's reason when it stopped. */
export async function waitSolved<T extends Polled>(
  get: () => Promise<T>,
  { everyMs = POLL_MS, limitMs = WAIT_MS, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), now = () => Date.now() } = {},
): Promise<T> {
  const until = now() + limitMs;
  for (;;) {
    const s = await get();
    if (s.status === "SOLVED") return s;
    if (s.status === "ERROR") throw new Error(s.summary_metrics?.error_message ?? `해석이 멈췄습니다 (${s.error_code ?? "오류"}).`);
    if (s.status !== "RUNNING") throw new Error("서버가 다시 시작되면서 해석이 멈췄습니다. 다시 해석해 주세요.");
    if (now() >= until) throw new Error(`${Math.round(limitMs / 60000)}분이 지나도 끝나지 않아 기다림을 멈췄습니다. 서버에서는 계속 풀고 있으니 나중에 '지난 해석'에서 확인하세요.`);
    await sleep(everyMs);
  }
}
