// FN-10/11 form logic for the model workbench, kept free of React for tests
import type { BBox, Sig } from "./mesh";
export type { Sig } from "./mesh";
import type { Plane, SketchParams, V3 } from "./sketch";
import type { Extents, Pt } from "./view";

export type Direction = "+Z" | "-Z";
export type BooleanOp = "FUSE" | "CUT" | "COMMON";
// profile: DXF entities of a revision, or a SKETCH feature (Track 8 P2-1)
type Sketch = { source_revision_id?: string | null; handles?: string[] | null; sketch_feature_id?: number | null };
// Track 8 P2-2 Pad / Pocket lengths (FreeCAD PartDesign); up_to is a planar face picked in 3D
export type PadMode = "LENGTH" | "SYMMETRIC" | "TWO_SIDED" | "UP_TO_FACE" | "THROUGH_ALL";
export type UpTo = { origin: [number, number, number]; normal: [number, number, number] };
type PadOpts = { mode?: PadMode; distance?: number | null; distance2?: number | null; direction: Direction; taper_deg?: number; up_to?: UpTo | null; offset?: number };
export type ExtrudeParams = Sketch & PadOpts;
export type PocketParams = ExtrudeParams & { target_feature_id: number };
export type PrimKind = "BOX" | "CYLINDER" | "CONE" | "SPHERE" | "TORUS" | "SPUR_GEAR";
export type PrimitiveParams = { kind: PrimKind; length?: number | null; width?: number | null; height?: number | null; radius?: number | null; radius2?: number | null; module?: number | null; teeth?: number | null; bore?: number | null; angle_deg?: number | null; origin: [number, number, number]; axis: "X" | "Y" | "Z" };
export type RevolveParams = Sketch & { axis_point: [number, number]; axis_dir: [number, number]; angle_deg: number };
export type BooleanParams = { op: BooleanOp; target_feature_id: number; tool_feature_id: number };
export type ImportParams = { file_key: string; format: "STEP" | "IGES"; filename: string };
// machining features on one earlier body (FreeCAD PartDesign style); the body is consumed
export type EdgeSet = "VERTICAL" | "TOP" | "BOTTOM" | "ALL";
export type MachKind = "FILLET" | "CHAMFER" | "HOLE" | "PATTERN" | "MIRROR" | "SHELL" | "DRAFT";
export type OpenFace = "TOP" | "BOTTOM" | "BOTH" | "NONE";
type OnBody = { target_feature_id: number };
type EdgePick = { edges?: EdgeSet | null; edge_refs?: Sig[] | null; face_refs?: Sig[] | null };
export type Fit = "FINE" | "MEDIUM" | "COARSE";
export type Head = "NONE" | "COUNTERBORE" | "COUNTERSINK";
export type HoleSpec = { size: string; kind: "TAPPED" | "CLEARANCE"; pitch?: number | null; fit?: Fit; head?: Head; head_diameter?: number | null; head_depth?: number | null; thread_depth?: number | null };
export type HoleParams = OnBody & { positions?: [number, number][] | null; sketch_feature_id?: number | null; plane?: Plane | null; diameter?: number | null; spec?: HoleSpec | null; depth: number | null };
export type MachParams =
  | (OnBody & EdgePick & { radius: number })
  | (OnBody & EdgePick & { distance: number })
  | HoleParams
  | (OnBody & { kind: "LINEAR" | "POLAR"; copies: number; step?: number[] | null; center?: number[] | null; angle_deg?: number })
  | (OnBody & { plane: "YZ" | "ZX" | "XY"; offset: number })
  | (OnBody & { thickness: number; open_face: OpenFace; outward?: boolean; join?: "ARC" | "INTERSECTION"; face_refs?: Sig[] | null })
  | (OnBody & { angle_deg: number; pull: Direction; neutral: "TOP" | "BOTTOM"; face_refs?: Sig[] | null });
// Track 8 P2-3 bodies made from sketches (FreeCAD AdditivePipe / AdditiveLoft)
export type SweepParams = { profile_sketch_id: number; path_sketch_id: number; frenet: boolean };
export type LoftParams = { sketch_ids: number[]; ruled: boolean };
type Measure = { volume_mm3: number; surface_area_mm2: number; bbox: BBox & { size: [number, number, number] } };
export type Part = Measure & { part_key: string; name: string; instance_count: number; color?: string | null }; // "#rrggbb" from the file
export type TreeNode = { name: string; kind: "PART"; part_key: string } | { name: string; kind: "ASSEMBLY"; children: TreeNode[] };
// FN-15: IMPORT features also carry the per-part breakdown
// HOLE: what a quote needs (count, sizes, the thread for tapping) and the centres for the cosmetic thread
export type HoleInfo = { count: number; diameter: number; depth: number | null; size?: string; kind?: string; head?: { kind: Head; diameter: number; depth?: number }; thread?: { label: string; major: number; pitch: number; fine: boolean; length: number | null }; centers: V3[]; axis: V3 };
type Metrics = Measure & { parts?: Part[]; part_count?: number; instance_count?: number; assembly_tree?: TreeNode[]; warnings?: string[]; holes?: HoleInfo };
export type Feature = {
  feature_id: number;
  seq: number;
  status: "OK" | "ERROR";
  error_code: string | null;
  metrics: Metrics | null;
  created_at: string;
  updated_at: string;
  visible: boolean; // false = consumed by a BOOLEAN, a machining feature or (a sketch) an Extrude/Revolve
  inputs: number[];
  suppressed: boolean; // P2-5: skipped; a machining/Boolean/Pocket feature passes its base body on
} & (
  | { feature_type: "SKETCH"; params: SketchParams }
  | { feature_type: "POCKET"; params: PocketParams }
  | { feature_type: "PRIMITIVE"; params: PrimitiveParams }
  | { feature_type: "SWEEP"; params: SweepParams }
  | { feature_type: "LOFT"; params: LoftParams }
  | { feature_type: "EXTRUDE"; params: ExtrudeParams }
  | { feature_type: "REVOLVE"; params: RevolveParams }
  | { feature_type: "BOOLEAN"; params: BooleanParams }
  | { feature_type: "IMPORT"; params: ImportParams }
  | { feature_type: "STANDARD"; params: StandardParams }
  | { feature_type: "SHEET_BASE"; params: SheetBaseParams }
  | { feature_type: "SHEET_FLANGE"; params: SheetFlangeParams }
  | { feature_type: "SHEET_CUT"; params: SheetCutParams }
  | { feature_type: "SHEET_CONVERT"; params: SheetConvertParams }
  | { feature_type: "SHEET_UNFOLD" | "SHEET_REFOLD"; params: { target_feature_id: number } }
  | { feature_type: "SHEET_CONVERT_SHARP"; params: SheetSharpParams }
  | { feature_type: "SHEET_FORM"; params: SheetFormParams }
  | { feature_type: SurfKind | "SURF_FIT_MESH"; params: Record<string, unknown> }
  | { feature_type: MachKind; params: MachParams }
);

// Track 8 P4-5: a purchased standard part (KS fastener): no body, in the BOM and the quote
export type StandardKind = "HEX_BOLT" | "SOCKET_BOLT" | "HEX_NUT" | "WASHER" | "SPRING_WASHER";
export type StandardParams = { kind: StandardKind; size: string; length?: number | null; qty: number };
export const STANDARD_LABEL: Record<StandardKind, string> = { HEX_BOLT: "육각볼트", SOCKET_BOLT: "육각 구멍붙이 볼트", HEX_NUT: "육각너트", WASHER: "평와셔", SPRING_WASHER: "스프링와셔" };
export const standardText = (p: StandardParams) => `${STANDARD_LABEL[p.kind]} ${p.size}${p.length ? `×${p.length}` : ""} ×${p.qty}`;

export const MACH_LABEL: Record<MachKind, string> = { FILLET: "필렛", CHAMFER: "모따기", HOLE: "구멍", PATTERN: "패턴", MIRROR: "대칭", SHELL: "쉘(두께)", DRAFT: "구배" };
export const isMach = (f: Feature): f is Feature & { feature_type: MachKind; params: MachParams } => f.feature_type in MACH_LABEL;

export const OP_SYMBOL: Record<BooleanOp, string> = { FUSE: "+", CUT: "−", COMMON: "∩" };
const cap = (s: string) => s[0] + s.slice(1).toLowerCase();
const NAME: Partial<Record<Feature["feature_type"], string>> = { SHEET_BASE: "Sheet", SHEET_FLANGE: "Flange", SHEET_CUT: "SheetCut", SHEET_CONVERT: "SheetConvert", SHEET_UNFOLD: "Unfold", SHEET_REFOLD: "Refold", SHEET_CONVERT_SHARP: "SheetConvertSharp", SHEET_FORM: "Form" };
export const featureName = (f: Feature) =>
  `${NAME[f.feature_type] ?? cap(f.feature_type === "BOOLEAN" ? (f.params as BooleanParams).op : f.feature_type === "PRIMITIVE" ? ((f.params as PrimitiveParams).kind === "SPUR_GEAR" ? "GEAR" : (f.params as PrimitiveParams).kind) : f.feature_type)}${String(f.seq).padStart(3, "0")}`;

export type AxisDraft = { px: string; py: string; dx: string; dy: string; angle: string };

const fin = (s: string) => (s.trim() === "" ? NaN : Number(s));

/** Revolve params from the form strings, or a Korean error message. */
export function revolveParams(d: AxisDraft): { axis_point: Pt; axis_dir: Pt; angle_deg: number } | string {
  const [px, py, dx, dy, angle] = [d.px, d.py, d.dx, d.dy, d.angle].map(fin);
  if (![px, py, dx, dy].every(Number.isFinite)) return "축 좌표와 방향을 숫자로 입력하세요.";
  if (dx === 0 && dy === 0) return "축 방향은 (0, 0)일 수 없습니다.";
  if (!(angle > 0 && angle <= 360)) return "각도는 0 초과 360 이하여야 합니다.";
  return { axis_point: [px, py], axis_dir: [dx, dy], angle_deg: angle };
}

/** Axis line through point along dir, long enough to cross the drawing extents (2D preview). */
export function axisLine(d: AxisDraft, ext: Extents): Pt[] {
  const [px, py, dx, dy] = [d.px, d.py, d.dx, d.dy].map(fin);
  const len = Math.hypot(dx, dy);
  if (![px, py].every(Number.isFinite) || !(len > 0)) return [];
  const span = Math.hypot(ext.max[0] - ext.min[0], ext.max[1] - ext.min[1]) + Math.hypot(px - ext.min[0], py - ext.min[1]) + 1;
  const [ux, uy] = [(dx / len) * span, (dy / len) * span];
  return [
    [px - ux, py - uy],
    [px + ux, py + uy],
  ];
}

/** Bodies a BOOLEAN may take: built, not consumed (except by `own`), earlier than `own`. */
export function booleanCandidates(features: Feature[], own?: Feature): Feature[] {
  const mine = own?.feature_type === "BOOLEAN" ? [own.params.target_feature_id, own.params.tool_feature_id] : own && (isMach(own) || own.feature_type === "POCKET") ? [own.params.target_feature_id] : [];
  return features.filter((f) => f.feature_type !== "SKETCH" && f.feature_type !== "STANDARD" && f.status === "OK" && f !== own && (f.visible || mine.includes(f.feature_id)) && (!own || f.seq < own.seq));
}

export const PAD_MODE_LABEL: Record<PadMode, string> = { LENGTH: "길이", SYMMETRIC: "대칭(평면 양쪽)", TWO_SIDED: "양방향 두 길이", UP_TO_FACE: "면까지", THROUGH_ALL: "관통" };
/** Form strings of the Pad / Pocket fields. */
export type PadDraft = { mode: PadMode; distance: string; distance2: string; direction: Direction; taper: string; upTo: UpTo | null; offset?: string };
export const PAD_DEFAULT: PadDraft = { mode: "LENGTH", distance: "10", distance2: "5", direction: "+Z", taper: "0", upTo: null, offset: "0" };

export const padDraftOf = (p: PadOpts): PadDraft => ({
  mode: p.mode ?? "LENGTH",
  distance: p.distance == null ? "10" : String(p.distance),
  distance2: p.distance2 == null ? "5" : String(p.distance2),
  direction: p.direction,
  taper: String(p.taper_deg ?? 0),
  upTo: p.up_to ?? null,
  offset: String(p.offset ?? 0),
});

/** API length options for the draft, or a Korean error message. */
export function padParams(d: PadDraft): PadOpts | string {
  const [distance, distance2, taper] = [d.distance, d.distance2, d.taper].map(fin);
  const ok = (v: number) => v > 0 && v <= 1e6;
  if ((d.mode === "LENGTH" || d.mode === "SYMMETRIC" || d.mode === "TWO_SIDED") && !ok(distance)) return "거리는 0보다 커야 합니다.";
  if (d.mode === "TWO_SIDED" && !ok(distance2)) return "두 번째 거리는 0보다 커야 합니다.";
  if (d.mode === "UP_TO_FACE" && !d.upTo) return "도달할 면을 3D 화면에서 고르세요.";
  if (!(Math.abs(taper) < 60)) return "테이퍼 각도는 -60° 초과 60° 미만이어야 합니다.";
  // 12/23 Playbook-03: start height along the sketch normal (blank = 0); sent only when used
  const offset = (d.offset ?? "").trim() === "" ? 0 : fin(d.offset ?? "");
  if (!(Math.abs(offset) <= 1e6)) return "시작 높이는 -1,000,000~1,000,000 mm입니다.";
  return {
    ...(offset ? { offset } : {}),
    mode: d.mode,
    direction: d.direction,
    taper_deg: taper,
    distance: ok(distance) && d.mode !== "UP_TO_FACE" && d.mode !== "THROUGH_ALL" ? distance : null,
    distance2: d.mode === "TWO_SIDED" ? distance2 : null,
    up_to: d.mode === "UP_TO_FACE" ? d.upTo : null,
  };
}

export const PRIM_LABEL: Record<PrimKind, string> = { BOX: "상자", CYLINDER: "원통", CONE: "원뿔", SPHERE: "구", TORUS: "토러스", SPUR_GEAR: "평기어 (인벌류트)" };
// the dimensions each primitive asks for, in form order (FreeCAD Part primitives)
export const PRIM_DIMS: Record<PrimKind, [keyof PrimitiveParams, string][]> = {
  BOX: [["length", "가로 X"], ["width", "세로 Y"], ["height", "높이 Z"]],
  CYLINDER: [["radius", "반지름"], ["height", "높이"]],
  CONE: [["radius", "아래 반지름"], ["radius2", "위 반지름 (0 = 뾰족)"], ["height", "높이"]],
  SPHERE: [["radius", "반지름"]],
  TORUS: [["radius", "링 반지름"], ["radius2", "관 반지름"]],
  // 12/23 Playbook-03: module m (mm), teeth z (count), face width, bore radius (0 = none)
  SPUR_GEAR: [["module", "모듈 m"], ["teeth", "잇수 z (개)"], ["height", "이폭"], ["bore", "축 구멍 반지름 (0 = 없음)"], ["angle_deg", "회전각"]],
};
/** The unit in a field's label: mm unless named here ("" = a count). */
export const PRIM_UNIT: Record<string, string> = { teeth: "", angle_deg: "°" };
// KS B ISO 53 basic rack, 20° pressure angle: the same rules as core/geometry/gear.py
export const GEAR_LIMITS = { module: [0.3, 50], teeth: [8, 200] } as const;
export function gearDims(m: number, z: number) {
  const d = m * z;
  return { pitch: d, base: d * Math.cos((20 * Math.PI) / 180), tip: d + 2 * m, root: d - 2.5 * m };
}
export type PrimDraft = { kind: PrimKind; dims: Record<string, string>; origin: string; axis: "X" | "Y" | "Z" };
export const PRIM_DEFAULT: PrimDraft = { kind: "BOX", dims: { length: "40", width: "30", height: "10", radius: "10", radius2: "5", module: "2", teeth: "20", bore: "5", angle_deg: "0" }, origin: "0,0,0", axis: "Z" };
export const primDraftOf = (p: PrimitiveParams): PrimDraft => ({
  kind: p.kind,
  dims: Object.fromEntries(Object.entries(PRIM_DEFAULT.dims).map(([k, v]) => [k, p[k as keyof PrimitiveParams] == null ? v : String(p[k as keyof PrimitiveParams])])),
  origin: p.origin.join(","),
  axis: p.axis,
});

/** API params for a primitive, or a Korean error message. */
export function primitiveParams(d: PrimDraft): PrimitiveParams | string {
  const origin = nums(d.origin, 3);
  if (!origin) return '기준점을 "x,y,z"로 입력하세요.';
  const out: PrimitiveParams = { kind: d.kind, origin: origin as [number, number, number], axis: d.axis };
  for (const [k, label] of PRIM_DIMS[d.kind]) {
    const v = fin(d.dims[k] ?? "");
    if (k === "angle_deg") {
      if ((d.dims[k] ?? "").trim() === "") continue; // blank = not turned
      if (!(Math.abs(v) <= 360)) return `${label}은(는) -360~360°입니다.`;
      if (v) out.angle_deg = v;
      continue;
    }
    const zeroOk = (k === "radius2" && d.kind === "CONE") || k === "bore";
    if (!(zeroOk ? v >= 0 : v > 0) || v > 1e6) return `${label}은(는) ${zeroOk ? "0 이상" : "0보다 커야"} 합니다.`;
    (out as Record<string, unknown>)[k] = v;
  }
  if (d.kind === "CONE" && out.radius === out.radius2) return "원뿔의 두 반지름은 달라야 합니다 (같으면 원통).";
  if (d.kind === "TORUS" && !(out.radius2! < out.radius!)) return "관 반지름은 링 반지름보다 작아야 합니다.";
  if (d.kind === "SPUR_GEAR") {
    const [m, z] = [out.module!, out.teeth!];
    if (m < GEAR_LIMITS.module[0] || m > GEAR_LIMITS.module[1]) return `모듈은 ${GEAR_LIMITS.module[0]}~${GEAR_LIMITS.module[1]} mm입니다.`;
    if (!Number.isInteger(z) || z < GEAR_LIMITS.teeth[0] || z > GEAR_LIMITS.teeth[1]) return `잇수는 ${GEAR_LIMITS.teeth[0]}~${GEAR_LIMITS.teeth[1]}개의 정수입니다.`;
    const limit = gearDims(m, z).root / 2 - m;
    if (out.bore! > 0 && out.bore! >= limit) return `축 구멍 반지름은 ${Math.round(limit * 1000) / 1000} mm보다 작아야 합니다 (이뿌리 아래 1 모듈을 남김).`;
    out.axis = "Z";
  }
  return out;
}

/** Form strings of the machining dialog (all kinds share one draft so switching kind keeps values). */
export type MachDraft = {
  kind: MachKind;
  target: string;
  size: string; // radius / distance / diameter / thickness
  edges: EdgeSet;
  positions: string; // "x,y; x,y"
  depth: string; // blank = through
  patKind: "LINEAR" | "POLAR";
  copies: string;
  step: string; // "dx,dy,dz"
  center: string; // "x,y"
  angle: string;
  plane: "YZ" | "ZX" | "XY";
  offset: string;
  openFace: OpenFace;
  outward: boolean;
  join: "ARC" | "INTERSECTION";
  pull: Direction; // draft pull direction
  neutral: "TOP" | "BOTTOM"; // draft neutral plane
  // Track 8 P2-4: picked edges / faces instead of a rule
  edgeSrc: "RULE" | "EDGES" | "FACES"; // fillet / chamfer
  faceSrc: "RULE" | "FACES"; // thickness: open faces, draft: side faces
  refs: Sig[];
  // hole wizard
  holeBy: "DIAMETER" | "SPEC";
  holeSize: string; // "M6"
  holeKind: "TAPPED" | "CLEARANCE";
  pitch: string; // "" = coarse
  fit: Fit;
  head: Head;
  headDia: string; // blank = standard
  headDepth: string;
  threadDepth: string; // blank = hole depth
  posBy: "XY" | "FACE" | "SKETCH"; // positions on the top (XY), on a picked face, or a sketch's points
  holePlane: Plane | null;
  holeSketch: string;
};

// ponytail: mirrors core/geometry/holes_std.py COARSE/FINE for the pitch list; the server checks again
export const COARSE: Record<string, number> = { "M1.6": 0.35, M2: 0.4, "M2.5": 0.45, M3: 0.5, M4: 0.7, M5: 0.8, M6: 1, M8: 1.25, M10: 1.5, M12: 1.75, M14: 2, M16: 2, M18: 2.5, M20: 2.5, M22: 2.5, M24: 3, M27: 3, M30: 3.5, M33: 3.5, M36: 4, M39: 4, M42: 4.5, M45: 4.5, M48: 5, M52: 5, M56: 5.5, M60: 5.5, M64: 6 };
const FINE: Record<string, number[]> = { M8: [1], M10: [1.25, 1], M12: [1.5, 1.25], M14: [1.5], M16: [1.5], M18: [2, 1.5], M20: [2, 1.5], M22: [2, 1.5], M24: [2], M27: [2], M30: [2], M33: [2], M36: [3], M39: [3], M42: [3], M45: [3], M48: [3], M52: [4], M56: [4], M60: [4], M64: [4] };
export const pitches = (size: string) => [COARSE[size], ...(FINE[size] ?? [])].filter((x) => x != null);
/** Text of a hole spec: M8x1 탭, Ø9 볼트 구멍 + 카운터보어 */
export const holeText = (h: HoleInfo) => `${h.thread ? `${h.thread.label} 탭` : `Ø${h.diameter}`}${h.head ? (h.head.kind === "COUNTERBORE" ? " + 카운터보어" : " + 접시") : ""} ×${h.count}`;

const nums = (s: string, n: number) => {
  const v = s.split(",").map(fin);
  return v.length === n && v.every(Number.isFinite) ? v : null;
};

/** API params for the draft, or a Korean error message. */
export function machiningParams(d: MachDraft): MachParams | string {
  const target_feature_id = Number(d.target);
  if (!Number.isInteger(target_feature_id) || target_feature_id < 1) return "대상 형상을 선택하세요.";
  const size = fin(d.size);
  const positive = size > 0 && size <= 1e6;
  switch (d.kind) {
    case "FILLET":
    case "CHAMFER": {
      if (!positive) return d.kind === "FILLET" ? "반지름은 0보다 커야 합니다." : "거리는 0보다 커야 합니다.";
      if (d.edgeSrc !== "RULE" && !d.refs.length) return d.edgeSrc === "EDGES" ? "모서리를 3D 화면에서 고르세요." : "면을 3D 화면에서 고르세요.";
      const pick = d.edgeSrc === "RULE" ? { edges: d.edges } : d.edgeSrc === "EDGES" ? { edge_refs: d.refs } : { face_refs: d.refs };
      return d.kind === "FILLET" ? { target_feature_id, radius: size, ...pick } : { target_feature_id, distance: size, ...pick };
    }
    case "HOLE":
      return holeParams(d, target_feature_id);
    case "PATTERN": {
      const copies = fin(d.copies);
      if (!Number.isInteger(copies) || copies < 2 || copies > 100) return "개수는 2~100 정수입니다 (원본 포함).";
      if (d.patKind === "LINEAR") {
        const step = nums(d.step, 3);
        if (!step || step.every((v) => v === 0)) return '간격을 "dx,dy,dz"로 입력하세요 (0이 아닌 값).';
        return { target_feature_id, kind: "LINEAR", copies, step };
      }
      const center = nums(d.center, 2);
      const angle = fin(d.angle);
      if (!center) return '회전 중심을 "x,y"로 입력하세요.';
      if (!(angle > 0 && angle <= 360)) return "각도는 0 초과 360 이하여야 합니다.";
      return { target_feature_id, kind: "POLAR", copies, center, angle_deg: angle };
    }
    case "MIRROR": {
      const offset = fin(d.offset);
      return Number.isFinite(offset) ? { target_feature_id, plane: d.plane, offset } : "평면 위치를 숫자로 입력하세요.";
    }
    case "SHELL": {
      if (!positive) return "두께는 0보다 커야 합니다.";
      if (d.faceSrc === "FACES" && !d.refs.length) return "열어 둘 면을 3D 화면에서 고르세요.";
      const open = d.faceSrc === "FACES" ? { open_face: "NONE" as const, face_refs: d.refs } : { open_face: d.openFace };
      return { target_feature_id, thickness: size, ...open, outward: d.outward, join: d.join };
    }
    case "DRAFT": {
      const angle = fin(d.angle);
      if (!(angle !== 0 && Math.abs(angle) <= 45)) return "구배 각도는 0이 아닌 -45~45°입니다.";
      if (d.faceSrc === "FACES" && !d.refs.length) return "기울일 옆면을 3D 화면에서 고르세요.";
      return { target_feature_id, angle_deg: angle, pull: d.pull, neutral: d.neutral, ...(d.faceSrc === "FACES" ? { face_refs: d.refs } : {}) };
    }
  }
}

/** Hole: diameter or KS/ISO spec, at x,y positions (top face or a picked face) or a sketch's points. */
function holeParams(d: MachDraft, target_feature_id: number): HoleParams | string {
  const depth = d.depth.trim() === "" ? null : fin(d.depth);
  if (depth !== null && !(depth > 0)) return "깊이는 0보다 커야 합니다 (비우면 관통).";
  let where: Partial<HoleParams>;
  if (d.posBy === "SKETCH") {
    const id = Number(d.holeSketch);
    if (!Number.isInteger(id) || id < 1) return "구멍 위치 스케치를 고르세요.";
    where = { sketch_feature_id: id };
  } else {
    const positions = d.positions.split(/[;\n]/).map((t) => t.trim()).filter(Boolean).map((t) => nums(t, 2));
    if (!positions.length || positions.some((q) => !q)) return '구멍 위치를 "x,y; x,y" 형식으로 입력하세요.';
    if (positions.length > 500) return "구멍은 500개까지입니다.";
    if (d.posBy === "FACE" && !d.holePlane) return "구멍을 뚫을 면을 3D 화면에서 고르세요.";
    where = { positions: positions as [number, number][], ...(d.posBy === "FACE" ? { plane: d.holePlane } : {}) };
  }
  if (d.holeBy === "DIAMETER") {
    const size = fin(d.size);
    return size > 0 && size <= 1e6 ? { target_feature_id, ...where, diameter: size, depth } : "직경은 0보다 커야 합니다.";
  }
  const opt = (s: string) => (s.trim() === "" ? null : fin(s));
  const [headDia, headDepth, threadDepth] = [d.headDia, d.headDepth, d.threadDepth].map(opt);
  if ([headDia, headDepth, threadDepth].some((v) => v !== null && !(v > 0))) return "머리 지름·깊이와 나사 깊이는 0보다 커야 합니다 (비우면 표준값).";
  if (threadDepth !== null && depth !== null && threadDepth > depth) return "나사 깊이는 구멍 깊이보다 깊을 수 없습니다.";
  const spec: HoleSpec = { size: d.holeSize, kind: d.holeKind, pitch: d.holeKind === "TAPPED" && d.pitch ? Number(d.pitch) : null, fit: d.fit, head: d.head, head_diameter: d.head === "NONE" ? null : headDia, head_depth: d.head === "COUNTERBORE" ? headDepth : null, thread_depth: d.holeKind === "TAPPED" ? threadDepth : null };
  return { target_feature_id, ...where, spec, depth };
}

/** Draft filled from a stored feature (properties panel). */
export function machDraftOf(kind: MachKind, p: MachParams): MachDraft {
  const q = p as Record<string, unknown>;
  const pair = (v: unknown) => (Array.isArray(v) ? v.join(",") : "");
  const size = q.radius ?? q.distance ?? q.diameter ?? q.thickness ?? "";
  return {
    ...MACH_DEFAULT,
    kind,
    target: String(p.target_feature_id),
    size: String(size),
    edges: (q.edges as EdgeSet) ?? "VERTICAL",
    positions: Array.isArray(q.positions) ? (q.positions as number[][]).map((x) => x.join(",")).join("; ") : "",
    depth: q.depth == null ? "" : String(q.depth),
    patKind: (q.kind as "LINEAR" | "POLAR") ?? "LINEAR",
    copies: q.copies == null ? "3" : String(q.copies),
    step: pair(q.step) || MACH_DEFAULT.step,
    center: pair(q.center) || MACH_DEFAULT.center,
    angle: q.angle_deg == null ? "360" : String(q.angle_deg),
    plane: (q.plane as MachDraft["plane"]) ?? "YZ",
    offset: q.offset == null ? "0" : String(q.offset),
    openFace: (q.open_face as MachDraft["openFace"]) ?? "TOP",
    outward: q.outward === true,
    join: (q.join as MachDraft["join"]) ?? "ARC",
    pull: (q.pull as Direction) ?? "+Z",
    neutral: (q.neutral as MachDraft["neutral"]) ?? "BOTTOM",
    edgeSrc: q.edge_refs ? "EDGES" : q.face_refs && (kind === "FILLET" || kind === "CHAMFER") ? "FACES" : "RULE",
    faceSrc: q.face_refs && (kind === "SHELL" || kind === "DRAFT") ? "FACES" : "RULE",
    refs: ((q.edge_refs ?? q.face_refs) as Sig[] | null) ?? [],
    ...holeDraftOf(q as Partial<HoleParams>),
  };
}

const holeDraftOf = (h: Partial<HoleParams>): Partial<MachDraft> => {
  const s = h.spec;
  const str = (v: number | null | undefined) => (v == null ? "" : String(v));
  return {
    posBy: h.sketch_feature_id ? "SKETCH" : h.plane ? "FACE" : "XY",
    holeSketch: str(h.sketch_feature_id),
    holePlane: h.plane ?? null,
    holeBy: s || h.diameter == null ? "SPEC" : "DIAMETER",
    ...(s ? { holeSize: s.size, holeKind: s.kind, pitch: str(s.pitch), fit: s.fit ?? "MEDIUM", head: s.head ?? "NONE", headDia: str(s.head_diameter), headDepth: str(s.head_depth), threadDepth: str(s.thread_depth) } : {}),
  };
};

export const MACH_DEFAULT: MachDraft = {
  kind: "FILLET",
  target: "",
  size: "2",
  edges: "VERTICAL",
  positions: "10,10",
  depth: "",
  patKind: "LINEAR",
  copies: "3",
  step: "50,0,0",
  center: "0,0",
  angle: "360",
  plane: "YZ",
  offset: "0",
  openFace: "TOP",
  outward: false,
  join: "ARC",
  pull: "+Z",
  neutral: "BOTTOM",
  edgeSrc: "RULE",
  faceSrc: "RULE",
  refs: [],
  holeBy: "SPEC",
  holeSize: "M6",
  holeKind: "TAPPED",
  pitch: "",
  fit: "MEDIUM",
  head: "NONE",
  headDia: "",
  headDepth: "",
  threadDepth: "",
  posBy: "XY",
  holePlane: null,
  holeSketch: "",
};

// Track 8 P2-5 rollback bar (FreeCAD): new features go right after it; null = at the end of the tree.
// ponytail: one module value the workbench keeps current, read by every create call (one workbench per page)
export const rollbackBar: { seq: number | null } = { seq: null };
export const createBody = (feature_type: Feature["feature_type"], params: object) => ({ feature_type, params, ...(rollbackBar.seq == null ? {} : { insert_after: rollbackBar.seq }) });

/** The model at the rollback bar: features up to it, a body shown unless a feature up to the bar uses it. */
export function atBar(features: Feature[], bar: number | null): Feature[] {
  if (bar == null) return features;
  const upTo = features.filter((f) => f.seq <= bar);
  const used = new Set(upTo.flatMap((f) => f.inputs));
  return upTo.map((f) => ({ ...f, visible: !used.has(f.feature_id) }));
}

/** 3D measurement (P2-5): an edge signature has a length, a face one an area. */
export const pickWhat = (s: Sig): "EDGE" | "FACE" => (s.area != null ? "FACE" : "EDGE");
export const massKg = (volume_mm3: number, density_g_cm3: number) => (volume_mm3 * density_g_cm3) / 1e6; // mm³ × g/cm³ = 1e-3 g

/** feature_id of the dependent BOOLEAN whose regeneration failed (whole PATCH rolled back). */
export function failedDependent(details: unknown): number | null {
  const id = (details as { feature_id?: unknown } | null | undefined)?.feature_id;
  return typeof id === "number" ? id : null;
}

/** Track 9: hole wizard values from a Copilot sentence ("M8 탭 구멍 4개 깊이 15"). Positions are
 * placeholders in a row (20 mm apart) for the user to edit or pick. */
export function holeDraftFromCopilot(v: Record<string, unknown>): Partial<MachDraft> {
  const n = Math.min(Math.max(Math.trunc(Number(v.count) || 1), 1), 50);
  const out: Partial<MachDraft> = {
    kind: "HOLE",
    positions: Array.from({ length: n }, (_, i) => `${10 + 20 * i},10`).join("; "),
    depth: typeof v.depth === "number" ? String(v.depth) : "",
  };
  if (typeof v.size === "string") Object.assign(out, { holeBy: "SPEC", holeSize: v.size, holeKind: v.kind === "CLEARANCE" ? "CLEARANCE" : "TAPPED" });
  else if (typeof v.diameter === "number") Object.assign(out, { holeBy: "DIAMETER", size: String(v.diameter) });
  return out;
}

// Track 9 Q3: sheet metal (plan.md §15.4)
export type SheetBaseParams = { sketch_feature_id: number; thickness: number; bend_radius: number | null; k_factor: number | null; material_code?: string };
// plan §23 S2: a flange sits on an outline edge or on the side of an earlier flange's straight part, and may bend again (steps)
export type SheetStep = { angle: number; up: boolean; length: number; radius?: number | null };
export type SheetStyle = "FLANGE" | "HEM" | "JOG" | "CONTOUR";
export type SheetFlangeParams = {
  target_feature_id: number;
  edge?: number | null;
  parent_feature_id?: number | null;
  parent_step?: number;
  parent_side?: "LEFT" | "RIGHT" | null;
  length: number;
  angle: number;
  up: boolean;
  radius?: number | null;
  inset_start: number;
  inset_end: number;
  steps?: SheetStep[];
  style?: SheetStyle;
  // S2b
  profile?: [number, number][] | null;
  relief_start?: SheetRelief | null;
  relief_end?: SheetRelief | null;
  miter_start?: number | null;
  miter_end?: number | null;
  close_start?: number | null;
  close_end?: number | null;
};
export type SheetReliefType = "RECT" | "ROUND" | "CORNER_SQUARE" | "CORNER_ROUND";
export type SheetRelief = { type: SheetReliefType; width: number; depth: number };
export const SHEET_RELIEF_LABEL: Record<SheetReliefType, string> = { RECT: "사각 슬롯 (플랜지 옆)", ROUND: "둥근 슬롯 (플랜지 옆)", CORNER_SQUARE: "모서리 사각 따냄", CORNER_ROUND: "모서리 원형 따냄" };
// plan §23 S3: a sketch cut out of the folded sheet; a constant-thickness body turned into sheet metal
export type SheetCutParams = { target_feature_id: number; sketch_feature_id: number; depth?: number | null; through_all?: boolean };
export type SheetConvertParams = { target_feature_id: number; thickness?: number | null; k_factor?: number | null };
export const isSheet = (f: Feature) => f.feature_type.startsWith("SHEET_");
export type SheetCutDraft = { target: string; sketch: string; reach: "SHEET" | "DEPTH" | "ALL"; depth: string };
export const SHEET_CUT_DEFAULT: SheetCutDraft = { target: "", sketch: "", reach: "SHEET", depth: "5" };
export function sheetCutParams(d: SheetCutDraft): SheetCutParams | string {
  const [target, sketch, depth] = [Number(d.target), Number(d.sketch), Number(d.depth)];
  if (!Number.isInteger(target) || target < 1) return "판금 형상을 선택하세요.";
  if (!Number.isInteger(sketch) || sketch < 1) return "컷 스케치를 선택하세요.";
  if (d.reach === "DEPTH" && !(depth >= 0.01 && depth <= 10000)) return "깊이는 0.01~10000 mm입니다.";
  return { target_feature_id: target, sketch_feature_id: sketch, ...(d.reach === "DEPTH" ? { depth } : {}), ...(d.reach === "ALL" ? { through_all: true } : {}) };
}
export type SheetConvertDraft = { target: string; thickness: string; k: string };
export function sheetConvertParams(d: SheetConvertDraft): SheetConvertParams | string {
  const target = Number(d.target);
  const t = d.thickness.trim() === "" ? null : Number(d.thickness);
  const k = d.k.trim() === "" ? null : Number(d.k);
  if (!Number.isInteger(target) || target < 1) return "판금으로 바꿀 몸체를 선택하세요.";
  if (t !== null && !(t >= 0.05 && t <= 50)) return "두께는 0.05~50 mm입니다 (비우면 측정).";
  if (k !== null && !(k >= 0 && k <= 1)) return "K-factor는 0~1입니다 (비우면 0.44).";
  return { target_feature_id: target, ...(t !== null ? { thickness: t } : {}), ...(k !== null ? { k_factor: k } : {}) };
}
// plan §23 S3b: a solid with sharp bend edges becomes sheet metal, each such edge given radius R
export type SheetSharpParams = { target_feature_id: number; bend_radius: number; k_factor?: number | null };
export type SheetSharpDraft = { target: string; radius: string; k: string };
export function sheetSharpParams(d: SheetSharpDraft): SheetSharpParams | string {
  const [target, r] = [Number(d.target), Number(d.radius)];
  const k = d.k.trim() === "" ? null : Number(d.k);
  if (!Number.isInteger(target) || target < 1) return "판금으로 바꿀 몸체를 선택하세요.";
  if (!(r >= 0.01 && r <= 1000)) return "굽힘 R은 0.01~1000 mm입니다.";
  if (k !== null && !(k >= 0 && k <= 1)) return "K-factor는 0~1입니다 (비우면 0.44).";
  return { target_feature_id: target, bend_radius: r, ...(k !== null ? { k_factor: k } : {}) };
}
// plan §23 S4: a forming tool pressed into the base plate from a sketch profile
export type SheetFormType = "EMBOSS" | "DIMPLE" | "RIB" | "BRIDGE" | "LOUVER" | "LANCE";
export const SHEET_FORM_LABEL: Record<SheetFormType, string> = { EMBOSS: "엠보스 (돌출)", DIMPLE: "딤플 (원형)", RIB: "리브 · 비드 (보강)", BRIDGE: "브릿지 (양 장변 전단)", LOUVER: "루버 (한 장변 전단)", LANCE: "랜스 (세 변 전단)" };
export type SheetFormParams = { target_feature_id: number; sketch_feature_id: number; form_type: SheetFormType; depth: number; up: boolean };
export type SheetFormDraft = { target: string; sketch: string; type: SheetFormType; depth: string; up: boolean };
export function sheetFormParams(d: SheetFormDraft): SheetFormParams | string {
  const [target, sketch, depth] = [Number(d.target), Number(d.sketch), Number(d.depth)];
  if (!Number.isInteger(target) || target < 1) return "판금 형상을 선택하세요.";
  if (!Number.isInteger(sketch) || sketch < 1) return "성형 윤곽 스케치를 선택하세요.";
  if (!(depth >= 0.1 && depth <= 100)) return "성형 높이는 0.1~100 mm입니다.";
  return { target_feature_id: target, sketch_feature_id: sketch, form_type: d.type, depth, up: d.up };
}
export type SheetEdge = { index: number; start: [number, number]; end: [number, number]; length: number };
export type SheetInfo = {
  feature_id: number;
  thickness: number;
  bend_radius: number;
  k_factor: number;
  bend_source?: string; // plan §23 S1: FEATURE | TABLE:<master version> | DEFAULT
  edges: SheetEdge[];
  flanges: (Omit<SheetFlangeParams, "target_feature_id" | "parent_feature_id" | "parent_step" | "parent_side"> & { feature_id: number; parent?: { flange: number; step: number; side: "LEFT" | "RIGHT" } })[];
  flat: { metrics: { blank_area_mm2: number; sheet_cut_length_mm: number; pierce_count: number; bend_count: number; bend_length_mm: number; flat_bbox: { size: [number, number] } } };
};
export type SheetDraft = {
  sketch: string;
  thickness: string;
  radius: string;
  k: string;
  material: string;
  target: string;
  edge: string;
  side: string; // "" = an outline edge, else "<flange feature id>:<step>:<LEFT|RIGHT>"
  style: SheetStyle;
  length: string;
  angle: string;
  up: boolean;
  flangeRadius: string; // blank = the sheet's
  steps: string; // further bends, one per line: angle, U|D, length[, radius]
  insetStart: string;
  insetEnd: string;
  // S2b: blank = none
  profile: string; // contour flange cross-section, one "u, v" per line from 0, 0
  reliefStart: "" | SheetReliefType;
  reliefEnd: "" | SheetReliefType;
  reliefWidth: string;
  reliefDepth: string;
  miterStart: string;
  miterEnd: string;
  closeStart: string;
  closeEnd: string;
};
export const SHEET_DEFAULT: SheetDraft = { sketch: "", thickness: "2", radius: "", k: "", material: "", target: "", edge: "0", side: "", style: "FLANGE", length: "20", angle: "90", up: true, flangeRadius: "", steps: "", insetStart: "0", insetEnd: "0", profile: "", reliefStart: "", reliefEnd: "", reliefWidth: "3", reliefDepth: "6", miterStart: "", miterEnd: "", closeStart: "", closeEnd: "" };
export const SHEET_STYLE_LABEL: Record<SheetStyle, string> = { FLANGE: "플랜지", HEM: "헴 (접어 붙임)", JOG: "조그 (단차)", CONTOUR: "윤곽 플랜지 (여러 번 굽힘)" };
/** What picking a style fills in: a hem turns 180° on a small radius, a jog is two opposite bends. */
export const SHEET_STYLE_PRESET: Record<SheetStyle, Partial<SheetDraft>> = {
  FLANGE: { angle: "90", length: "20", flangeRadius: "", steps: "" },
  HEM: { angle: "180", length: "8", flangeRadius: "0.5", steps: "" },
  JOG: { angle: "45", length: "10", flangeRadius: "", steps: "45, D, 20" },
  CONTOUR: { angle: "90", length: "20", flangeRadius: "", steps: "", profile: "0, 0\n0, 20\n15, 20" },
};
export const SHEET_MAX_ANGLE = 270;

/** The straight parts of earlier flanges whose side can take a flange. */
export function sheetSides(info: SheetInfo | undefined): { key: string; label: string; length: number; used: boolean }[] {
  if (!info) return [];
  const used = new Set(info.flanges.filter((f) => f.parent).map((f) => `${f.parent!.flange}:${f.parent!.step}:${f.parent!.side}`));
  return info.flanges.flatMap((f, i) =>
    [f, ...(f.steps ?? [])].flatMap((st, j) =>
      st.length > 0
        ? (["LEFT", "RIGHT"] as const).map((side) => ({
            key: `${f.feature_id}:${j}:${side}`,
            label: `플랜지 ${i + 1}${j ? ` · ${j + 1}번째 직선부` : ""} · ${side === "LEFT" ? "왼쪽" : "오른쪽"} 옆면 · 길이 ${st.length.toFixed(1)} mm`,
            length: st.length,
            used: used.has(`${i}:${j}:${side}`),
          }))
        : [],
    ),
  );
}

/** "angle, U|D, length[, radius]" lines as steps, or a Korean error message. */
export function sheetSteps(text: string): SheetStep[] | string {
  const out: SheetStep[] = [];
  for (const [n, raw] of text.split("\n").entries()) {
    const line = raw.trim();
    if (!line) continue;
    const [a, dir, len, r, ...rest] = line.split(",").map((x) => x.trim());
    const [angle, length] = [Number(a), Number(len)];
    const up = dir?.toUpperCase();
    if (rest.length || !(angle >= 1 && angle <= SHEET_MAX_ANGLE) || (up !== "U" && up !== "D") || len === undefined || len === "" || !(length >= 0 && length <= 10000))
      return `추가 굽힘 ${n + 1}행: "각도(1~${SHEET_MAX_ANGLE}), U 또는 D, 길이[, R]" 형식으로 입력하세요.`;
    const radius = r === undefined || r === "" ? null : Number(r);
    if (radius !== null && !(radius >= 0.01 && radius <= 1000)) return `추가 굽힘 ${n + 1}행: R은 0.01~1000 mm입니다.`;
    out.push({ angle, up: up === "U", length, ...(radius !== null ? { radius } : {}) });
  }
  return out.length > 7 ? "추가 굽힘은 7개까지입니다." : out;
}

/** API params of the sheet base form, or a Korean error message. */
export function sheetBaseParams(d: SheetDraft): SheetBaseParams | string {
  const sketch = Number(d.sketch);
  const t = Number(d.thickness);
  // blank R / K: the master data bend table for the material and thickness, else R = T, K = 0.44
  const r = d.radius.trim() === "" ? null : Number(d.radius);
  const k = d.k.trim() === "" ? null : Number(d.k);
  if (!Number.isInteger(sketch) || sketch < 1) return "스케치를 선택하세요.";
  if (!(t >= 0.05 && t <= 50)) return "두께는 0.05~50 mm입니다.";
  if (r !== null && !(r >= 0.01 && r <= 1000)) return "굽힘 반경은 0.01~1000 mm입니다 (비우면 기준정보 표, 없으면 두께와 같음).";
  if (k !== null && !(k >= 0 && k <= 1)) return "K-factor는 0~1입니다 (비우면 기준정보 표, 없으면 0.44).";
  return { sketch_feature_id: sketch, thickness: t, bend_radius: r, k_factor: k, ...(d.material ? { material_code: d.material } : {}) };
}

/** "u, v" lines as profile points, or a Korean error message. */
export function sheetProfile(text: string): [number, number][] | string {
  const pts: [number, number][] = [];
  for (const [n, raw] of text.split("\n").entries()) {
    if (!raw.trim()) continue;
    const xs = raw.split(",").map((x) => x.trim());
    const [u, v] = xs.map(Number);
    if (xs.length !== 2 || xs.some((x) => x === "") || !Number.isFinite(u) || !Number.isFinite(v)) return `단면 ${n + 1}행: "u, v" 두 숫자를 입력하세요.`;
    pts.push([u, v]);
  }
  if (pts.length < 2 || pts.length > 9) return "단면은 점 2~9개입니다.";
  if (pts[0][0] !== 0 || pts[0][1] !== 0) return "단면의 첫 점은 0, 0(외곽 변)입니다.";
  return pts;
}

/** API params of the flange form, or a Korean error message. */
export function sheetFlangeParams(d: SheetDraft, edges: SheetEdge[], info?: SheetInfo): SheetFlangeParams | string {
  const target = fin(d.target);
  const profile = d.style === "CONTOUR" && d.profile.trim() ? sheetProfile(d.profile) : null;
  if (typeof profile === "string") return profile;
  const length = profile && !d.length.trim() ? 0 : fin(d.length);
  const angle = profile && !d.angle.trim() ? 90 : fin(d.angle);
  const [s, e] = [fin(d.insetStart), fin(d.insetEnd)];
  if (!Number.isInteger(target) || target < 1) return "판금 형상을 선택하세요.";
  let where: Pick<SheetFlangeParams, "edge" | "parent_feature_id" | "parent_step" | "parent_side">;
  let width: number;
  if (d.side) {
    const side = sheetSides(info).find((x) => x.key === d.side);
    if (!side) return "플랜지를 붙일 옆면을 선택하세요.";
    const [pid, step, lr] = d.side.split(":");
    where = { parent_feature_id: Number(pid), parent_step: Number(step), parent_side: lr as "LEFT" | "RIGHT" };
    width = side.length;
  } else {
    const edIdx = fin(d.edge);
    const ed = Number.isInteger(edIdx) ? edges.find((x) => x.index === edIdx) : undefined;
    if (!ed) return "플랜지를 붙일 변을 선택하세요.";
    where = { edge: ed.index };
    width = ed.length;
  }
  if (!profile && !(length >= 0 && length <= 10000)) return "직선부 길이는 0 이상입니다.";
  if (!profile && !(angle >= 1 && angle <= SHEET_MAX_ANGLE)) return `굽힘 각도는 1~${SHEET_MAX_ANGLE}도입니다.`;
  if (!(s >= 0 && e >= 0) || s + e >= width) return "들여쓰기 합이 변 길이보다 작아야 합니다.";
  const radius = d.flangeRadius.trim() === "" ? null : fin(d.flangeRadius);
  if (radius !== null && !(radius >= 0.01 && radius <= 1000)) return "굽힘 반경은 0.01~1000 mm입니다 (비우면 판의 값).";
  const steps = profile ? [] : sheetSteps(d.steps);
  if (typeof steps === "string") return steps;
  if (steps.length && length === 0) return "굽힘 사이에는 직선부가 있어야 합니다.";
  const more: Partial<SheetFlangeParams> = {};
  const [rw, rd] = [fin(d.reliefWidth), fin(d.reliefDepth)];
  for (const end of ["start", "end"] as const) {
    const type = end === "start" ? d.reliefStart : d.reliefEnd;
    const [miter, close] = end === "start" ? [d.miterStart, d.closeStart] : [d.miterEnd, d.closeEnd];
    if ((type || miter.trim() || close.trim()) && d.side) return "릴리프·마이터·닫힌 모서리는 베이스 외곽 변의 플랜지에만 넣을 수 있습니다.";
    if (type) {
      if (!(rw >= 0.01 && rw <= 1000 && rd >= 0.01 && rd <= 1000)) return "릴리프 폭·깊이는 0.01~1000 mm입니다.";
      if (type === "ROUND" && rd < rw / 2) return "둥근 릴리프 깊이는 폭의 절반 이상입니다.";
      if ((type === "RECT" || type === "ROUND") && (end === "start" ? s : e) < rw) return "슬롯 릴리프는 그 쪽 들여쓰기가 릴리프 폭 이상이어야 합니다.";
      more[`relief_${end}`] = { type, width: rw, depth: rd };
    }
    for (const [key, text, name] of [[`miter_${end}`, miter, "마이터 간격"], [`close_${end}`, close, "닫힌 모서리 연장"]] as const) {
      if (!text.trim()) continue;
      const v = Number(text);
      if (!(v >= 0 && v <= 200)) return `${name}은 0~200 mm입니다.`;
      more[key] = v;
    }
  }
  return {
    target_feature_id: target,
    ...where,
    length,
    angle,
    up: d.up,
    inset_start: s,
    inset_end: e,
    ...(radius !== null ? { radius } : {}),
    ...(steps.length ? { steps } : {}),
    ...(profile ? { profile } : {}),
    ...(d.style !== "FLANGE" ? { style: d.style } : {}),
    ...more,
  };
}

// plan §23 S6~S8: surface (sheet body) features
export const SURF_LABEL = {
  SURF_EXTRUDE: "돌출 곡면 (열린 스케치)",
  SURF_REVOLVE: "회전 곡면 (열린 스케치)",
  SURF_LOFT: "로프트 곡면 (스케치 여러 개)",
  SURF_SWEEP: "스윕 곡면 (단면 + 경로)",
  SURF_BOUNDARY: "경계 곡면 (3~4변)",
  SURF_FILL: "채움 곡면 (점 입력 또는 몸체의 구멍 메우기)",
  SURF_OFFSET: "오프셋 곡면",
  SURF_EXTEND: "연장",
  SURF_TRIM: "자르기 (한쪽만 남김, 솔리드도 가능)",
  SURF_SPLIT: "분할 (양쪽 다 남김, 솔리드도 가능)",
  SURF_KNIT: "꿰매기 (닫히면 솔리드)",
  SURF_THICKEN: "두께 주기 (곡면 → 솔리드)",
  SURF_REPLACE: "면 교체",
  SURF_DELETE_FACE: "면 삭제 (고른 면을 뺀 곡면)",
  SURF_POLES: "제어점 편집 (NURBS 극점 이동·가중치)",
} as const;
export type SurfKind = keyof typeof SURF_LABEL;
export const isSurf = (f: Feature) => f.feature_type.startsWith("SURF_");
export type SurfDraft = {
  kind: SurfKind;
  sketch: string;
  sketch2: string; // sweep path
  ids: number[]; // loft sketches / knit bodies, in order
  target: string;
  tool: string; // replace: the body holding the new face; trim/split: the cutting surface
  cutter: "plane" | "sketch" | "tool"; // trim/split
  fillFrom: "points" | "body"; // fill: typed edge points, or the picked open edges of a body
  continuity: "G0" | "G1" | "G2"; // fill on a body: with the faces around the hole
  refs: Sig[]; // fill on a body: its edges; delete face: its faces
  distance: string; // extrude, offset, extend, thicken
  down: boolean;
  axis: AxisDraft;
  ruled: boolean;
  solid: boolean;
  edges: string; // one edge per line: "x,y,z; x,y,z; ..."
  origin: string;
  normal: string;
  keepNegative: boolean;
  faceIndex: string;
  moves: string; // poles: one move per line "i,j,dx,dy,dz" or "i,j,dx,dy,dz,w" (0-based net indices)
  insertU: string; // poles: knots to insert along u / v, comma separated
  insertV: string;
};
export const SURF_DEFAULT: SurfDraft = { kind: "SURF_EXTRUDE", sketch: "", sketch2: "", ids: [], target: "", tool: "", cutter: "plane", fillFrom: "points", continuity: "G1", refs: [], distance: "10", down: false, axis: { px: "0", py: "0", dx: "0", dy: "1", angle: "360" }, ruled: false, solid: false, edges: "", origin: "0,0,0", normal: "0,0,1", keepNegative: false, faceIndex: "0", moves: "", insertU: "", insertV: "" };

const vec3 = (text: string): V3 | null => {
  const xs = text.split(",").map((x) => x.trim());
  return xs.length === 3 && xs.every((x) => x !== "" && Number.isFinite(Number(x))) ? (xs.map(Number) as V3) : null;
};
const id = (text: string) => (Number.isInteger(Number(text)) && Number(text) >= 1 ? Number(text) : null);

/** API params of the surface form, or a Korean error message. */
export function surfParams(d: SurfDraft): Record<string, unknown> | string {
  const [sketch, target, dist] = [id(d.sketch), id(d.target), Number(d.distance)];
  const needSketch = "스케치를 선택하세요.";
  const needBody = "몸체를 선택하세요.";
  switch (d.kind) {
    case "SURF_EXTRUDE":
      if (!sketch) return needSketch;
      if (!(dist > 0 && dist <= 1e6)) return "거리는 0보다 커야 합니다.";
      return { sketch_feature_id: sketch, distance: dist, direction: d.down ? "-Z" : "+Z" };
    case "SURF_REVOLVE": {
      if (!sketch) return needSketch;
      const ax = revolveParams(d.axis);
      return typeof ax === "string" ? ax : { sketch_feature_id: sketch, ...ax };
    }
    case "SURF_LOFT":
      return d.ids.length >= 2 ? { sketch_ids: d.ids, ruled: d.ruled, solid: d.solid } : "스케치를 2개 이상 고르세요.";
    case "SURF_SWEEP": {
      const path = id(d.sketch2);
      return sketch && path && sketch !== path ? { profile_sketch_id: sketch, path_sketch_id: path, frenet: false } : "단면과 경로 스케치를 서로 다르게 고르세요.";
    }
    case "SURF_DELETE_FACE":
      if (!target) return needBody;
      return d.refs.length ? { target_feature_id: target, face_refs: d.refs } : "3D에서 지울 면을 고르세요.";
    case "SURF_POLES": {
      if (!target) return needBody;
      if (d.refs.length !== 1) return "3D에서 제어점을 고칠 면을 하나만 고르세요.";
      const moves: Record<string, unknown>[] = [];
      for (const [n, line] of d.moves.split("\n").filter((l) => l.trim()).entries()) {
        const xs = line.split(",").map((x) => x.trim());
        const [i, j] = [Number(xs[0]), Number(xs[1])];
        const rest = xs.slice(2).map(Number);
        const ok = (xs.length === 5 || xs.length === 6) && Number.isInteger(i) && Number.isInteger(j) && i >= 0 && j >= 0 && rest.every(Number.isFinite);
        if (!ok) return `이동 ${n + 1}: "i,j,dx,dy,dz" 또는 "i,j,dx,dy,dz,가중치" 형식으로 입력하세요.`;
        moves.push({ i, j, d: rest.slice(0, 3), ...(xs.length === 6 ? { w: rest[3] } : {}) });
      }
      const knots = (text: string) => text.split(",").map((x) => x.trim()).filter((x) => x !== "").map(Number);
      const [iu, iv] = [knots(d.insertU), knots(d.insertV)];
      if ([...iu, ...iv].some((x) => !Number.isFinite(x))) return "매듭은 쉼표로 구분한 숫자입니다.";
      if (!moves.length && !iu.length && !iv.length) return "이동하거나 매듭을 넣을 값을 입력하세요.";
      return { target_feature_id: target, face_refs: d.refs, moves, insert_u: iu, insert_v: iv };
    }
    case "SURF_BOUNDARY":
    case "SURF_FILL": {
      if (d.kind === "SURF_FILL" && d.fillFrom === "body") {
        if (!target) return needBody;
        return d.refs.length ? { target_feature_id: target, edge_refs: d.refs, continuity: d.continuity } : "3D에서 구멍 둘레의 모서리를 고르세요.";
      }
      const sets: V3[][] = [];
      for (const [n, line] of d.edges.split("\n").filter((l) => l.trim()).entries()) {
        const pts = line.split(";").map(vec3);
        if (pts.length < 2 || pts.some((p) => !p)) return `변 ${n + 1}: "x,y,z; x,y,z" 형식으로 점을 2개 이상 입력하세요.`;
        sets.push(pts as V3[]);
      }
      const [lo, hi] = d.kind === "SURF_BOUNDARY" ? [3, 4] : [2, 12];
      return sets.length >= lo && sets.length <= hi ? { edge_point_sets: sets } : `변은 ${lo}~${hi}개입니다 (한 줄에 한 변).`;
    }
    case "SURF_OFFSET":
    case "SURF_THICKEN":
      if (!target) return needBody;
      if (!Number.isFinite(dist) || dist === 0) return "값은 0이 아니어야 합니다 (음수 = 반대쪽).";
      return { target_feature_id: target, [d.kind === "SURF_OFFSET" ? "offset" : "thickness"]: dist };
    case "SURF_EXTEND":
      if (!target) return needBody;
      return dist > 0 ? { target_feature_id: target, distance: dist } : "거리는 0보다 커야 합니다.";
    case "SURF_TRIM":
    case "SURF_SPLIT": {
      const [o, n, tool] = [vec3(d.origin), vec3(d.normal), id(d.tool)];
      if (!target) return needBody;
      const keep = d.kind === "SURF_TRIM" ? { keep_side: d.keepNegative ? "negative" : "positive" } : {};
      if (d.cutter === "sketch") return sketch ? { target_feature_id: target, sketch_feature_id: sketch, ...keep } : needSketch;
      if (d.cutter === "tool") return tool && tool !== target ? { target_feature_id: target, tool_feature_id: tool, ...keep } : "자를 곡면을 몸체와 다르게 고르세요.";
      if (!o || !n || !n.some((x) => x !== 0)) return '평면의 점과 법선을 "x,y,z"로 입력하세요 (법선은 0이 아님).';
      return { target_feature_id: target, plane_origin: o, plane_normal: n, ...keep };
    }
    case "SURF_KNIT":
      return d.ids.length >= 2 ? { face_feature_ids: d.ids } : "곡면을 2개 이상 고르세요.";
    case "SURF_REPLACE": {
      const [tool, face] = [id(d.tool), Number(d.faceIndex)];
      if (!target || !tool || target === tool) return "몸체와 새 면을 서로 다르게 고르세요.";
      return Number.isInteger(face) && face >= 0 ? { target_feature_id: target, new_face_feature_id: tool, face_index: face } : "면 번호는 0 이상의 정수입니다.";
    }
  }
}

/** Blue (low) to red (high) vertex colours for analysis values; non-finite values are grey. */
export function rampColors(values: number[]): Float32Array {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const out = new Float32Array(values.length * 3);
  values.forEach((v, i) => {
    const t = !Number.isFinite(v) ? NaN : hi - lo < 1e-12 ? 0.5 : (v - lo) / (hi - lo);
    out.set(Number.isNaN(t) ? [0.5, 0.5, 0.5] : [t, 1 - Math.abs(2 * t - 1), 1 - t], i * 3);
  });
  return out;
}
