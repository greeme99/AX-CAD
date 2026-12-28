"use client";

import { WorkbenchBrand } from "@/components/shell/Brand";
import DesktopOnly from "@/components/DesktopOnly";
import { ResizablePanel } from "@/components/ResizablePanel";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, use, useEffect, useMemo, useState } from "react";
import CanvasViewport, { type RenderEntity } from "@/components/cad/CanvasViewport";
import DrawingDialog from "@/components/cad/DrawingDialog";
import FeatureTree from "@/components/cad/FeatureTree";
import FeatureTimeline from "@/components/cad/FeatureTimeline";
import { useSketchEditor, type SketchSession } from "@/components/cad/SketchEditor";
import ThreeViewport, { type Overlay, type RefPick } from "@/components/cad/ThreeViewport";
import { btn2, btnDanger, btnPrimary, Err, field, Field, link, Loading, Modal } from "@/components/ui";
import { api, ApiError, can, download, errText, type Doc, type List, type User } from "@/lib/api";
import { startBlank } from "@/lib/blank";
import {
  atBar,
  axisLine,
  booleanCandidates,
  COARSE,
  STANDARD_LABEL,
  type StandardKind,
  createBody,
  holeDraftFromCopilot,
  isSheet,
  isSurf,
  type SheetDraft,
  failedDependent,
  featureName,
  holeText,
  isMach,
  MACH_DEFAULT,
  MACH_LABEL,
  machDraftOf,
  machiningParams,
  massKg,
  OP_SYMBOL,
  PAD_DEFAULT,
  PAD_MODE_LABEL,
  padDraftOf,
  padParams,
  pickWhat,
  pitches,
  PRIM_DEFAULT,
  PRIM_DIMS,
  PRIM_UNIT,
  PRIM_LABEL,
  primDraftOf,
  gearDims,
  primitiveParams,
  revolveParams,
  rollbackBar,
  type AxisDraft,
  type BooleanOp,
  type Direction,
  type Feature,
  type HoleInfo,
  type MachDraft,
  type MachKind,
  type PadDraft,
  type PadMode,
  type PrimDraft,
  type PrimKind,
  type TreeNode,
  type UpTo,
} from "@/lib/cad/features";
import { batchPlan, batchRows, profileLayers, type BatchRow } from "@/lib/cad/batchExtrude";
import { lewis, loadProblem, pair, span } from "@/lib/cad/gearCalc";
import { distToPaths, hitPaths, toPaths } from "@/lib/cad/geom";
import { sigKey, type MeshJson, type Sig } from "@/lib/cad/mesh";
import { parseFrom2dParams, pickAllClosedProfiles } from "@/lib/cad/modelFlow";
import { facePlane, geomOf, planeName, PLANES, type PlaneName, type V3 } from "@/lib/cad/sketch";
import type { Extents, Pt } from "@/lib/cad/view";
import { parseSelect } from "@/lib/quote";
import { useApi } from "@/lib/useApi";
import { CopilotToggle, useCopilotHandlers } from "@/components/copilot/CopilotProvider";
import { LispError, runLisp } from "@/lib/cad/lisp";
import { primitives } from "@/lib/cad/lisp3d";
import type { LispRun } from "@/lib/copilot";
import AssemblyWorkbench from "@/components/cad/AssemblyWorkbench";
import Photo3dDialog from "@/components/cad/Photo3dDialog";
import CaeQuickPanel from "@/components/cad/CaeQuickPanel";
import CaeResultOverlay from "@/components/cad/CaeResultOverlay";
import CamQuickPanel, { CamPathView } from "@/components/cad/CamQuickPanel";
import StockMapView, { type StockMap } from "@/components/cad/StockMapView";
import type { CamToolpathData } from "@/lib/cad/cam";
import type { CaeResultData } from "@/lib/cad/cae";
import type { Object3D } from "three";
import SheetDialog from "@/components/cad/SheetDialog";
import SurfaceDialog, { SurfaceAnalysis, type Cloud } from "@/components/cad/SurfaceDialog";

type RenderData = { extents: Extents; layers: { name: string; visible: boolean }[]; entities: RenderEntity[] };
type SketchKind = "EXTRUDE" | "REVOLVE";
type BoolDraft = { op: BooleanOp; target: string; tool: string };

const PROFILE_TYPES = ["LINE", "ARC", "CIRCLE", "LWPOLYLINE"];
// STEP/IGES keep names and assembly; STL (3D print, CAM) and BREP (OCCT native) carry the bodies only
const EXPORT_EXT = { STEP: "step", IGES: "igs", STL: "stl", BREP: "brep" } as const;
type ExportFmt = keyof typeof EXPORT_EXT;
const NOOP = () => {};
const MAX_PICKS = 10; // core/geometry/measure3d.MAX_PICKS

type MeasureItem = { kind: string; length?: number; area?: number; radius?: number };
type Measured = { items: MeasureItem[]; distance?: number; angle_deg?: number; body: { volume_mm3: number; surface_area_mm2: number; center: V3 } };
type Material = { material_code: string; material_name: string | null; density_g_cm3: number };

// Track 8 P2-5 FreeCAD Measure: picks on one body, their sizes, distance and angle, and the body's mass
function MeasurePanel({ bodyId, picks, onClose }: { bodyId: number; picks: Sig[]; onClose: () => void }) {
  const [res, setRes] = useState<Measured | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mat, setMat] = useState("");
  const materials = useApi<List<Material>>("/materials").data?.items ?? [];
  const keyOf = picks.map(sigKey).join(";");
  useEffect(() => {
    let live = true;
    api<Measured>(`/features/${bodyId}/measure`, { method: "POST", json: { picks: picks.map((sig) => ({ what: pickWhat(sig), sig })) } }).then(
      (r) => live && (setRes(r), setError(null)),
      (e) => live && setError(errText(e)),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyOf stands for the picks
  }, [bodyId, keyOf]);
  const density = materials.find((x) => x.material_code === mat)?.density_g_cm3;
  const r3 = (v: number) => num(Math.round(v * 1000) / 1000);
  return (
    <section role="dialog" aria-label="측정" className="absolute top-3 right-3 w-72 space-y-2 rounded-md border border-line bg-card p-3 text-sm shadow">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-foreground">측정</h3>
        <button type="button" onClick={onClose} className={btn2}>
          닫기
        </button>
      </div>
      <p className="text-xs text-muted-foreground">모서리·면을 클릭해 고르세요. 둘을 고르면 거리와 각도를 잽니다.</p>
      <Err text={error} />
      {res && (
        <dl className="space-y-1">
          {res.items.map((it, i) => (
            <Metric key={i} label={`${i + 1}. ${it.area != null ? "면" : "모서리"} ${it.kind}`} value={`${it.area != null ? `${r3(it.area)} mm²` : `${r3(it.length ?? 0)} mm`}${it.radius != null ? ` · R${r3(it.radius)}` : ""}`} />
          ))}
          {res.distance != null && <Metric label="거리" value={`${r3(res.distance)} mm`} />}
          {res.angle_deg != null && <Metric label="각도" value={`${r3(res.angle_deg)}°`} />}
          <Metric label="부피" value={`${r3(res.body.volume_mm3)} mm³`} />
          <Metric label="표면적" value={`${r3(res.body.surface_area_mm2)} mm²`} />
          <Metric label="무게중심" value={res.body.center.map(r3).join(", ")} />
          {density != null && <Metric label="질량" value={`${massKg(res.body.volume_mm3, density).toFixed(4)} kg`} />}
        </dl>
      )}
      <Field label="재질 (기준정보 밀도)">
        <select value={mat} onChange={(e) => setMat(e.target.value)} className={field}>
          <option value="">{materials.length ? "선택" : "활성 기준정보에 재질이 없습니다"}</option>
          {materials.map((x) => (
            <option key={x.material_code} value={x.material_code}>
              {x.material_code}
              {x.material_name ? ` ${x.material_name}` : ""} · {x.density_g_cm3} g/cm³
            </option>
          ))}
        </select>
      </Field>
    </section>
  );
}

/** Cosmetic thread (FreeCAD shows a circle at the major diameter): one per tapped hole, at the hole mouth. */
function threadOverlays(h: HoleInfo | undefined): Overlay[] {
  if (!h?.thread) return [];
  const r = h.thread.major / 2;
  const ring = Array.from({ length: 33 }, (_, i): Pt => [r * Math.cos((i * Math.PI) / 16), r * Math.sin((i * Math.PI) / 16)]);
  const up = h.axis.map((a) => -a) as V3; // out of the material
  return h.centers.map((c) => {
    const pl = facePlane(c.map((v, k) => v + up[k] * 0.02) as V3, up); // just above the face: no z-fighting
    return { plane: pl, paths: [{ pts: ring, color: "preview" as const }] };
  });
}
const NO_SNAPS = new Set<never>();
const MAX_IMPORT_BYTES = 100 * 1024 ** 2;
const MAX_STL_BYTES = 50 * 1024 ** 2;
const AXIS_Y: AxisDraft = { px: "0", py: "0", dx: "0", dy: "1", angle: "360" };
const num = (n: number) => n.toLocaleString("ko-KR", { maximumFractionDigits: 2 });
const dangling = (e: unknown): Pt[] => {
  const d = e instanceof ApiError && e.code === "GEOM_OPEN_WIRE" ? (e.details as { dangling?: unknown } | undefined)?.dangling : null;
  return Array.isArray(d) ? d.filter((p): p is Pt => Array.isArray(p) && p.length >= 2 && p.every(Number.isFinite)) : [];
};
// Track 8 P2-2: an up-to face is picked on a body in the 3D view (the dialog hides meanwhile)
type PickFace = (pick: (u: UpTo) => void, cancel: () => void, hint?: string) => void;
// Track 8 P2-4: edges / faces of one body picked in the 3D view
type PickRefs = (bodyId: number, mode: "EDGE" | "FACE", initial: Sig[], done: (refs: Sig[]) => void, cancel: () => void) => void;
type MachPicks = { onPickRefs: PickRefs; onPickFace: PickFace; sketches: Feature[] };
const booleanOf = (b: BoolDraft) =>
  !b.target || !b.tool ? "대상과 도구 형상을 선택하세요." : b.target === b.tool ? "대상과 도구는 서로 달라야 합니다." : { op: b.op, target_feature_id: Number(b.target), tool_feature_id: Number(b.tool) };
const axisOf = (p: { axis_point: Pt; axis_dir: Pt; angle_deg: number }): AxisDraft => ({ px: String(p.axis_point[0]), py: String(p.axis_point[1]), dx: String(p.axis_dir[0]), dy: String(p.axis_dir[1]), angle: String(p.angle_deg) });

/** API error text; a dependent BOOLEAN failure names that feature (the whole change was rolled back). */
function failText(e: unknown, features: Feature[]) {
  const dep = e instanceof ApiError ? failedDependent(e.details) : null;
  const f = features.find((x) => x.feature_id === dep);
  return f ? `${featureName(f)} 재생성 실패로 변경이 취소되었습니다: ${errText(e)}` : errText(e);
}

// FreeCAD Pad / Pocket length options; up-to-face only where a face can be picked, through-all for pockets
function PadFields({ v, onChange, pocket, onPickFace }: { v: PadDraft; onChange: (v: PadDraft) => void; pocket?: boolean; onPickFace?: (pick: (u: UpTo) => void) => void }) {
  const modes = (Object.keys(PAD_MODE_LABEL) as PadMode[]).filter((m) => (m !== "THROUGH_ALL" || pocket) && (m !== "UP_TO_FACE" || onPickFace));
  const num = (k: "distance" | "distance2" | "taper" | "offset", label: string) => (
    <Field label={label}>
      <input type="number" step="any" value={v[k] ?? ""} onChange={(e) => onChange({ ...v, [k]: e.target.value })} className={`${field} font-mono`} />
    </Field>
  );
  return (
    <div className="space-y-2">
      <div className="flex gap-3">
        <Field label="길이 방식">
          <select value={v.mode} onChange={(e) => onChange({ ...v, mode: e.target.value as PadMode })} className={field}>
            {modes.map((m) => (
              <option key={m} value={m}>
                {PAD_MODE_LABEL[m]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="방향">
          <select value={v.direction} onChange={(e) => onChange({ ...v, direction: e.target.value as Direction })} className={field}>
            <option value="+Z">+Z</option>
            <option value="-Z">−Z</option>
          </select>
        </Field>
      </div>
      {(v.mode === "LENGTH" || v.mode === "SYMMETRIC" || v.mode === "TWO_SIDED") && (
        <div className="flex gap-3">
          {num("distance", v.mode === "SYMMETRIC" ? "전체 거리 (mm)" : "거리 (mm)")}
          {v.mode === "TWO_SIDED" && num("distance2", "반대쪽 거리 (mm)")}
        </div>
      )}
      {v.mode === "UP_TO_FACE" && onPickFace && (
        <div className="flex items-center gap-2 text-sm">
          <button type="button" onClick={() => onPickFace((u) => onChange({ ...v, upTo: u }))} className={btn2}>
            {v.upTo ? "면 다시 고르기" : "3D 화면에서 면 고르기"}
          </button>
          <span className="font-mono text-xs text-muted-foreground">{v.upTo ? `점 ${v.upTo.origin.map(num1).join(", ")}` : "면이 선택되지 않았습니다"}</span>
        </div>
      )}
      <div className="flex gap-3">
        {num("taper", "테이퍼 각도 (°, + 는 좁아짐)")}
        {!pocket && num("offset", "시작 높이 (mm, 평면에서 띄움)")}
      </div>
    </div>
  );
}
const num1 = (n: number) => String(Math.round(n * 10) / 10);

function PrimFields({ v, onChange, kindFixed }: { v: PrimDraft; onChange: (v: PrimDraft) => void; kindFixed?: boolean }) {
  return (
    <div className="space-y-2">
      <div className="flex gap-3">
        <Field label="형상">
          <select value={v.kind} disabled={kindFixed} onChange={(e) => onChange({ ...v, kind: e.target.value as PrimKind })} className={field}>
            {(Object.keys(PRIM_LABEL) as PrimKind[]).map((k) => (
              <option key={k} value={k}>
                {PRIM_LABEL[k]}
              </option>
            ))}
          </select>
        </Field>
        {v.kind !== "BOX" && v.kind !== "SPUR_GEAR" && (
          <Field label="축">
            <select value={v.axis} onChange={(e) => onChange({ ...v, axis: e.target.value as PrimDraft["axis"] })} className={field}>
              <option value="X">X</option>
              <option value="Y">Y</option>
              <option value="Z">Z</option>
            </select>
          </Field>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3">
        {PRIM_DIMS[v.kind].map(([k, label]) => {
          const unit = PRIM_UNIT[k] ?? "mm";
          return (
            <Field key={k} label={unit ? `${label} (${unit})` : label}>
              <input type="number" min={k === "angle_deg" ? "-360" : "0"} max={k === "angle_deg" ? "360" : undefined} step="any" value={v.dims[k] ?? ""} onChange={(e) => onChange({ ...v, dims: { ...v.dims, [k]: e.target.value } })} className={`${field} font-mono`} />
            </Field>
          );
        })}
      </div>
      <Field label={v.kind === "BOX" ? "기준 모서리 x,y,z" : v.kind === "SPHERE" || v.kind === "TORUS" ? "중심 x,y,z" : "밑면 중심 x,y,z"}>
        <input value={v.origin} onChange={(e) => onChange({ ...v, origin: e.target.value })} className={`${field} font-mono`} />
      </Field>
      {v.kind === "SPUR_GEAR" && <GearNote m={Number(v.dims.module)} z={Number(v.dims.teeth)} />}
    </div>
  );
}

// 12/23 Playbook-03: the gear's key diameters, so the user can check them before building
function GearNote({ m, z }: { m: number; z: number }) {
  if (!(m > 0) || !Number.isInteger(z) || z < 8) return null;
  const g = gearDims(m, z);
  const r = (n: number) => Math.round(n * 100) / 100;
  return (
    <p className="text-xs text-muted-foreground">
      인벌류트 평기어, 압력각 20°, Z축 방향 · 피치원 Ø{r(g.pitch)} · 이끝원 Ø{r(g.tip)} · 이뿌리원 Ø{r(g.root)} mm
    </p>
  );
}

// 12/23 Playbook-03 follow-up: the mating gear and a first strength check (Lewis), in the gear form
type Mate = { on: boolean; z2: string; power: string; rpm: string; allow: string };
const MATE_DEFAULT: Mate = { on: false, z2: "40", power: "1.5", rpm: "1500", allow: "200" };
const r2 = (n: number) => n.toLocaleString("ko-KR", { maximumFractionDigits: 2 });

function GearPair({ v, mate, onChange }: { v: PrimDraft; mate: Mate; onChange: (m: Mate) => void }) {
  const [m, z1, b] = [Number(v.dims.module), Number(v.dims.teeth), Number(v.dims.height)];
  const z2 = Number(mate.z2);
  const ok = m > 0 && Number.isInteger(z1) && z1 >= 8 && Number.isInteger(z2) && z2 >= 8 && z2 <= 200;
  const load = { m, z: z1, faceWidth: b, powerKw: Number(mate.power), rpm: Number(mate.rpm), allowMpa: Number(mate.allow) };
  const problem = ok ? loadProblem(load) ?? loadProblem({ ...load, z: z2 }) : "맞물릴 기어 잇수는 8~200개의 정수입니다";
  const pr = ok ? pair(m, z1, z2) : null;
  const g1 = ok && !problem ? lewis(load) : null;
  const g2 = ok && !problem && pr ? lewis({ ...load, z: z2, rpm: load.rpm / pr.ratio }) : null;
  const sp = ok ? [span(m, z1), span(m, z2)] : null;
  const set = (k: keyof Mate) => (e: React.ChangeEvent<HTMLInputElement>) => onChange({ ...mate, [k]: k === "on" ? e.target.checked : e.target.value });
  return (
    <fieldset className="space-y-2 rounded-md border border-line p-2 text-xs">
      <legend className="px-1 font-medium text-foreground">맞물림·강도 (Lewis 식, 초기 검토용)</legend>
      <div className="grid grid-cols-2 gap-2">
        <Field label="맞물릴 기어 잇수 z2">
          <input type="number" min="8" max="200" value={mate.z2} onChange={set("z2")} className={`${field} font-mono`} />
        </Field>
        <Field label="전달 동력 (kW)">
          <input type="number" min="0" step="any" value={mate.power} onChange={set("power")} className={`${field} font-mono`} />
        </Field>
        <Field label="이 기어 회전수 (rpm)">
          <input type="number" min="0" step="any" value={mate.rpm} onChange={set("rpm")} className={`${field} font-mono`} />
        </Field>
        <Field label="허용 굽힘응력 (MPa, 재질·열처리 기준)">
          <input type="number" min="0" step="any" value={mate.allow} onChange={set("allow")} className={`${field} font-mono`} />
        </Field>
      </div>
      {pr && sp && (
        <p className="text-muted-foreground">
          중심거리 <b className="font-mono">{r2(pr.center)} mm</b> · 잇수비 {r2(pr.ratio)} · 걸치기 이두께 W(k={sp[0].k}) {sp[0].w.toFixed(3)} / W(k={sp[1].k}) {sp[1].w.toFixed(3)} mm
        </p>
      )}
      {problem && <p className="text-[var(--color-warning-text)]">{problem}</p>}
      {g1 && g2 && (
        <p>
          접선력 {r2(g1.ft)} N · 피치선 속도 {r2(g1.v)} m/s · 맞물림 주파수 {r2(g1.meshHz)} Hz
          <br />
          굽힘응력 이 기어 <b className="font-mono">{r2(g1.stress!)} MPa</b> (안전율 {r2(g1.safety!)}) · 맞물릴 기어 <b className="font-mono">{r2(g2.stress!)} MPa</b> (안전율 {r2(g2.safety!)})
        </p>
      )}
      <label className="flex items-center gap-2 text-foreground">
        <input type="checkbox" checked={mate.on} onChange={set("on")} /> 맞물릴 기어도 함께 만들기 (+X 방향 중심거리에, 이가 맞도록 회전)
      </label>
    </fieldset>
  );
}

// Track 8 P2-2: FreeCAD Part primitives as new bodies
function PrimitiveDialog({ docId, onClose, onDone, inline }: { docId: string; onClose: () => void; onDone: (id: number) => void; inline?: boolean }) {
  const [v, setV] = useState<PrimDraft>(PRIM_DEFAULT);
  const [mate, setMate] = useState<Mate>(MATE_DEFAULT);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const p = primitiveParams(v);
    if (typeof p === "string") return setError(p);
    const z2 = Number(mate.z2);
    const withMate = p.kind === "SPUR_GEAR" && mate.on;
    if (withMate && !(Number.isInteger(z2) && z2 >= 8 && z2 <= 200)) return setError("맞물릴 기어 잇수는 8~200개의 정수입니다.");
    setBusy(true);
    setError(null);
    try {
      const first = (await createFeature(docId, "PRIMITIVE", p)).feature_id;
      if (withMate) {
        const pr = pair(p.module!, p.teeth!, z2);
        // gear 2 turns the other way, by z1/z2 of gear 1's turn
        const turn = pr.angleDeg - ((p.angle_deg ?? 0) * p.teeth!) / z2;
        const angle = Math.round((((turn % 360) + 540) % 360 - 180) * 1e6) / 1e6;
        const origin: [number, number, number] = [p.origin[0] + pr.center, p.origin[1], p.origin[2]];
        await createFeature(docId, "PRIMITIVE", { ...p, teeth: z2, origin, ...(angle ? { angle_deg: angle } : { angle_deg: undefined }) });
      }
      onDone(first);
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="원시 형상" onClose={onClose} inline={inline}>
      <form onSubmit={submit} className="space-y-3">
        <PrimFields v={v} onChange={setV} />
        {v.kind === "SPUR_GEAR" && <GearPair v={v} mate={mate} onChange={setMate} />}
        <Err text={error} />
        <Actions busy={busy} onClose={onClose} />
      </form>
    </Modal>
  );
}

// Track 8 P4-5: a purchased standard part (no body): listed in the BOM, quoted at its purchase price
function StandardDialog({ docId, onClose, onDone, inline }: { docId: string; onClose: () => void; onDone: (id: number) => void; inline?: boolean }) {
  const [kind, setKind] = useState<StandardKind>("HEX_BOLT");
  const [size, setSize] = useState("M8");
  const [length, setLength] = useState("25");
  const [qty, setQty] = useState("4");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const bolt = kind.endsWith("BOLT");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const n = Number(qty);
    const len = Number(length);
    if (!Number.isInteger(n) || n < 1) return setError("수량은 1 이상의 정수입니다");
    if (bolt && !(len > 0 && len <= 1000)) return setError("볼트 길이(mm)를 입력하세요");
    setBusy(true);
    setError(null);
    try {
      onDone((await createFeature(docId, "STANDARD", { kind, size, length: bolt ? len : null, qty: n })).feature_id);
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="규격품" onClose={onClose} inline={inline}>
      <form onSubmit={submit} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="종류">
            <select value={kind} onChange={(e) => setKind(e.target.value as StandardKind)} className={field}>
              {Object.entries(STANDARD_LABEL).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="호칭">
            <select value={size} onChange={(e) => setSize(e.target.value)} className={field}>
              {Object.keys(COARSE).map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>
          {bolt && (
            <Field label="길이 (mm)">
              <input value={length} onChange={(e) => setLength(e.target.value)} className={field} />
            </Field>
          )}
          <Field label="수량 (1세트당)">
            <input value={qty} onChange={(e) => setQty(e.target.value)} className={field} />
          </Field>
        </div>
        <p className="text-xs text-muted-foreground">형상은 만들지 않습니다. BOM에 품목코드(예: HB-M8x25)로 들어가고, 견적은 기준정보의 같은 코드 구매 단가로 계산합니다.</p>
        <Err text={error} />
        <Actions busy={busy} onClose={onClose} />
      </form>
    </Modal>
  );
}

function AxisAngle({ v, onChange }: { v: AxisDraft; onChange: (v: AxisDraft) => void }) {
  const input = (k: keyof AxisDraft, label: string) => (
    <Field label={label}>
      <input type="number" step="any" value={v[k]} onChange={(e) => onChange({ ...v, [k]: e.target.value })} className={`${field} font-mono`} />
    </Field>
  );
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-3">
        {input("px", "축 기준점 X (mm)")}
        {input("py", "축 기준점 Y (mm)")}
        {input("dx", "축 방향 X")}
        {input("dy", "축 방향 Y")}
      </div>
      <div className="flex items-end gap-3">
        {input("angle", "각도 (°)")}
        <button type="button" onClick={() => onChange({ ...v, dx: "1", dy: "0" })} className={`${btn2} whitespace-nowrap`}>
          X축
        </button>
        <button type="button" onClick={() => onChange({ ...v, dx: "0", dy: "1" })} className={`${btn2} whitespace-nowrap`}>
          Y축
        </button>
      </div>
    </div>
  );
}

function BooleanFields({ v, candidates, onChange }: { v: BoolDraft; candidates: Feature[]; onChange: (v: BoolDraft) => void }) {
  const pick = (k: "target" | "tool", label: string) => (
    <Field label={label}>
      <select value={v[k]} onChange={(e) => onChange({ ...v, [k]: e.target.value })} className={field}>
        <option value="">선택</option>
        {candidates.map((f) => (
          <option key={f.feature_id} value={f.feature_id}>
            {featureName(f)}
          </option>
        ))}
      </select>
    </Field>
  );
  return (
    <div className="space-y-3">
      <Field label="연산">
        <select value={v.op} onChange={(e) => onChange({ ...v, op: e.target.value as BooleanOp })} className={field}>
          <option value="FUSE">합집합 (Fuse {OP_SYMBOL.FUSE})</option>
          <option value="CUT">차집합 (Cut {OP_SYMBOL.CUT})</option>
          <option value="COMMON">교집합 (Common {OP_SYMBOL.COMMON})</option>
        </select>
      </Field>
      <div className="flex gap-3">
        {pick("target", "대상 형상")}
        {pick("tool", "도구 형상")}
      </div>
    </div>
  );
}

const EDGE_LABEL = { VERTICAL: "수직 모서리 (외곽 코너)", TOP: "윗면 모서리", BOTTOM: "아랫면 모서리", ALL: "모든 모서리" } as const;
const SIZE_LABEL: Record<MachKind, string> = { FILLET: "반지름 (mm)", CHAMFER: "거리 (mm)", HOLE: "직경 (mm)", PATTERN: "", MIRROR: "", SHELL: "벽 두께 (mm)", DRAFT: "" };

const EDGE_SRC = { RULE: "규칙으로", EDGES: "3D에서 모서리 선택", FACES: "3D에서 면 선택 (면의 모든 모서리)" } as const;
const HEAD_LABEL = { NONE: "없음", COUNTERBORE: "카운터보어 (KS B 1003 볼트 머리)", COUNTERSINK: "접시 (90°)" } as const;
const FIT_LABEL = { FINE: "정밀 (1급)", MEDIUM: "보통 (2급)", COARSE: "거침 (3급)" } as const;

/** "3D에서 선택 (n개)" button: hands the target body to the 3D view's pick mode */
function PickButton({ v, mode, pk, onChange }: { v: MachDraft; mode: "EDGE" | "FACE"; pk: MachPicks; onChange: (v: MachDraft) => void }) {
  const body = Number(v.target);
  return (
    <div className="flex items-center gap-2 text-sm">
      <button type="button" disabled={!body} title={body ? undefined : "대상 형상을 먼저 고르세요"} onClick={() => pk.onPickRefs(body, mode, v.refs, (refs) => onChange({ ...v, refs }), NOOP)} className={btn2}>
        3D에서 {mode === "EDGE" ? "모서리" : "면"} 고르기
      </button>
      <span className={v.refs.length ? "text-body" : "text-muted-foreground"}>{v.refs.length ? `${v.refs.length}개 선택됨` : "선택 없음"}</span>
    </div>
  );
}

// Track 8 P2-4 hole wizard: KS/ISO metric size or a plain diameter, placed by x,y, on a face, or at a sketch's points
function HoleFields({ v, pk, onChange }: { v: MachDraft; pk: MachPicks; onChange: (v: MachDraft) => void }) {
  const set = (k: keyof MachDraft) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => onChange({ ...v, [k]: e.target.value });
  const spec = v.holeBy === "SPEC";
  return (
    <>
      <div className="flex gap-3">
        <Field label="구멍 지정">
          <select value={v.holeBy} onChange={set("holeBy")} className={field}>
            <option value="SPEC">KS 미터 규격 (나사·볼트 구멍)</option>
            <option value="DIAMETER">직경 직접 입력</option>
          </select>
        </Field>
        {!spec && (
          <Field label="직경 (mm)">
            <input inputMode="decimal" value={v.size} onChange={set("size")} className={field} />
          </Field>
        )}
      </div>
      {spec && (
        <>
          <div className="flex gap-3">
            <Field label="종류">
              <select value={v.holeKind} onChange={set("holeKind")} className={field}>
                <option value="TAPPED">탭 (암나사)</option>
                <option value="CLEARANCE">볼트 구멍</option>
              </select>
            </Field>
            <Field label="호칭">
              <select value={v.holeSize} onChange={(e) => onChange({ ...v, holeSize: e.target.value, pitch: "" })} className={field}>
                {Object.keys(COARSE).map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </Field>
            {v.holeKind === "TAPPED" ? (
              <Field label="피치">
                <select value={v.pitch} onChange={set("pitch")} className={field}>
                  {pitches(v.holeSize).map((p, i) => (
                    <option key={p} value={i ? String(p) : ""}>
                      {p} {i ? "가는 나사" : "보통 나사"}
                    </option>
                  ))}
                </select>
              </Field>
            ) : (
              <Field label="등급">
                <select value={v.fit} onChange={set("fit")} className={field}>
                  {(Object.keys(FIT_LABEL) as (keyof typeof FIT_LABEL)[]).map((k) => (
                    <option key={k} value={k}>
                      {FIT_LABEL[k]}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </div>
          <div className="flex gap-3">
            <Field label="머리 자리">
              <select value={v.head} onChange={set("head")} className={field}>
                {(Object.keys(HEAD_LABEL) as (keyof typeof HEAD_LABEL)[]).map((k) => (
                  <option key={k} value={k}>
                    {HEAD_LABEL[k]}
                  </option>
                ))}
              </select>
            </Field>
            {v.head !== "NONE" && (
              <Field label="머리 지름 (비우면 표준)">
                <input inputMode="decimal" value={v.headDia} onChange={set("headDia")} className={field} />
              </Field>
            )}
            {v.head === "COUNTERBORE" && (
              <Field label="머리 깊이 (비우면 표준)">
                <input inputMode="decimal" value={v.headDepth} onChange={set("headDepth")} className={field} />
              </Field>
            )}
          </div>
        </>
      )}
      <div className="flex gap-3">
        <Field label="깊이 (mm, 비우면 관통)">
          <input inputMode="decimal" value={v.depth} onChange={set("depth")} className={field} />
        </Field>
        {spec && v.holeKind === "TAPPED" && (
          <Field label="나사 깊이 (비우면 구멍 깊이)">
            <input inputMode="decimal" value={v.threadDepth} onChange={set("threadDepth")} className={field} />
          </Field>
        )}
      </div>
      <Field label="구멍 위치">
        <select value={v.posBy} onChange={(e) => onChange({ ...v, posBy: e.target.value as MachDraft["posBy"], positions: e.target.value === "FACE" && !v.holePlane ? "0,0" : v.positions })} className={field}>
          <option value="XY">윗면에 x,y 좌표</option>
          <option value="FACE">3D에서 고른 면 (클릭한 점 기준 x,y)</option>
          <option value="SKETCH">스케치의 점·원 중심</option>
        </select>
      </Field>
      {v.posBy === "SKETCH" ? (
        <Field label="스케치">
          <select value={v.holeSketch} onChange={set("holeSketch")} className={field}>
            <option value="">선택</option>
            {pk.sketches.map((f) => (
              <option key={f.feature_id} value={f.feature_id}>
                {featureName(f)}
              </option>
            ))}
          </select>
        </Field>
      ) : (
        <>
          {v.posBy === "FACE" && (
            <div className="flex items-center gap-2 text-sm">
              <button type="button" onClick={() => pk.onPickFace((u) => onChange({ ...v, holePlane: facePlane(u.origin, u.normal) }), NOOP, "구멍을 뚫을 평평한 면을 클릭하세요 (Esc 취소)")} className={btn2}>
                3D에서 면 고르기
              </button>
              <span className={v.holePlane ? "text-body" : "text-muted-foreground"}>{v.holePlane ? planeName(v.holePlane) : "선택 없음"}</span>
            </div>
          )}
          <Field label={`위치 x,y (여러 개는 ; 로 구분${v.posBy === "XY" ? ", 윗면에서 아래로 뚫음" : ""})`}>
            <input value={v.positions} onChange={set("positions")} className={field} />
          </Field>
        </>
      )}
    </>
  );
}

// FreeCAD PartDesign-style machining on one body: the fields of the chosen kind
function MachiningFields({ v, candidates, onChange, kindFixed, pk }: { v: MachDraft; candidates: Feature[]; onChange: (v: MachDraft) => void; kindFixed?: boolean; pk: MachPicks }) {
  const set = (k: keyof MachDraft) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => onChange({ ...v, [k]: e.target.value });
  return (
    <div className="space-y-3">
      <div className="flex gap-3">
        {!kindFixed && (
          <Field label="가공">
            <select value={v.kind} onChange={(e) => onChange({ ...v, kind: e.target.value as MachKind, angle: e.target.value === "DRAFT" && v.angle === "360" ? "3" : v.angle })} className={field}>
              {(Object.keys(MACH_LABEL) as MachKind[]).map((k) => (
                <option key={k} value={k}>
                  {MACH_LABEL[k]}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="대상 형상">
          <select value={v.target} onChange={set("target")} className={field}>
            <option value="">선택</option>
            {candidates.map((f) => (
              <option key={f.feature_id} value={f.feature_id}>
                {featureName(f)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {SIZE_LABEL[v.kind] && v.kind !== "HOLE" && (
        <Field label={SIZE_LABEL[v.kind]}>
          <input inputMode="decimal" value={v.size} onChange={set("size")} className={field} />
        </Field>
      )}
      {(v.kind === "FILLET" || v.kind === "CHAMFER") && (
        <>
          <Field label="모서리 고르기">
            <select value={v.edgeSrc} onChange={(e) => onChange({ ...v, edgeSrc: e.target.value as MachDraft["edgeSrc"], refs: [] })} className={field}>
              {(Object.keys(EDGE_SRC) as (keyof typeof EDGE_SRC)[]).map((k) => (
                <option key={k} value={k}>
                  {EDGE_SRC[k]}
                </option>
              ))}
            </select>
          </Field>
          {v.edgeSrc === "RULE" ? (
            <Field label="모서리">
              <select value={v.edges} onChange={set("edges")} className={field}>
                {(Object.keys(EDGE_LABEL) as (keyof typeof EDGE_LABEL)[]).map((k) => (
                  <option key={k} value={k}>
                    {EDGE_LABEL[k]}
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <PickButton v={v} mode={v.edgeSrc === "EDGES" ? "EDGE" : "FACE"} pk={pk} onChange={onChange} />
          )}
        </>
      )}
      {v.kind === "HOLE" && <HoleFields v={v} pk={pk} onChange={onChange} />}
      {v.kind === "PATTERN" && (
        <>
          <div className="flex gap-3">
            <Field label="종류">
              <select value={v.patKind} onChange={set("patKind")} className={field}>
                <option value="LINEAR">직선 패턴</option>
                <option value="POLAR">원형 패턴 (Z축)</option>
              </select>
            </Field>
            <Field label="개수 (원본 포함)">
              <input inputMode="numeric" value={v.copies} onChange={set("copies")} className={field} />
            </Field>
          </div>
          {v.patKind === "LINEAR" ? (
            <Field label="간격 dx,dy,dz (mm)">
              <input value={v.step} onChange={set("step")} className={field} />
            </Field>
          ) : (
            <div className="flex gap-3">
              <Field label="회전 중심 x,y">
                <input value={v.center} onChange={set("center")} className={field} />
              </Field>
              <Field label="전체 각도 (°)">
                <input inputMode="decimal" value={v.angle} onChange={set("angle")} className={field} />
              </Field>
            </div>
          )}
        </>
      )}
      {v.kind === "MIRROR" && (
        <div className="flex gap-3">
          <Field label="대칭 평면">
            <select value={v.plane} onChange={set("plane")} className={field}>
              <option value="YZ">YZ (x = 위치)</option>
              <option value="ZX">ZX (y = 위치)</option>
              <option value="XY">XY (z = 위치)</option>
            </select>
          </Field>
          <Field label="위치 (mm)">
            <input inputMode="decimal" value={v.offset} onChange={set("offset")} className={field} />
          </Field>
        </div>
      )}
      {v.kind === "SHELL" && (
        <>
          <div className="flex gap-3">
            <Field label="여는 면">
              <select value={v.faceSrc === "FACES" ? "PICK" : v.openFace} onChange={(e) => onChange(e.target.value === "PICK" ? { ...v, faceSrc: "FACES" } : { ...v, faceSrc: "RULE", refs: [], openFace: e.target.value as MachDraft["openFace"] })} className={field}>
                <option value="TOP">윗면</option>
                <option value="BOTTOM">아랫면</option>
                <option value="BOTH">윗면·아랫면</option>
                <option value="NONE">없음 (닫힌 속 비우기)</option>
                <option value="PICK">3D에서 면 선택</option>
              </select>
            </Field>
            <Field label="모서리 이음">
              <select value={v.join} onChange={set("join")} className={field}>
                <option value="ARC">둥글게</option>
                <option value="INTERSECTION">각지게</option>
              </select>
            </Field>
          </div>
          {v.faceSrc === "FACES" && <PickButton v={v} mode="FACE" pk={pk} onChange={onChange} />}
          <label className="flex items-center gap-2 text-sm text-body">
            <input type="checkbox" checked={v.outward} onChange={(e) => onChange({ ...v, outward: e.target.checked })} />
            바깥쪽으로 두께 더하기 (끄면 안쪽으로 비움)
          </label>
        </>
      )}
      {v.kind === "DRAFT" && (
        <>
          <Field label="기울일 면">
            <select value={v.faceSrc} onChange={(e) => onChange({ ...v, faceSrc: e.target.value as MachDraft["faceSrc"], refs: [] })} className={field}>
              <option value="RULE">Z 방향 옆면 모두</option>
              <option value="FACES">3D에서 옆면 선택</option>
            </select>
          </Field>
          {v.faceSrc === "FACES" && <PickButton v={v} mode="FACE" pk={pk} onChange={onChange} />}
          <div className="flex gap-3">
            <Field label="구배 각도 (°)">
              <input inputMode="decimal" value={v.angle} onChange={set("angle")} className={field} />
            </Field>
            <Field label="빼는 방향">
              <select value={v.pull} onChange={set("pull")} className={field}>
                <option value="+Z">+Z</option>
                <option value="-Z">−Z</option>
              </select>
            </Field>
            <Field label="기준 평면">
              <select value={v.neutral} onChange={set("neutral")} className={field}>
                <option value="BOTTOM">아랫면</option>
                <option value="TOP">윗면</option>
              </select>
            </Field>
          </div>
        </>
      )}
    </div>
  );
}

function Actions({ busy, disabled, onClose }: { busy: boolean; disabled?: boolean; onClose: () => void }) {
  return (
    <div className="flex justify-end gap-2">
      <button type="button" onClick={onClose} className={btn2}>
        취소
      </button>
      <button type="submit" disabled={busy || disabled} aria-busy={busy} className={btnPrimary}>
        {busy ? "생성 중..." : "생성"}
      </button>
    </div>
  );
}

async function createFeature(docId: string, feature_type: Feature["feature_type"], params: object) {
  return api<Feature>(`/documents/${docId}/features`, { method: "POST", json: createBody(feature_type, params) });
}

// FN-10: pick a closed profile on the current revision, then POST the EXTRUDE / REVOLVE feature
function SketchDialog({
  kind: initialKind,
  docId,
  revisionId,
  initialHandles = [],
  from2d = false,
  onClose,
  onDone,
}: {
  kind: SketchKind;
  docId: string;
  revisionId: string;
  initialHandles?: string[];
  from2d?: boolean;
  onClose: () => void;
  onDone: (id: number) => void;
}) {
  const [kind, setKind] = useState<SketchKind>(initialKind);
  const render = useApi<RenderData>(`/revisions/${revisionId}/render`);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(initialHandles));
  const [pad, setPad] = useState<PadDraft>(PAD_DEFAULT);
  const [axis, setAxis] = useState(AXIS_Y);
  const [error, setError] = useState<string | null>(null);
  const [markers, setMarkers] = useState<Pt[]>([]);
  const [busy, setBusy] = useState(false);
  const d = render.data;
  // 12/23 Playbook-03: one layer at a time (1F walls, the 2F slab, a gear outline and its bore)
  const [layer, setLayer] = useState("");
  const hidden = useMemo(() => new Set(d?.layers.filter((l) => !l.visible || (layer !== "" && l.name !== layer)).map((l) => l.name)), [d, layer]);
  const preview = useMemo(() => (kind === "REVOLVE" && d ? [axisLine(axis, d.extents)] : []), [kind, axis, d]);
  const pickable = (e: RenderEntity) => !!e.geom && PROFILE_TYPES.includes(e.geom.type) && !hidden.has(e.layer);
  // 12/23: every layer at once, each with its own length and start height; opening layers cut out
  const [batch, setBatch] = useState(false);
  const offLayers = useMemo(() => new Set(d?.layers.filter((l) => !l.visible).map((l) => l.name)), [d]);
  const [edits, setEdits] = useState<Record<string, Partial<BatchRow>>>({});
  const rows = useMemo(() => (d ? batchRows(profileLayers(d.entities, offLayers)).map((r) => ({ ...r, ...edits[r.layer] })) : []), [d, offLayers, edits]);
  const [progress, setProgress] = useState<string | null>(null);
  async function runBatch() {
    if (!d) return;
    const plan = batchPlan(rows, d.entities, offLayers, d.layers.map((l) => l.name));
    if (typeof plan === "string") return setError(plan);
    setBusy(true);
    setError(null);
    const made = new Map<string, number>();
    let last = 0;
    try {
      for (const [i, st] of plan.entries()) {
        setProgress(`${i + 1}/${plan.length} ${st.layer}`);
        const f = await createFeature(docId, "EXTRUDE", { source_revision_id: revisionId, handles: st.handles, mode: "LENGTH", direction: "+Z", distance: st.distance, ...(st.offset ? { offset: st.offset } : {}) });
        last = f.feature_id;
        if (st.cutFrom) {
          const cut = await createFeature(docId, "BOOLEAN", { op: "CUT", target_feature_id: made.get(st.cutFrom)!, tool_feature_id: f.feature_id });
          made.set(st.cutFrom, cut.feature_id);
          last = cut.feature_id;
        } else made.set(st.layer, f.feature_id);
      }
      onDone(last);
    } catch (err) {
      setError(`${errText(err)} (앞 단계까지 만든 형상은 남아 있습니다)`);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  const onPick = (_p: Pt, _shift: boolean, scale: number, raw: Pt) => {
    let best: string | null = null;
    let bestD = 5 / scale; // 5 px, same as the 2D viewer
    for (const e of d?.entities ?? []) {
      const dist = pickable(e) ? distToPaths(hitPaths(e), raw) : Infinity;
      if (dist <= bestD) [best, bestD] = [e.handle, dist];
    }
    if (!best) return;
    setMarkers([]);
    setPicked((s) => {
      const n = new Set(s);
      if (!n.delete(best)) n.add(best);
      return n;
    });
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (batch && kind === "EXTRUDE") return void runBatch();
    if (!picked.size) return setError("프로파일 엔티티를 하나 이상 선택하세요.");
    const p = kind === "EXTRUDE" ? padParams(pad) : revolveParams(axis);
    if (typeof p === "string") return setError(p);
    setBusy(true);
    setError(null);
    setMarkers([]);
    try {
      const f = await createFeature(docId, kind, { source_revision_id: revisionId, handles: [...picked], ...p });
      onDone(f.feature_id);
    } catch (err) {
      setError(errText(err));
      setMarkers(dangling(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={from2d ? "2D 도면 → 3D Model 생성" : kind === "EXTRUDE" ? "2D → 돌출 (Extrude)" : "2D → 회전 (Revolve)"} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-[var(--color-primary-light)]/60 px-3 py-2 text-xs text-foreground">
          <span>
            <strong>1. 프로파일 선택</strong> → <strong>2. 돌출/회전 치수 입력</strong> → <strong>3. 3D 생성</strong>
          </span>
          <div className="flex gap-1" role="group" aria-label="3D 생성 방식">
            <button
              type="button"
              onClick={() => setKind("EXTRUDE")}
              className={`rounded px-2 py-0.5 text-xs font-medium ${kind === "EXTRUDE" ? "bg-[var(--color-primary)] text-white" : "border border-line bg-card text-foreground hover:bg-hover"}`}
            >
              돌출 (Extrude)
            </button>
            <button
              type="button"
              onClick={() => setKind("REVOLVE")}
              className={`rounded px-2 py-0.5 text-xs font-medium ${kind === "REVOLVE" ? "bg-[var(--color-primary)] text-white" : "border border-line bg-card text-foreground hover:bg-hover"}`}
            >
              회전 (Revolve)
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <p className="text-muted-foreground">
            폐곡선을 이루는 엔티티를 클릭해 선택하세요. 바깥 윤곽 안의 닫힌 윤곽은 구멍이 됩니다. 선택됨: <strong>{picked.size}개</strong>
            {kind === "REVOLVE" && " · 회전축은 파란 선으로 표시됩니다."}
          </p>
          <div className="flex items-center gap-1.5">
            <select
              aria-label="레이어"
              value={layer}
              disabled={!d}
              onChange={(e) => {
                setLayer(e.target.value);
                setPicked(new Set());
              }}
              className={field}
            >
              <option value="">모든 레이어</option>
              {d?.layers
                .filter((l) => l.visible)
                .map((l) => (
                  <option key={l.name} value={l.name}>
                    {l.name}
                  </option>
                ))}
            </select>
            <button
              type="button"
              disabled={!d}
              onClick={() => d && setPicked(new Set(pickAllClosedProfiles(d.entities, hidden)))}
              className={btn2}
            >
              닫힌 외곽 전체 선택
            </button>
            <button type="button" disabled={picked.size === 0} onClick={() => setPicked(new Set())} className={btn2}>
              선택 해제
            </button>
          </div>
        </div>
        <div className="h-80 overflow-hidden rounded-md border border-line">
          {d ? (
            <CanvasViewport entities={d.entities} extents={d.extents} hidden={hidden} onCursor={NOOP} onZoom={NOOP} selected={picked} preview={preview} onPick={onPick} snapOn={false} snapKinds={NO_SNAPS} gridStep={10} showGrid={false} markers={markers} />
          ) : (
            <div className="p-3">{render.error ? <Err text={errText(render.error)} /> : <Loading />}</div>
          )}
        </div>
        {kind === "EXTRUDE" && (
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input type="checkbox" checked={batch} onChange={(e) => setBatch(e.target.checked)} /> 레이어별 일괄 돌출 (층마다 거리·시작 높이, 문·창 레이어는 벽에서 빼기)
          </label>
        )}
        {kind === "EXTRUDE" && batch ? (
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="font-medium">레이어</th>
                <th className="font-medium">거리 (mm)</th>
                <th className="font-medium">시작 높이 (mm)</th>
                <th className="font-medium">연산</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const put = (p: Partial<BatchRow>) => setEdits((e) => ({ ...e, [r.layer]: { ...e[r.layer], ...p } }));
                const earlier = rows.slice(0, i).filter((x) => x.on && !x.cutFrom);
                return (
                  <tr key={r.layer}>
                    <td>
                      <label className="flex items-center gap-1">
                        <input type="checkbox" checked={r.on} onChange={(e) => put({ on: e.target.checked })} /> {r.layer}
                      </label>
                    </td>
                    <td>
                      <input aria-label={`${r.layer} 거리`} type="number" min="0" step="any" value={r.distance} onChange={(e) => put({ distance: e.target.value, on: true })} className={`${field} w-24 font-mono`} />
                    </td>
                    <td>
                      <input aria-label={`${r.layer} 시작 높이`} type="number" step="any" value={r.offset} onChange={(e) => put({ offset: e.target.value })} className={`${field} w-24 font-mono`} />
                    </td>
                    <td>
                      <select aria-label={`${r.layer} 연산`} value={r.cutFrom} onChange={(e) => put({ cutFrom: e.target.value })} className={field}>
                        <option value="">새 몸체</option>
                        {earlier.map((x) => (
                          <option key={x.layer} value={x.layer}>
                            {x.layer}에서 빼기
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : kind === "EXTRUDE" ? (
          <PadFields v={pad} onChange={setPad} />
        ) : (
          <AxisAngle v={axis} onChange={setAxis} />
        )}
        {progress && <p className="text-xs text-muted-foreground">만드는 중 {progress}</p>}
        <Err text={error} />
        <Actions busy={busy} disabled={!d} onClose={onClose} />
      </form>
    </Modal>
  );
}

type SketchFeature = Extract<Feature, { feature_type: "SKETCH" }>;

type FromSketch = SketchKind | "POCKET";
const FROM_LABEL: Record<FromSketch, string> = { EXTRUDE: "Extrude", POCKET: "Pocket", REVOLVE: "Revolve" };

// Track 8 P2-1/P2-2: Pad / Pocket / Revolve a sketch (FreeCAD PartDesign); +Z is the sketch plane's normal
function FromSketchDialog({ kind, sketch, docId, features, onPickFace, onClose, onDone }: { kind: FromSketch; sketch: SketchFeature; docId: string; features: Feature[]; onPickFace: PickFace; onClose: () => void; onDone: (id: number) => void }) {
  // FreeCAD Pocket default: 5 mm into the material, against the sketch normal
  const [pad, setPad] = useState<PadDraft>(kind === "POCKET" ? { ...PAD_DEFAULT, distance: "5", direction: "-Z" } : PAD_DEFAULT);
  const bodies = booleanCandidates(features);
  const [target, setTarget] = useState(String(bodies.at(-1)?.feature_id ?? ""));
  const [axis, setAxis] = useState(AXIS_Y);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const pickFace = (pick: (u: UpTo) => void) => {
    setPicking(true);
    onPickFace(
      (u) => (setPicking(false), pick(u)),
      () => setPicking(false),
    );
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const p = kind === "REVOLVE" ? revolveParams(axis) : padParams(pad);
    if (typeof p === "string") return setError(p);
    if (kind === "POCKET" && !target) return setError("깎을 형상을 선택하세요.");
    setBusy(true);
    setError(null);
    try {
      const extra = kind === "POCKET" ? { target_feature_id: Number(target) } : {};
      onDone((await createFeature(docId, kind, { sketch_feature_id: sketch.feature_id, ...p, ...extra })).feature_id);
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }
  if (picking) return null; // the 3D view takes the click; the footer says what to do
  return (
    <Modal title={`${FROM_LABEL[kind]} · ${featureName(sketch)}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {kind === "REVOLVE" ? "회전축은 스케치 좌표로 입력합니다 (스케치 Y축: 기준점 0,0 · 방향 0,1)." : `+Z는 스케치 평면의 법선 방향입니다.${kind === "POCKET" ? " 포켓은 프로파일만큼 형상을 깎아 냅니다." : ""}`} 바깥 윤곽 안의 닫힌 윤곽은 구멍이 되고, 보조선은 형상에 쓰이지 않습니다.
        </p>
        {kind === "POCKET" && <BodyPick value={target} candidates={bodies} onChange={setTarget} />}
        {kind === "REVOLVE" ? <AxisAngle v={axis} onChange={setAxis} /> : <PadFields v={pad} onChange={setPad} pocket={kind === "POCKET"} onPickFace={pickFace} />}
        <Err text={error} />
        <Actions busy={busy} onClose={onClose} />
      </form>
    </Modal>
  );
}

// Track 8 P2-1: where the new sketch lies (FreeCAD base planes, or a planar face of a body)
function PlaneDialog({ hasBodies, onPlane, onFace, onClose }: { hasBodies: boolean; onPlane: (p: PlaneName) => void; onFace: () => void; onClose: () => void }) {
  return (
    <Modal title="스케치 평면" onClose={onClose}>
      <div className="space-y-3">
        <div className="flex gap-2">
          {(Object.keys(PLANES) as PlaneName[]).map((k) => (
            <button key={k} type="button" onClick={() => onPlane(k)} className={btn2}>
              {k} 평면
            </button>
          ))}
          <button type="button" disabled={!hasBodies} title={hasBodies ? undefined : "표시 중인 형상이 없습니다"} onClick={onFace} className={btn2}>
            부품 면 선택
          </button>
        </div>
        <p className="text-sm text-muted-foreground">XY는 위에서, XZ는 앞에서, YZ는 오른쪽에서 본 평면입니다. 부품 면을 고르면 그 평평한 면 위에 스케치합니다.</p>
      </div>
    </Modal>
  );
}

function SketchWorkspace({ session, docId, meshes, others, onSaved, onCancel }: { session: SketchSession; docId: string; meshes: { id: number; mesh: MeshJson }[]; others: Overlay[]; onSaved: (id: number) => void; onCancel: () => void }) {
  const sk = useSketchEditor(session, onSaved, docId);
  const overlays = useMemo(() => [...others, sk.overlay], [others, sk.overlay]);
  return (
    <>
      <main className="min-w-0 flex-1">
        <ThreeViewport meshes={meshes} selectedId={null} onSelect={NOOP} overlays={overlays} sketchPlane={session.plane} onSketch={sk.onSketch} />
      </main>
      <ResizablePanel storageKey="ax-sketch-w" defaultWidth={320} edge="left" aria-label="스케치" className="space-y-3 border-l border-line bg-card p-3">
        {sk.panel}
        <button type="button" onClick={onCancel} className={`${btn2} w-full`}>
          취소 (변경 버림)
        </button>
      </ResizablePanel>
    </>
  );
}

// Track 8 P2-3: FreeCAD Sweep (profile along a path sketch) and Loft (through profiles in order)
function SweepLoftDialog({ kind, sketch, sketches, docId, onClose, onDone }: { kind: "SWEEP" | "LOFT"; sketch: SketchFeature; sketches: SketchFeature[]; docId: string; onClose: () => void; onDone: (id: number) => void }) {
  const others = sketches.filter((f) => f.feature_id !== sketch.feature_id);
  const [path, setPath] = useState(String(others[0]?.feature_id ?? ""));
  const [order, setOrder] = useState<number[]>([]); // loft sections after this sketch, in click order
  const [flag, setFlag] = useState(false); // Frenet (sweep) / ruled (loft)
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (kind === "SWEEP" && !path) return setError("경로 스케치를 선택하세요.");
    if (kind === "LOFT" && !order.length) return setError("이어 붙일 단면 스케치를 하나 이상 고르세요.");
    setBusy(true);
    setError(null);
    try {
      const p = kind === "SWEEP" ? { profile_sketch_id: sketch.feature_id, path_sketch_id: Number(path), frenet: flag } : { sketch_ids: [sketch.feature_id, ...order], ruled: flag };
      onDone((await createFeature(docId, kind, p)).feature_id);
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }
  const toggle = (id: number) => setOrder((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]));
  return (
    <Modal title={`${kind === "SWEEP" ? "Sweep" : "Loft"} · ${featureName(sketch)}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {kind === "SWEEP"
            ? "이 스케치(단면, 구멍 포함)를 경로 스케치를 따라 밀어 형상을 만듭니다. 경로는 선·호가 한 줄로 이어진 것(열림·닫힘) 또는 원 하나입니다."
            : "이 스케치에서 시작해 고른 순서대로 닫힌 단면들을 이어 형상을 만듭니다. 단면은 구멍 없는 윤곽 하나씩입니다."}
        </p>
        {kind === "SWEEP" ? (
          <Field label="경로 스케치">
            <select value={path} onChange={(e) => setPath(e.target.value)} className={field}>
              <option value="">선택</option>
              {others.map((f) => (
                <option key={f.feature_id} value={f.feature_id}>
                  {featureName(f)} · {planeName(f.params.plane)}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <fieldset className="space-y-1">
            <legend className="mb-1 text-sm text-muted-foreground">단면 순서: {[sketch, ...order.map((id) => others.find((f) => f.feature_id === id)!)].map(featureName).join(" → ")}</legend>
            {others.map((f) => (
              <label key={f.feature_id} className="flex items-center gap-2 text-sm text-body">
                <input type="checkbox" checked={order.includes(f.feature_id)} onChange={() => toggle(f.feature_id)} />
                {order.includes(f.feature_id) && <span className="font-mono text-xs text-[var(--color-primary)]">{order.indexOf(f.feature_id) + 2}</span>}
                {featureName(f)} · {planeName(f.params.plane)}
              </label>
            ))}
            {!others.length && <p className="text-sm text-muted-foreground">이어 붙일 다른 스케치가 없습니다. 다른 평면에 단면 스케치를 먼저 그리세요.</p>}
          </fieldset>
        )}
        <label className="flex items-center gap-2 text-sm text-body">
          <input type="checkbox" checked={flag} onChange={(e) => setFlag(e.target.checked)} />
          {kind === "SWEEP" ? "Frenet 방향 (나선처럼 경로 곡률을 따라 단면이 돎)" : "직선 면으로 잇기 (끄면 매끄럽게)"}
        </label>
        <Err text={error} />
        <Actions busy={busy} onClose={onClose} />
      </form>
    </Modal>
  );
}

function BodyPick({ value, candidates, onChange }: { value: string; candidates: Feature[]; onChange: (v: string) => void }) {
  return (
    <Field label="깎을 형상">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={field}>
        <option value="">선택</option>
        {candidates.map((f) => (
          <option key={f.feature_id} value={f.feature_id}>
            {featureName(f)}
          </option>
        ))}
      </select>
    </Field>
  );
}

// FN-11: combine two visible bodies; the inputs become hidden (consumed)
function BooleanDialog({ docId, features, onClose, onDone, inline }: { docId: string; features: Feature[]; onClose: () => void; onDone: (id: number) => void; inline?: boolean }) {
  const candidates = booleanCandidates(features);
  const [v, setV] = useState<BoolDraft>({ op: "CUT", target: String(candidates[0]?.feature_id ?? ""), tool: String(candidates[1]?.feature_id ?? "") });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const p = booleanOf(v);
    if (typeof p === "string") return setError(p);
    setBusy(true);
    setError(null);
    try {
      onDone((await createFeature(docId, "BOOLEAN", p)).feature_id);
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Boolean" onClose={onClose} inline={inline}>
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm text-muted-foreground">대상에서 도구 형상으로 연산합니다. 입력 형상은 결과에 포함되어 화면에서 숨겨집니다.</p>
        <BooleanFields v={v} candidates={candidates} onChange={setV} />
        <Err text={error} />
        <Actions busy={busy} onClose={onClose} />
      </form>
    </Modal>
  );
}

/** Sketches a hole may take its positions from: unused ones, plus its own. */
const holeSketches = (features: Feature[], own?: Feature) => features.filter((x) => x.feature_type === "SKETCH" && (x.visible || own?.inputs.includes(x.feature_id)) && (!own || x.seq < own.seq));

// Track 5-3: machining feature on one visible body; the body is consumed like a BOOLEAN input
function MachiningDialog({ docId, features, pk, initial, onClose, onDone, inline }: { docId: string; features: Feature[]; pk: MachPicks; initial?: Partial<MachDraft>; onClose: () => void; onDone: (id: number) => void; inline?: boolean }) {
  const candidates = booleanCandidates(features);
  const [v, setV] = useState<MachDraft>({ ...MACH_DEFAULT, target: String(candidates[candidates.length - 1]?.feature_id ?? ""), ...initial });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false); // the 3D view takes the clicks; the dialog comes back after
  const back = <T extends unknown[]>(fn: (...a: T) => void) => (...a: T) => (setPicking(false), fn(...a));
  const hidden: MachPicks = {
    ...pk,
    onPickRefs: (id, mode, initial, done, cancel) => (setPicking(true), pk.onPickRefs(id, mode, initial, back(done), back(cancel))),
    onPickFace: (pick, cancel, hint) => (setPicking(true), pk.onPickFace(back(pick), back(cancel), hint)),
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const p = machiningParams(v);
    if (typeof p === "string") return setError(p);
    setBusy(true);
    setError(null);
    try {
      onDone((await createFeature(docId, v.kind, p)).feature_id);
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  if (picking) return null;
  return (
    <Modal title="가공 Feature" onClose={onClose} inline={inline}>
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm text-muted-foreground">선택한 형상에 필렛·모따기·구멍·패턴·대칭·쉘(두께)·구배를 적용합니다. 원래 형상은 결과에 포함되어 화면에서 숨겨집니다. 구배는 Z 방향 옆면(평면·원통)을 기울입니다.</p>
        <MachiningFields v={v} candidates={candidates} onChange={setV} pk={hidden} />
        <Err text={error} />
        <Actions busy={busy} onClose={onClose} />
      </form>
    </Modal>
  );
}

const IMPORT_WARN: Record<string, string> = {
  SEWN: "곡면 모델을 봉합해 솔리드로 변환했습니다. 형상을 확인하세요.",
  OPEN_SHELLS: "닫히지 않은 셸이 있어 부피 값을 신뢰할 수 없습니다.",
  TREE_TRUNCATED: "조립 트리가 커서 일부만 표시합니다. 파트 목록은 전체입니다.",
};

function Tree({ nodes }: { nodes: TreeNode[] }) {
  return (
    <ul className="ml-3 space-y-0.5 border-l border-line pl-2">
      {nodes.map((n, i) => (
        <li key={i}>
          <span className={n.kind === "ASSEMBLY" ? "font-medium text-foreground" : "text-body"}>{n.name}</span>
          {n.kind === "ASSEMBLY" && <Tree nodes={n.children} />}
        </li>
      ))}
    </ul>
  );
}

// FN-12/15: imported STEP/IGES — source file, warnings, parts with instance counts, assembly tree
function ImportInfo({ f }: { f: Extract<Feature, { feature_type: "IMPORT" }> }) {
  const m = f.metrics;
  return (
    <div className="space-y-3 text-sm">
      <p className="break-all text-body">
        <span className="font-mono text-xs text-muted-foreground">{f.params.format}</span> {f.params.filename}
      </p>
      {m?.warnings?.map((w) => (
        <p key={w} role="status" className="rounded-md bg-amber-50 px-2 py-1 text-amber-800">
          ⚠ {IMPORT_WARN[w] ?? w}
        </p>
      ))}
      {m?.parts && (
        <table className="w-full text-xs">
          <caption className="mb-1 text-left text-sm font-semibold text-foreground">
            파트 {m.part_count}종 · 인스턴스 {m.instance_count}개
          </caption>
          <thead>
            <tr className="text-muted-foreground">
              <th className="text-left font-medium">이름</th>
              <th className="text-right font-medium">수량</th>
              <th className="text-right font-medium">부피 mm³</th>
            </tr>
          </thead>
          <tbody>
            {m.parts.map((p) => (
              <tr key={p.part_key} className="border-t border-line">
                <td className="max-w-32 truncate py-0.5" title={p.color ? `${p.name} (${p.color})` : p.name}>
                  {p.color && /^#[0-9a-f]{6}$/.test(p.color) && <span aria-hidden className="mr-1 inline-block size-2.5 rounded-sm border border-line align-middle" style={{ background: p.color }} />}
                  {p.name}
                </td>
                <td className="text-right font-mono">{p.instance_count}</td>
                <td className="text-right font-mono">{num(p.volume_mm3)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!!m?.assembly_tree?.length && (
        <section aria-label="조립 구조">
          <h3 className="mb-1 font-semibold text-foreground">조립 구조</h3>
          <Tree nodes={m.assembly_tree} />
        </section>
      )}
    </div>
  );
}

function Properties({ f, features, canEdit, onChanged, onDeleted, onSketch, onPickFace, onPickRefs, onRollback }: { f: Feature; features: Feature[]; canEdit: boolean; onChanged: () => void; onDeleted: () => void; onSketch: (action: "EDIT" | FromSketch | "SWEEP" | "LOFT", f: SketchFeature) => void; onPickFace: PickFace; onPickRefs: PickRefs; onRollback: (seq: number) => void }) {
  const [flag, setFlag] = useState(f.feature_type === "SWEEP" ? f.params.frenet : f.feature_type === "LOFT" ? f.params.ruled : false);
  const padded = f.feature_type === "EXTRUDE" || f.feature_type === "POCKET";
  const [pad, setPad] = useState<PadDraft>(padded ? padDraftOf(f.params) : PAD_DEFAULT);
  const [target, setTarget] = useState(f.feature_type === "POCKET" ? String(f.params.target_feature_id) : "");
  const [prim, setPrim] = useState<PrimDraft>(f.feature_type === "PRIMITIVE" ? primDraftOf(f.params) : PRIM_DEFAULT);
  const [axis, setAxis] = useState(f.feature_type === "REVOLVE" ? axisOf(f.params) : AXIS_Y);
  const [bool, setBool] = useState<BoolDraft>(f.feature_type === "BOOLEAN" ? { op: f.params.op, target: String(f.params.target_feature_id), tool: String(f.params.tool_feature_id) } : { op: "CUT", target: "", tool: "" });
  const [mach, setMach] = useState<MachDraft>(isMach(f) ? machDraftOf(f.feature_type, f.params) : MACH_DEFAULT);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);

  async function run(fn: () => Promise<unknown>, done: () => void) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      done();
    } catch (e) {
      setError(failText(e, features));
      onChanged(); // a failed regenerate may still flip the feature to ERROR
    } finally {
      setBusy(false);
    }
  }
  const regen = () => {
    if (f.feature_type === "IMPORT" || f.feature_type === "SKETCH" || f.feature_type === "STANDARD" || isSheet(f) || isSurf(f)) return;
    if (isMach(f)) {
      const m = machiningParams(mach);
      if (typeof m === "string") return setError(m);
      return void run(() => api(`/features/${f.feature_id}`, { method: "PATCH", json: { params: m } }), onChanged);
    }
    if (f.feature_type === "SWEEP" || f.feature_type === "LOFT") {
      const q = f.feature_type === "SWEEP" ? { ...f.params, frenet: flag } : { ...f.params, ruled: flag };
      return void run(() => api(`/features/${f.feature_id}`, { method: "PATCH", json: { params: q } }), onChanged);
    }
    if (f.feature_type === "PRIMITIVE") {
      const q = primitiveParams(prim);
      if (typeof q === "string") return setError(q);
      return void run(() => api(`/features/${f.feature_id}`, { method: "PATCH", json: { params: q } }), onChanged);
    }
    const p = padded ? padParams(pad) : f.feature_type === "REVOLVE" ? revolveParams(axis) : booleanOf(bool);
    if (typeof p === "string") return setError(p);
    const extra = f.feature_type === "POCKET" ? { target_feature_id: Number(target) } : {};
    void run(() => api(`/features/${f.feature_id}`, { method: "PATCH", json: { params: { ...f.params, ...p, ...extra } } }), onChanged);
  };

  return (
    <div className="space-y-3">
      <h2 className="text-sm font-semibold text-foreground">{featureName(f)}</h2>
      {f.status === "ERROR" && <Err text={`⚠ ${f.error_code ? errText(new ApiError(f.error_code, f.error_code)) : "재생성 오류"}`} />}
      {!f.visible && <p className="text-sm text-muted-foreground">다른 Feature(돌출·회전·Boolean·가공)의 입력으로 사용 중이어서 화면에 표시되지 않습니다.</p>}
      {f.feature_type === "SKETCH" && (
        <p className="text-sm text-body">
          {planeName(f.params.plane)} · 요소 {f.params.entities.length}개 · 구속 {f.params.constraints.length}개
        </p>
      )}
      <fieldset disabled={!canEdit || busy} className="space-y-3">
        {f.feature_type === "POCKET" && <BodyPick value={target} candidates={booleanCandidates(features, f)} onChange={setTarget} />}
        {padded && <PadFields v={pad} onChange={setPad} pocket={f.feature_type === "POCKET"} onPickFace={(pick) => onPickFace(pick, NOOP)} />}
        {f.feature_type === "PRIMITIVE" && <PrimFields v={prim} onChange={setPrim} kindFixed />}
        {(f.feature_type === "SWEEP" || f.feature_type === "LOFT") && (
          <>
            <p className="text-sm text-body">
              {f.feature_type === "SWEEP" ? "단면 → 경로" : "단면 순서"}: {f.inputs.map((id) => features.find((x) => x.feature_id === id)).map((x, i) => (x ? featureName(x) : `#${f.inputs[i]}`)).join(" → ")}
            </p>
            <label className="flex items-center gap-2 text-sm text-body">
              <input type="checkbox" checked={flag} onChange={(e) => setFlag(e.target.checked)} />
              {f.feature_type === "SWEEP" ? "Frenet 방향" : "직선 면으로 잇기"}
            </label>
          </>
        )}
        {f.feature_type === "REVOLVE" && <AxisAngle v={axis} onChange={setAxis} />}
        {f.feature_type === "BOOLEAN" && <BooleanFields v={bool} candidates={booleanCandidates(features, f)} onChange={setBool} />}
        {f.feature_type === "IMPORT" && <ImportInfo f={f} />}
        {isMach(f) && <MachiningFields v={mach} candidates={booleanCandidates(features, f)} onChange={setMach} kindFixed pk={{ onPickRefs, onPickFace, sketches: holeSketches(features, f) }} />}
        {canEdit && f.feature_type === "SKETCH" && (
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => onSketch("EDIT", f)} className={btnPrimary}>
              스케치 편집
            </button>
            {(["EXTRUDE", "POCKET", "REVOLVE", "SWEEP", "LOFT"] as const).map((k) => {
              const spare = features.some((x) => x.feature_type === "SKETCH" && x.visible && x.feature_id !== f.feature_id);
              const why = !f.visible
                ? "이미 다른 Feature에 쓰인 스케치입니다"
                : k === "POCKET" && !booleanCandidates(features).length
                  ? "깎을 형상이 없습니다"
                  : (k === "SWEEP" || k === "LOFT") && !spare
                    ? "경로·단면으로 쓸 다른 스케치가 없습니다"
                    : undefined;
              return (
                <button key={k} type="button" disabled={!!why} title={why} onClick={() => onSketch(k, f)} className={btn2}>
                  {k === "SWEEP" ? "Sweep" : k === "LOFT" ? "Loft" : FROM_LABEL[k]}
                </button>
              );
            })}
          </div>
        )}
        {canEdit && (
          <div className="flex gap-2">
            {f.feature_type !== "IMPORT" && f.feature_type !== "SKETCH" && f.feature_type !== "STANDARD" && !isSheet(f) && !isSurf(f) && (
              <button type="button" onClick={regen} className={btnPrimary}>
                재생성
              </button>
            )}
            <button type="button" onClick={() => setConfirm(true)} className={btn2}>
              삭제
            </button>
          </div>
        )}
        {canEdit && (
          // Track 8 P2-5 history: FreeCAD Suppress, Move up/down, Set tip (rollback bar)
          <div className="flex flex-wrap gap-2" aria-label="이력">
            <button type="button" title="결과에서 빼되 지우지 않습니다 (가공은 원래 형상을 그대로 넘깁니다)" onClick={() => void run(() => api(`/features/${f.feature_id}/suppress`, { method: "POST", json: { suppressed: !f.suppressed } }), onChanged)} className={btn2}>
              {f.suppressed ? "억제 해제" : "억제"}
            </button>
            {(["UP", "DOWN"] as const).map((dir) => (
              <button key={dir} type="button" aria-label={dir === "UP" ? "위로" : "아래로"} onClick={() => void run(() => api(`/features/${f.feature_id}/move`, { method: "POST", json: { direction: dir } }), onChanged)} className={btn2}>
                {dir === "UP" ? "▲" : "▼"}
              </button>
            ))}
            <button type="button" title="이 Feature 뒤까지만 적용해 보고, 새 Feature를 여기에 넣습니다" onClick={() => onRollback(f.seq)} className={btn2}>
              여기로 롤백
            </button>
          </div>
        )}
      </fieldset>
      <Err text={error} />
      {confirm && (
        <Modal title="Feature 삭제" onClose={() => setConfirm(false)}>
          <p className="mb-4 text-sm">
            {featureName(f)}을(를) 삭제할까요?{!!f.inputs.length && " 입력 형상(스케치)이 다시 표시됩니다."}
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setConfirm(false)} className={btn2}>
              취소
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirm(false);
                void run(() => api(`/features/${f.feature_id}`, { method: "DELETE" }), onDeleted);
              }}
              className={btnDanger}
            >
              삭제
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

const Metric = ({ label, value }: { label: string; value: string }) => (
  <div className="flex justify-between gap-2">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="text-right font-mono text-foreground">{value}</dd>
  </div>
);

function Workbench({
  docId,
  initial = null,
  fromRev = null,
  initialAction = null,
  initialHandles = [],
}: {
  docId: string;
  initial?: number | null;
  fromRev?: string | null;
  initialAction?: "extrude" | "revolve" | null;
  initialHandles?: string[];
}) {
  const router = useRouter();
  const me = useApi<User>("/auth/me").data;
  const doc = useApi<Doc>(`/documents/${encodeURIComponent(docId)}`);
  const feats = useApi<List<Feature>>(`/documents/${encodeURIComponent(docId)}/features`);
  const [selectedId, setSelectedId] = useState<number | null>(initial);
  const [dialog, setDialog] = useState<SketchKind | "BOOLEAN" | "MACH" | "PLANE" | "PRIMITIVE" | "STANDARD" | "SHEET" | "SURF" | "PHOTO3D" | null>(
    () => (fromRev ? (initialAction === "revolve" ? "REVOLVE" : "EXTRUDE") : null),
  );
  const [zebra, setZebra] = useState(false);
  const [cloud, setCloud] = useState<Cloud | null>(null);
  const [sheetInit, setSheetInit] = useState<Partial<SheetDraft> & { mode?: "BASE" | "FLANGE" }>();
  const [session, setSession] = useState<SketchSession | null>(null);
  // a click on a planar face goes to `pick` (new sketch plane, or an up-to face); Esc runs `cancel`
  const [facePick, setFacePick] = useState<{ pick: (point: V3, normal: V3) => void; cancel: () => void; hint: string } | null>(null);
  const [fromSketch, setFromSketch] = useState<{ kind: FromSketch | "SWEEP" | "LOFT"; sketch: SketchFeature } | null>(null);
  const pickUpTo: PickFace = (pick, cancel, hint) => setFacePick({ pick: (origin, normal) => pick({ origin, normal }), cancel, hint: hint ?? "돌출이 멈출 평평한 면을 클릭하세요 (Esc 취소)" });
  // Track 8 P2-4: edge / face pick mode on one body (only that body is shown meanwhile)
  const [refPick, setRefPick] = useState<{ bodyId: number; mode: "EDGE" | "FACE"; selected: Sig[]; done: (refs: Sig[]) => void; cancel: () => void } | null>(null);
  const pickRefs: PickRefs = (bodyId, mode, initial, done, cancel) => setRefPick({ bodyId, mode, selected: initial, done, cancel });
  const toggleRef = (s: Sig) => setRefPick((r) => r && { ...r, selected: r.selected.some((x) => sigKey(x) === sigKey(s)) ? r.selected.filter((x) => sigKey(x) !== sigKey(s)) : [...r.selected, s] });

  const [meshes, setMeshes] = useState<Record<string, MeshJson>>({});
  const [meshError, setMeshError] = useState<string | null>(null);
  const canEdit = !!me && can(me, "DESIGNER");
  const all = useMemo(() => feats.data?.items.toSorted((a, b) => a.seq - b.seq) ?? [], [feats.data]);
  // Track 8 P2-5 rollback bar: the model as it was after that feature; new features go in there
  const [bar, setBar] = useState<number | null>(null);
  const barAt = bar != null && all.some((f) => f.seq > bar) ? bar : null;
  const features = useMemo(() => atBar(all, barAt), [all, barAt]);
  // the tree lists everything, with the features up to the bar as they are at the bar
  const tree = useMemo(() => all.map((f) => features.find((v) => v.feature_id === f.feature_id) ?? f), [all, features]);
  useEffect(() => {
    rollbackBar.seq = barAt;
    return () => {
      rollbackBar.seq = null;
    };
  }, [barAt]);
  // P2-5 measurement on one body: picks (edges or faces) and the server's answer
  const [measure, setMeasure] = useState<{ bodyId: number; picks: Sig[] } | null>(null);
  const [cae, setCae] = useState(false); // 12/22 점검 S1: quick static check of the selected body
  // S1 2단계: a solved study drawn over the model; the analysed body is hidden while it shows
  const [caeView, setCaeView] = useState<{ featureId: number; result: CaeResultData } | null>(null);
  const [caeDrawing, setCaeDrawing] = useState<Object3D | null>(null);
  // CAM 간이 가공: holes and pockets of the selected body as a 2.5D toolpath, played over the model
  const [cam, setCam] = useState(false);
  const [camPath, setCamPath] = useState<CamToolpathData | null>(null);
  const [camDrawing, setCamDrawing] = useState<Object3D | null>(null);
  // 12/23: the cutting simulation's cut stock drawn in place of the body
  const [stockView, setStockView] = useState<{ featureId: number; map: StockMap } | null>(null);
  const [stockDrawing, setStockDrawing] = useState<Object3D | null>(null);
  const toggleMeasure = (s: Sig) => setMeasure((m) => m && { ...m, picks: m.picks.some((x) => sigKey(x) === sigKey(s)) ? m.picks.filter((x) => sigKey(x) !== sigKey(s)) : [...m.picks, s].slice(-MAX_PICKS) });
  const focus = refPick?.bodyId ?? measure?.bodyId ?? null;
  const key = (f: Feature) => `${f.feature_id}:${f.updated_at}`;
  // consumed BOOLEAN inputs live inside the result; in pick / measure mode only that body is shown
  const drawn = (f: Feature) => f.feature_type !== "SKETCH" && f.status === "OK" && f.metrics != null && (focus ? f.feature_id === focus : f.visible);

  useEffect(() => {
    let live = true;
    for (const f of features) {
      if (!drawn(f) || meshes[key(f)]) continue;
      api<MeshJson>(`/features/${f.feature_id}/mesh`).then(
        (m) => live && setMeshes((s) => ({ ...s, [key(f)]: m })),
        (e) => live && setMeshError(errText(e)),
      );
    }
    return () => {
      live = false;
    };
    // ponytail: meshes cache never pruned and a re-run may refetch in flight ids, key by updated_at keeps it correct; add eviction if sessions get long
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [features, focus]);

  // eslint-disable-next-line react-hooks/exhaustive-deps -- drawn reads focus
  const shown = useMemo(() => features.filter((f) => drawn(f) && meshes[key(f)]).map((f) => ({ id: f.feature_id, mesh: meshes[key(f)] })), [features, meshes, focus]);
  // S1 2단계: the analysed body steps aside while its result is drawn in its place
  const caeHidden = caeView?.featureId ?? stockView?.featureId ?? null;
  const viewMeshes = useMemo(() => (caeHidden === null ? shown : shown.filter((m) => m.id !== caeHidden)), [shown, caeHidden]);
  const viewPick = useMemo<RefPick | null>(
    () => (refPick ? { bodyId: refPick.bodyId, mode: refPick.mode, selected: refPick.selected, onToggle: toggleRef } : measure ? { bodyId: measure.bodyId, mode: "ANY", selected: measure.picks, onToggle: toggleMeasure } : null),
    [refPick, measure],
  );
  // visible sketches are drawn as lines on their planes (the edited one comes from the editor)
  const sketches = useMemo(
    (): Overlay[] =>
      features
        .filter((f): f is SketchFeature => f.feature_type === "SKETCH" && f.visible && f.feature_id !== session?.featureId)
        .map((f): Overlay => ({ plane: f.params.plane, paths: f.params.entities.filter((e) => !e.construction).flatMap((e) => toPaths(geomOf(e)).map((pts) => ({ pts, color: f.feature_id === selectedId ? "selected" : "shown" }))) }))
        .concat(features.filter((f) => f.feature_type === "HOLE" && f.visible && !focus).flatMap((f) => threadOverlays(f.metrics?.holes))),
    [features, selectedId, session, focus],
  );
  useEffect(() => {
    if (!refPick && !measure) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      refPick?.cancel();
      setRefPick(null);
      setMeasure(null);
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [refPick, measure]);
  useEffect(() => {
    if (!facePick) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      facePick.cancel();
      setFacePick(null);
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [facePick]);
  const tris = shown.reduce((s, m) => s + m.mesh.triangle_count, 0);
  const sel = tree.find((f) => f.feature_id === selectedId) ?? null;
  const m = sel?.metrics;
  const d = doc.data;
  const revId = d?.current_revision_id;
  const canBoolean = booleanCandidates(features).length >= 2;
  const [io, setIo] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const [drawing, setDrawing] = useState(false);

  async function importFile(file: File | undefined) {
    if (!file) return;
    // S9 역설계: .stl 메시·.xyz/.ply 점군은 B-spline 시트로 피팅한다(제어점 12×12). 그 외는 STEP/IGES 가져오기.
    const mesh = /\.(stl|xyz|ply)$/i.test(file.name);
    if (!mesh && !/\.(step|stp|iges|igs)$/i.test(file.name)) return setIo({ busy: false, error: ".step/.stp/.iges/.igs/.stl/.xyz/.ply 파일만 가져올 수 있습니다." });
    if (file.size > (mesh ? MAX_STL_BYTES : MAX_IMPORT_BYTES)) return setIo({ busy: false, error: mesh ? "메시·점군 파일 크기는 50MB 이하여야 합니다." : "파일 크기는 100MB 이하여야 합니다." });
    const body = new FormData();
    body.append("file", file);
    setIo({ busy: true, error: null });
    try {
      const path = mesh ? "mesh-fits?nu=12&nv=12" : "imports";
      done((await api<Feature>(`/documents/${encodeURIComponent(docId)}/${path}`, { method: "POST", body })).feature_id);
      setIo({ busy: false, error: null });
    } catch (e) {
      setIo({ busy: false, error: errText(e) });
    }
  }
  async function exportFile(format: ExportFmt) {
    setIo({ busy: true, error: null });
    try {
      await download(`/documents/${encodeURIComponent(docId)}/model?format=${format}`, `${d?.doc_no ?? "model"}.${EXPORT_EXT[format]}`);
      setIo({ busy: false, error: null });
    } catch (e) {
      setIo({ busy: false, error: errText(e) });
    }
  }
  // Track 9: Copilot proposals (new primitive / standard part, hole wizard values, jump to a finding)
  const [machInit, setMachInit] = useState<Partial<MachDraft> | undefined>();
  // Track 11 L4: AX-LISP primitives (BOX, CYLINDER, SPHERE, CONE, TORUS), all checked first
  const runLisp3d = async (src: string, command?: string): Promise<LispRun> => {
    const fail = (error: string, log: string[] = [], commands: string[] = []): LispRun => ({ error, log, commands, applied: 0 });
    if (!canEdit) return fail("읽기 전용 화면입니다");
    let out;
    try {
      out = await runLisp(src, { point3: true }, command);
    } catch (e) {
      return fail(e instanceof LispError ? (e.line ? `${e.line}번째 줄: ${e.message}` : e.message) : String(e));
    }
    const prims = primitives(out.segments);
    if (typeof prims === "string") return fail(prims, out.log, out.commands);
    let last = 0;
    for (const [n, { kind, ...p }] of prims.entries()) {
      try {
        last = (await createFeature(docId, "PRIMITIVE", { kind, ...p })).feature_id;
      } catch (e) {
        if (last) done(last);
        return { ...fail(`${n + 1}번째 ${kind}: ${errText(e)}${n ? ` (앞의 ${n}개는 만들어졌습니다 — 피처 목록에서 지우세요)` : ""}`, out.log, out.commands), applied: n };
      }
    }
    if (last) done(last);
    return { error: null, log: out.log, commands: out.commands, applied: prims.length };
  };
  useCopilotHandlers({
    lisp: canEdit ? runLisp3d : undefined,
    feature: canEdit
      ? async (ft, params) => {
          done((await createFeature(docId, ft as Feature["feature_type"], params)).feature_id);
          return null;
        }
      : undefined,
    dialog: canEdit
      ? (name, values) => {
          if (name === "SHEET") {
            setSheetInit({ mode: "BASE", ...(typeof values.thickness === "number" ? { thickness: String(values.thickness) } : {}) });
            setDialog("SHEET");
            return;
          }
          if (name !== "HOLE") return;
          setMachInit(holeDraftFromCopilot(values));
          setDialog("MACH");
        }
      : undefined,
    target: (t) => {
      if (t.kind === "feature") setSelectedId(Number(t.id));
    },
  });
  const done = (id: number) => {
    if (barAt != null && !all.some((f) => f.feature_id === id)) setBar(barAt + 1); // inserted at the bar
    setDialog(null);
    setFromSketch(null);
    setSession(null);
    setSelectedId(id);
    feats.reload();
  };

  const workbenchMode = session ? "sketch" : dialog === "SHEET" ? "sheetmetal" : dialog === "MACH" ? "cam" : "model";
  return (
    <div data-mode={workbenchMode} className="flex h-screen flex-col bg-background">
      <header className="flex h-12 shrink-0 items-center gap-3 overflow-hidden whitespace-nowrap border-b border-line bg-card/95 px-4 text-sm backdrop-blur" style={{ borderBottomColor: "var(--color-mode-accent, var(--color-border))" }}>
        <WorkbenchBrand />
        <Link href={`/documents/${encodeURIComponent(docId)}`} className={link}>
          ← 도면 상세
        </Link>
        {d && (
          <span className="min-w-0 max-w-[22rem] shrink truncate text-foreground" title={`${d.doc_no} ${d.title}`}>
            <span className="font-mono">{d.doc_no}</span> {d.title}
          </span>
        )}
        <nav aria-label="작업 화면" className="flex gap-1">
          {revId ? (
            <Link href={`/viewer/${revId}?doc=${encodeURIComponent(docId)}`} className="rounded-md px-3 py-1 text-body hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring">
              2D Draft
            </Link>
          ) : canEdit ? (
            <button
              type="button"
              title="2D 도면이 없습니다. 빈 A3 도면을 만들어 작도를 시작합니다"
              onClick={() => startBlank(docId).then((rev) => router.push(`/viewer/${rev}?doc=${encodeURIComponent(docId)}`), (e) => setIo({ busy: false, error: errText(e) }))}
              className="rounded-md px-3 py-1 text-body hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
            >
              2D Draft +
            </button>
          ) : (
            <span className="px-3 py-1 text-muted-foreground">2D Draft</span>
          )}
          <span aria-current="page" className="rounded-md bg-[var(--color-primary-light)] px-3 py-1 font-semibold text-[var(--color-primary-hover)]">
            3D Model
          </span>
        </nav>
        <nav aria-label="견적·BOM" className="flex gap-3">
          <Link href={`/documents/${encodeURIComponent(docId)}#quotes`} className={link} title="도면 상세의 견적 영역: 3D 모델로 견적, 견적 목록">
            견적
          </Link>
          <Link href={`/documents/${encodeURIComponent(docId)}/bom`} className={link} title="이 도면의 BOM(부품표)과 ERP 업로드 파일">
            BOM
          </Link>
        </nav>
        {me && !canEdit && <span className="text-muted-foreground">읽기 전용</span>}
        <span className="flex-1" />
        <CopilotToggle />
      </header>

      <div className="flex min-h-0 flex-1">
        <ResizablePanel storageKey="ax-tools-w" defaultWidth={256} edge="right" aria-label="3D Model 도구" className="space-y-3 border-r border-line bg-card p-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">3D Model</h2>
            <span className="text-xs text-muted-foreground">Feature</span>
          </div>
          {canEdit && (
            <div className="space-y-2.5">
              <div className="space-y-1 rounded-md border border-line bg-background/60 p-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">2D 도면 → 3D 생성</p>
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    disabled={!revId && !fromRev}
                    title={revId || fromRev ? "2D 도면의 닫힌 프로파일을 선택해 3D 솔리드로 돌출합니다" : "2D 도면 리비전이 없습니다"}
                    onClick={() => setDialog("EXTRUDE")}
                    className={revId || fromRev ? btnPrimary : btn2}
                  >
                    2D → 돌출
                  </button>
                  <button
                    type="button"
                    disabled={!revId && !fromRev}
                    title={revId || fromRev ? "2D 도면의 프로파일을 회전축 기준으로 회전해 3D 형상을 만듭니다" : "2D 도면 리비전이 없습니다"}
                    onClick={() => setDialog("REVOLVE")}
                    className={btn2}
                  >
                    2D → 회전
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">3D 스케치 · 형상</p>
                <div className="flex flex-wrap gap-1">
                  <button type="button" disabled={!!session} title="평면이나 부품 면에 구속 스케치를 그립니다" onClick={() => setDialog("PLANE")} className={btn2}>
                    Sketch
                  </button>
                  <button type="button" title="상자·원통·원뿔·구·토러스·평기어(인벌류트)" onClick={() => setDialog("PRIMITIVE")} className={btn2}>
                    원시 형상
                  </button>
                  <button type="button" title="스케치 외곽으로 판을 만들고 모서리를 절곡합니다 (전개도·절곡 견적)" onClick={() => setDialog("SHEET")} className={btn2}>
                    판금
                  </button>
                  <button type="button" title="열린 스케치로 곡면을 만들고 자르기·꿰매기·두께로 솔리드를 만듭니다" onClick={() => setDialog("SURF")} className={btn2}>
                    곡면
                  </button>
                  <button type="button" title="볼트·너트·와셔(KS): BOM과 견적(구매 단가)에 들어갑니다" onClick={() => setDialog("STANDARD")} className={btn2}>
                    규격품
                  </button>
                  <button
                    type="button"
                    title="다각도·연속 사진과 기준 척도 치수로 3D 실측 모형을 자동 생성합니다 (Antigravity SDK AI 지원)"
                    onClick={() => setDialog("PHOTO3D")}
                    className={btn2}
                  >
                    사진 → 3D
                  </button>
                  {sel && isSheet(sel) && (
                    <button
                      type="button"
                      title="선택한 판금의 전개도 DXF (CUT·BEND 레이어: 레이저·2D 견적용)"
                      onClick={() => download(`/features/${sel.feature_id}/sheet?format=dxf`, `${d?.doc_no ?? "sheet"}-flat.dxf`).catch((e) => setIo({ busy: false, error: errText(e) }))}
                      className={btn2}
                    >
                      전개도 DXF
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">편집 · 가공 · 측정</p>
                <div className="flex flex-wrap gap-1">
                  <button type="button" disabled={!canBoolean} title={canBoolean ? undefined : "표시 중인 형상이 2개 이상 필요합니다"} onClick={() => setDialog("BOOLEAN")} className={btn2}>
                    Boolean
                  </button>
                  <button type="button" disabled={!booleanCandidates(features).length} title="필렛·모따기·구멍·패턴·대칭·쉘" onClick={() => setDialog("MACH")} className={btn2}>
                    가공
                  </button>
                  <button type="button" disabled={!sel || !drawn(sel) || !!refPick} title={sel && drawn(sel) ? "선택한 형상의 길이·면적·거리·각도·부피·질량·무게중심" : "화면에 보이는 형상을 먼저 선택하세요"} onClick={() => sel && setMeasure({ bodyId: sel.feature_id, picks: [] })} className={btn2}>
                    측정
                  </button>
                  <button
                    type="button"
                    disabled={!canEdit || !sel || !drawn(sel) || !meshes[key(sel)]}
                    title={sel && drawn(sel) ? "선택한 형상의 한 면을 고정하고 다른 면에 힘을 줘 변위·응력·안전율을, 또는 고유진동수를 봅니다" : "화면에 보이는 형상을 먼저 선택하세요"}
                    onClick={() => setCae(true)}
                    className={btn2}
                  >
                    구조 해석
                  </button>
                  <button
                    type="button"
                    disabled={!canEdit || !sel || !drawn(sel) || !meshes[key(sel)]}
                    title={sel && drawn(sel) ? "선택한 형상의 구멍·포켓을 찾아 공구 경로와 G코드를 만듭니다" : "화면에 보이는 형상을 먼저 선택하세요"}
                    onClick={() => setCam(true)}
                    className={btn2}
                  >
                    가공 경로
                  </button>
                  <label className={`${btn2} cursor-pointer has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50`}>
                    가져오기
                    <input
                      type="file"
                      accept=".step,.stp,.iges,.igs,.stl,.xyz,.ply"
                      disabled={io.busy}
                      className="sr-only"
                      onChange={(e) => {
                        void importFile(e.target.files?.[0]);
                        e.target.value = "";
                      }}
                    />
                  </label>
                </div>
              </div>
            </div>
          )}
          <div className="flex items-center gap-1">
            <span className="text-xs text-muted-foreground">내보내기</span>
            {(Object.keys(EXPORT_EXT) as ExportFmt[]).map((fmt) => (
              <button key={fmt} type="button" disabled={io.busy || !shown.length} onClick={() => void exportFile(fmt)} className={btn2}>
                {fmt}
              </button>
            ))}
          </div>
          {canEdit && (
            <button type="button" disabled={io.busy || !shown.length} title="보이는 형상으로 투상도·단면·치수가 들어간 제작도면(DXF 리비전)을 만듭니다" onClick={() => setDrawing(true)} className={btn2}>
              도면 만들기
            </button>
          )}
          {drawing && <DrawingDialog docId={docId} onDone={(rid) => router.push(`/viewer/${rid}?doc=${encodeURIComponent(docId)}`)} onClose={() => setDrawing(false)} />}
          {io.busy && <Loading />}
          <Err text={io.error} />
          <Err text={(feats.error && errText(feats.error)) || (doc.error && errText(doc.error)) || meshError} />
          {!feats.data && !feats.error ? <Loading /> : <FeatureTree features={tree} selectedId={selectedId} onSelect={setSelectedId} bar={barAt} onBar={setBar} />}
        </ResizablePanel>

        {session ? (
          <SketchWorkspace key={session.featureId ?? "new"} session={session} docId={docId} meshes={shown} others={sketches} onSaved={done} onCancel={() => setSession(null)} />
        ) : (
          <main className="relative min-w-0 flex-1">
            <ThreeViewport
              meshes={viewMeshes}
              selectedId={selectedId}
              onSelect={setSelectedId}
              overlays={sketches}
              refPick={viewPick}
              zebraId={zebra ? selectedId : null}
              cloud={cloud}
              extra={caeDrawing ?? camDrawing ?? stockDrawing}
              onFacePick={
                facePick
                  ? (point, normal) => {
                      setFacePick(null);
                      facePick.pick(point, normal);
                    }
                  : null
              }
            />
            {measure && <MeasurePanel bodyId={measure.bodyId} picks={measure.picks} onClose={() => setMeasure(null)} />}
            {stockView && !caeView && !camPath && !measure && <StockMapView map={stockView.map} onGroup={setStockDrawing} onClose={() => setStockView(null)} />}
            {camPath && !caeView && !measure && <CamPathView key={camPath.setup_id} toolpath={camPath} onGroup={setCamDrawing} onClose={() => setCamPath(null)} />}
            {caeView && !measure && <CaeResultOverlay key={caeView.result.study_id} result={caeView.result} onGroup={setCaeDrawing} onClose={() => setCaeView(null)} />}
            {refPick && (
              <div role="dialog" aria-label="3D 선택" className="absolute top-3 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-md border border-line bg-card px-3 py-2 text-sm shadow">
                <span className="text-body">
                  {refPick.mode === "EDGE" ? "모서리" : "면"}를 클릭해 고르거나 해제하세요 · <b>{refPick.selected.length}개</b>
                </span>
                <button type="button" onClick={() => (refPick.cancel(), setRefPick(null))} className={btn2}>
                  취소
                </button>
                <button type="button" disabled={!refPick.selected.length} onClick={() => (refPick.done(refPick.selected), setRefPick(null))} className={btnPrimary}>
                  완료
                </button>
              </div>
            )}
          </main>
        )}

        {!session && dialog === "PRIMITIVE" && <PrimitiveDialog docId={docId} onClose={() => setDialog(null)} onDone={done} inline />}
        {!session && dialog === "STANDARD" && <StandardDialog docId={docId} onClose={() => setDialog(null)} onDone={done} inline />}
        {!session && dialog === "SURF" && <SurfaceDialog docId={docId} features={features} onPickRefs={pickRefs} onClose={() => setDialog(null)} onDone={done} />}
        {!session && dialog === "BOOLEAN" && <BooleanDialog docId={docId} features={features} onClose={() => setDialog(null)} onDone={done} inline />}
        {!session && dialog === "MACH" && (
          <MachiningDialog
            docId={docId}
            features={features}
            initial={machInit}
            pk={{ onPickRefs: pickRefs, onPickFace: pickUpTo, sketches: holeSketches(features) }}
            onClose={() => (setDialog(null), setMachInit(undefined))}
            onDone={(id) => (setMachInit(undefined), done(id))}
            inline
          />
        )}

        {!session && (
        <ResizablePanel storageKey="ax-props-w" defaultWidth={320} edge="left" aria-label="속성" className="space-y-4 border-l border-line bg-card p-3">
          {sel ? (
            <>
              <Properties
                key={key(sel)}
                f={sel}
                features={all}
                canEdit={canEdit}
                onRollback={setBar}
                onChanged={feats.reload}
                onDeleted={() => {
                  setSelectedId(null);
                  feats.reload();
                }}
                onPickFace={pickUpTo}
                onPickRefs={pickRefs}
                onSketch={(action, f) => (action === "EDIT" ? setSession({ featureId: f.feature_id, plane: f.params.plane, entities: f.params.entities, constraints: f.params.constraints }) : setFromSketch({ kind: action, sketch: f }))}
              />
              <section aria-label="계측" className="space-y-2 border-t border-line pt-3 text-sm">
                <h3 className="font-semibold text-foreground">계측</h3>
                {m ? (
                  <dl className="space-y-1.5 rounded-lg border border-[var(--color-border-strong)] bg-background/70 p-2.5 font-mono text-xs tabular-nums">
                    {m.volume_mm3 != null && <Metric label="부피" value={`${num(m.volume_mm3)} mm³`} />}
                    {m.surface_area_mm2 != null && <Metric label="표면적" value={`${num(m.surface_area_mm2)} mm²`} />}
                    {m.bbox?.size && <Metric label="BBox" value={`${m.bbox.size.map(num).join(" × ")} mm`} />}
                    {m.holes && <Metric label="구멍" value={holeText(m.holes)} />}
                    {m.holes?.thread && <Metric label="탭 깊이" value={m.holes.thread.length == null ? "관통" : `${num(m.holes.thread.length)} mm`} />}
                  </dl>
                ) : (
                  <p className="text-muted-foreground">계측값이 없습니다.</p>
                )}
              </section>
              {m && <SurfaceAnalysis key={`a${key(sel)}`} featureId={sel.feature_id} zebra={zebra} onZebra={setZebra} onCloud={setCloud} />}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Feature를 선택하세요.</p>
          )}
        </ResizablePanel>
        )}
      </div>

      {!session && tree.length > 0 && <FeatureTimeline features={tree} selectedId={selectedId} onSelect={setSelectedId} bar={barAt} onBar={setBar} />}

      <footer className="flex h-8 shrink-0 items-center gap-6 border-t border-line bg-muted px-4 font-mono text-xs text-body">
        <span>선택: {sel ? featureName(sel) : "-"}</span>
        <span>삼각형 {tris.toLocaleString("ko-KR")}</span>
        <span>단위 mm</span>
        <span role="status" className="ml-auto font-sans text-body">
          {refPick ? "모서리·면 선택: 좌 클릭 선택/해제 · 좌 드래그 회전 · Esc 취소" : measure ? "측정: 모서리·면 좌 클릭 선택/해제 · Esc 닫기" : facePick ? facePick.hint : session ? "스케치 모드: 좌 클릭 작도·선택 · 우 드래그 이동 · 휠 확대/축소" : "좌 드래그 회전 · 우 드래그 이동 · 휠 확대/축소"}
        </span>
      </footer>

      {(dialog === "EXTRUDE" || dialog === "REVOLVE") && (fromRev || revId) && (
        <SketchDialog
          kind={dialog}
          docId={docId}
          revisionId={(fromRev || revId)!}
          initialHandles={initialHandles}
          from2d={Boolean(fromRev)}
          onClose={() => setDialog(null)}
          onDone={done}
        />
      )}
      {dialog === "PLANE" && (
        <PlaneDialog
          hasBodies={!!shown.length}
          onClose={() => setDialog(null)}
          onPlane={(k) => {
            setDialog(null);
            setSession({ featureId: null, plane: PLANES[k], entities: [], constraints: [] });
          }}
          onFace={() => {
            setDialog(null);
            setFacePick({ pick: (point, normal) => setSession({ featureId: null, plane: facePlane(point, normal), entities: [], constraints: [] }), cancel: NOOP, hint: "스케치할 평평한 면을 클릭하세요 (Esc 취소)" });
          }}
        />
      )}
      {fromSketch && (fromSketch.kind === "SWEEP" || fromSketch.kind === "LOFT") && (
        <SweepLoftDialog
          kind={fromSketch.kind}
          sketch={fromSketch.sketch}
          sketches={features.filter((x): x is SketchFeature => x.feature_type === "SKETCH" && x.visible)}
          docId={docId}
          onClose={() => setFromSketch(null)}
          onDone={done}
        />
      )}
      {fromSketch && fromSketch.kind !== "SWEEP" && fromSketch.kind !== "LOFT" && (
        <FromSketchDialog kind={fromSketch.kind} sketch={fromSketch.sketch} docId={docId} features={features} onPickFace={pickUpTo} onClose={() => setFromSketch(null)} onDone={done} />
      )}
      {dialog === "SHEET" && (
        <SheetDialog
          docId={docId}
          features={features}
          initial={sheetInit}
          onClose={() => (setDialog(null), setSheetInit(undefined))}
          onDone={(id) => (setSheetInit(undefined), done(id))}
        />
      )}
      {dialog === "PHOTO3D" && <Photo3dDialog docId={docId} onClose={() => setDialog(null)} onDone={done} />}
      {cae && sel && meshes[key(sel)] && (
        <CaeQuickPanel
          key={sel.feature_id}
          docId={docId}
          featureId={sel.feature_id}
          name={`#${sel.seq} ${sel.feature_type}`}
          bbox={meshes[key(sel)].bbox}
          onClose={() => setCae(false)}
          onShow={(result) => {
            setCamPath(null);
            setStockView(null);
            setCaeView({ featureId: sel.feature_id, result });
            setCae(false);
          }}
          onPickFaces={(initial, done, cancel) => pickRefs(sel.feature_id, "FACE", initial, done, cancel)}
        />
      )}
      {cam && sel && meshes[key(sel)] && (
        <CamQuickPanel
          key={sel.feature_id}
          docId={docId}
          featureId={sel.feature_id}
          name={`#${sel.seq} ${sel.feature_type}`}
          mesh={meshes[key(sel)]}
          onClose={() => setCam(false)}
          onShow={(tp) => {
            setCaeView(null);
            setStockView(null);
            setCamPath(tp);
            setCam(false);
          }}
          onShowStock={(map) => {
            setCaeView(null);
            setCamPath(null);
            setStockView({ featureId: sel.feature_id, map });
            setCam(false);
          }}
        />
      )}
    </div>
  );
}

export default function ModelPage({ params }: { params: Promise<{ documentId: string }> }) {
  const { documentId } = use(params);
  return (
    <DesktopOnly back={`/documents/${encodeURIComponent(documentId)}`}>
      <Suspense>
        <ModelRoute docId={documentId} />
      </Suspense>
    </DesktopOnly>
  );
}

function ModelRoute({ docId }: { docId: string }) {
  // FN-18 "도면에서 보기" from a 3D quote line: ?select=featureId
  // 2D Draft -> 3D Model handoff: ?from_rev=<revId>&action=extrude|revolve&handles=h1,h2
  const sp = useSearchParams();
  const first = parseSelect(sp.get("select"), "feature")[0];
  const { fromRev, action, handles } = parseFrom2dParams(sp);
  const doc = useApi<Doc>(`/documents/${encodeURIComponent(docId)}`);
  if (doc.error)
    // S12: keep a way back and a retry instead of a bare error
    return (
      <div className="space-y-3 p-6 text-sm">
        <Link href={`/documents/${encodeURIComponent(docId)}`} className={link}>
          ← 도면 상세
        </Link>
        <Err text={errText(doc.error)} />
        <button type="button" onClick={doc.reload} className={btn2}>
          다시 시도
        </button>
      </div>
    );
  if (!doc.data) return <Loading />;
  // Track 9 Q2: an assembly places other parts instead of holding features
  if (doc.data.doc_type === "ASSEMBLY") return <AssemblyWorkbench doc={doc.data} />;
  return <Workbench docId={docId} initial={first ? Number(first) : null} fromRev={fromRev} initialAction={action} initialHandles={handles} />;
}
