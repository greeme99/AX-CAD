"use client";

import { useMemo, useState } from "react";
import type * as THREE from "three";
import CamPanel from "@/components/cad/CamPanel";
import type { StockMap } from "@/components/cad/StockMapView";
import { btn2, btnPrimary, Err, field, Field, Modal } from "@/components/ui";
import { api, download, errText } from "@/lib/api";
import type { CamToolpathData } from "@/lib/cad/cam";
import { blank, cycleText, drills, endmills, footprint, initialPlan, planOps, POSTS, programOk, simGrid, usedDiameters, type CamTool, type Plan, type Post, type Recognized } from "@/lib/cad/camQuick";
import type { MeshJson } from "@/lib/cad/mesh";

type Setup = { setup_id: number; post_target: Post };
type Sim = { initial_volume_mm3: number; removed_volume_mm3: number; remaining_volume_mm3: number; rapid_collision_count: number; gouge_count: number; max_gouge_mm: number; heights?: number[][] };
type Verify = { post_target?: Post; ok: boolean; line_count: number; errors: string[]; warnings: string[]; max_rpm_seen: number; max_feed_seen: number };
const vol = (v: number) => (v >= 10000 ? `${(v / 1000).toLocaleString("ko-KR", { maximumFractionDigits: 1 })} cm³` : `${Math.round(v).toLocaleString("ko-KR")} mm³`);
const STEP_TIMEOUT_MS = 2 * 60 * 1000; // S11: past 2 minutes a step stops waiting

/** 12/22 점검 다음 단계(CAM): recognise the holes and pockets of the selected body, give each a tool,
 * and build the 2.5D toolpath. The result is drawn over the model by onShow, with the G-code. */
export default function CamQuickPanel({ docId, featureId, name, mesh, onClose, onShow, onShowStock }: { docId: string; featureId: number; name: string; mesh: MeshJson; onClose: () => void; onShow: (tp: CamToolpathData) => void; onShowStock?: (m: StockMap) => void }) {
  const bbox = mesh.bbox;
  const outline = useMemo(() => footprint(mesh), [mesh]); // the real outside shape, when the body has a flat bottom
  const [post, setPost] = useState<Post>("FANUC_MILL");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [used, setUsed] = useState(false); // the setup already holds operations: build again on a fresh one
  const [rec, setRec] = useState<Recognized | null>(null);
  const [tools, setTools] = useState<CamTool[]>([]);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [tp, setTp] = useState<CamToolpathData | null>(null);
  const [toolD, setToolD] = useState<number | null>(null); // the simulation sweeps one cutter size
  const [sim, setSim] = useState<Sim | null>(null);
  const [check, setCheck] = useState<Verify | null>(null);

  const newSetup = () => api<Setup>(`/documents/${encodeURIComponent(docId)}/cam/setups`, { method: "POST", json: { feature_id: featureId, kind: "MILL_25D", post_target: post } });

  async function recognise() {
    setBusy(true);
    setErr(null);
    setTp(null);
    setSim(null);
    setCheck(null);
    try {
      const s = await newSetup();
      const [r, t] = await Promise.all([api<Recognized>(`/cam/setups/${s.setup_id}/recognize`, { method: "POST", json: {}, timeoutMs: STEP_TIMEOUT_MS }), api<{ tools: CamTool[] }>("/cam/tools")]);
      setSetup(s);
      setUsed(false);
      setRec(r);
      setTools(t.tools);
      setPlan(initialPlan(r, t.tools));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  const ops = plan && rec ? planOps(plan, rec, bbox, outline) : [];
  const diameters = usedDiameters(ops, tools);
  const simD = toolD !== null && diameters.includes(toolD) ? toolD : (diameters[0] ?? null);
  const checkBody = () => ({ blank_bbox: blank(bbox), tool_diameter_mm: simD ?? 10, grid_step_mm: simGrid(bbox) });

  // the setup that holds the built toolpath; checks read its operations
  async function runCheck(kind: "sim" | "verify") {
    if (!tp) return;
    setBusy(true);
    setErr(null);
    try {
      if (kind === "sim") setSim(await api<Sim>(`/cam/setups/${tp.setup_id}/simulate-stock`, { method: "POST", json: { ...checkBody(), is_ball_nose: false, include_heights: true }, timeoutMs: STEP_TIMEOUT_MS }));
      else setCheck(await api<Verify>(`/cam/setups/${tp.setup_id}/verify-gcode`, { method: "POST", json: checkBody(), timeoutMs: STEP_TIMEOUT_MS }));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  async function build() {
    if (!setup || !ops.length) return;
    setBusy(true);
    setErr(null);
    setTp(null);
    setSim(null);
    setCheck(null);
    try {
      const s = used ? await newSetup() : setup;
      setSetup(s);
      for (const op of ops) {
        await api(`/cam/setups/${s.setup_id}/operations`, { method: "POST", json: op, timeoutMs: STEP_TIMEOUT_MS });
        setUsed(true);
      }
      setTp(await api<CamToolpathData>(`/cam/setups/${s.setup_id}/toolpath`, { timeoutMs: STEP_TIMEOUT_MS }));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  const edit = (f: (p: Plan) => Plan) => setPlan((p) => (p ? f(structuredClone(p)) : p));
  const toolSelect = (label: string, list: CamTool[], value: string | null, set: (v: string) => void) => (
    <select aria-label={label} value={value ?? ""} onChange={(e) => set(e.target.value)} className={`${field} w-auto`}>
      {!value && <option value="">공구 없음</option>}
      {list.map((t) => (
        <option key={t.tool_code} value={t.tool_code}>
          {t.tool_code} · Ø{t.diameter_mm}
        </option>
      ))}
    </select>
  );

  return (
    <Modal title={`가공 경로 (2.5D 밀링) · ${name}`} onClose={onClose} wide>
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">위에서 수직으로 뚫린 구멍과 바닥이 평평한 포켓을 찾아 공구를 정하고 공구 경로와 G코드를 만듭니다. 공작물 좌표 원점은 모델 원점이며, 실제 가공 전에는 CAM 담당자가 경로를 확인하세요.</p>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="컨트롤러(포스트)">
            <select value={post} disabled={!!rec} onChange={(e) => setPost(e.target.value as Post)} className={field}>
              {POSTS.map((p) => (
                <option key={p.post_target} value={p.post_target}>
                  {p.label}
                </option>
              ))}
            </select>
          </Field>
          <button type="button" className={rec ? btn2 : btnPrimary} disabled={busy} onClick={() => void recognise()}>
            {rec ? "다시 인식" : "형상 인식"}
          </button>
        </div>

        {rec && plan && (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">
              구멍 {rec.holes.length}개 · 포켓 {rec.pockets.length}개를 찾았습니다 (높이 {rec.z_min}~{rec.z_max} mm).
            </p>
            {plan.holes.map((h, i) => (
              <label key={h.group.key} className="flex flex-wrap items-center gap-2">
                <input type="checkbox" checked={h.on} disabled={!h.tool} onChange={(e) => edit((p) => ((p.holes[i].on = e.target.checked), p))} />
                <span>
                  구멍 Ø{h.group.diameter_mm} × {h.group.points.length}개, 깊이 {h.group.depth_mm} mm
                </span>
                {toolSelect(`구멍 Ø${h.group.diameter_mm} 공구`, drills(tools), h.tool, (v) => edit((p) => ((p.holes[i].tool = v), p)))}
                {!h.on && h.tool && <span className="text-xs text-[var(--color-warning-text)]">지름이 맞는 드릴이 없어 빼 두었습니다</span>}
              </label>
            ))}
            {plan.pockets.map((pk, i) => (
              <label key={i} className="flex items-center gap-2">
                <input type="checkbox" checked={pk.on} onChange={(e) => edit((p) => ((p.pockets[i].on = e.target.checked), p))} />
                포켓 {i + 1}: 면적 {Math.round(pk.pocket.area_mm2)} mm², 깊이 {pk.pocket.depth_mm} mm
              </label>
            ))}
            {plan.pockets.length > 0 && (
              <div className="flex items-center gap-2">
                포켓 공구 {toolSelect("포켓 공구", endmills(tools), plan.pocketTool, (v) => edit((p) => ((p.pocketTool = v), p)))}
              </div>
            )}
            <label className="flex flex-wrap items-center gap-2">
              <input type="checkbox" checked={plan.outline.on} onChange={(e) => edit((p) => ((p.outline.on = e.target.checked), p))} />
              외곽 윤곽 ({outline ? "바닥면 외형 기준" : "바닥면이 평평하지 않아 바깥 상자 사각형 기준"})
              {toolSelect("외곽 공구", endmills(tools), plan.outline.tool, (v) => edit((p) => ((p.outline.tool = v), p)))}
            </label>
            <button type="button" className={btnPrimary} disabled={busy || !ops.length} onClick={() => void build()}>
              공구 경로 만들기 ({ops.length}개 공정)
            </button>
          </div>
        )}

        {busy && <p className="text-muted-foreground">계산 중…</p>}
        <Err text={err} />

        {tp && (
          <div className="space-y-2 rounded-md border border-line p-3">
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div>
                <span className="block text-muted-foreground">가공 시간</span>
                <b>{cycleText(tp.cycle_time_s)}</b>
              </div>
              <div>
                <span className="block text-muted-foreground">절삭 길이</span>
                <b>{Math.round(tp.cut_length_mm).toLocaleString("ko-KR")} mm</b>
              </div>
              <div>
                <span className="block text-muted-foreground">급속 이동</span>
                <b>{Math.round(tp.rapid_length_mm).toLocaleString("ko-KR")} mm</b>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={btnPrimary} onClick={() => onShow(tp)}>
                3D에 경로 표시 · G코드
              </button>
              <button type="button" className={btn2} disabled={busy} onClick={() => void runCheck("sim")}>
                절삭 시뮬레이션
              </button>
              <button type="button" className={btn2} disabled={busy} onClick={() => void runCheck("verify")}>
                G코드 검증
              </button>
              {diameters.length > 1 && (
                <label className="flex items-center gap-1 text-xs">
                  시뮬레이션 공구
                  <select value={simD ?? ""} onChange={(e) => setToolD(Number(e.target.value))} className={`${field} w-auto py-0.5`}>
                    {diameters.map((d) => (
                      <option key={d} value={d}>
                        Ø{d}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            {sim && (
              <div className="space-y-1 text-xs" aria-label="절삭 시뮬레이션 결과">
                <p>
                  소재(바깥 상자) {vol(sim.initial_volume_mm3)} 중 <b>{vol(sim.removed_volume_mm3)}</b>을 깎고 {vol(sim.remaining_volume_mm3)}이 남습니다 (Ø{simD} 공구 기준 근사).
                </p>
                <p className={sim.rapid_collision_count || sim.gouge_count ? "text-[var(--color-danger-text)]" : "text-[var(--color-success-text)]"}>
                  {sim.rapid_collision_count || sim.gouge_count
                    ? `급속 이동 충돌 ${sim.rapid_collision_count}건 · 과절삭 ${sim.gouge_count}건(최대 ${sim.max_gouge_mm} mm)이 있습니다. 경로를 확인하세요.`
                    : "급속 이동 충돌과 과절삭이 없습니다."}
                </p>
                {sim.heights && onShowStock && simD !== null && (
                  <button type="button" className={btn2} onClick={() => onShowStock({ heights: sim.heights!, blank: blank(bbox), toolD: simD })}>
                    3D에 깎인 모양 표시
                  </button>
                )}
              </div>
            )}
            {check && (
              <div className="space-y-1 text-xs" aria-label="G코드 검증 결과">
                <p className={check.ok ? "text-[var(--color-success-text)]" : "text-[var(--color-danger-text)]"}>
                  {check.ok ? "G코드 검증 통과" : `G코드 오류 ${check.errors.length}건`} · {check.line_count}줄 · 최대 회전수 {check.max_rpm_seen} rpm · 최대 이송 {check.max_feed_seen} mm/min ({POSTS.find((p) => p.post_target === check.post_target)?.label ?? "FANUC (밀링)"} 문법)
                </p>
                {[...check.errors.map((t) => `오류: ${t}`), ...check.warnings.map((t) => `주의: ${t}`)].slice(0, 6).map((t, i) => (
                  <p key={i} className="font-mono text-muted-foreground">
                    {t}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

/** The built toolpath over the model: play it back, then download the G-code for the chosen post. */
export function CamPathView({ toolpath, onGroup, onClose }: { toolpath: CamToolpathData; onGroup: (g: THREE.Object3D | null) => void; onClose: () => void }) {
  const [err, setErr] = useState<string | null>(null);
  return (
    <div role="dialog" aria-label="공구 경로 표시" className="absolute top-3 right-3 w-80 space-y-1">
      <div className="flex justify-end">
        <button type="button" className="rounded bg-card px-2 py-0.5 text-xs text-muted-foreground shadow hover:text-foreground" onClick={onClose}>
          닫기
        </button>
      </div>
      <CamPanel
        toolpath={toolpath}
        onGroup={onGroup}
        onDownloadGcode={(prog) => {
          setErr(null);
          if (!programOk(prog)) return setErr("프로그램 이름은 영문·숫자·_ . - 로 32자까지 씁니다 (예: O0001).");
          download(`/cam/setups/${toolpath.setup_id}/gcode?program_name=${encodeURIComponent(prog)}`, `${prog}.nc`).catch((e) => setErr(errText(e)));
        }}
      />
      <Err text={err} />
    </div>
  );
}
