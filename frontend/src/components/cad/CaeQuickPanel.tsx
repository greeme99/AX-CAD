"use client";

import { useCallback, useEffect, useState } from "react";
import { btn2, btnPrimary, Err, field, Field, Modal } from "@/components/ui";
import { api, download, errText } from "@/lib/api";
import { AXES, defaultMesh, freqText, historyLine, materialLabel, MATERIALS, MODE_COUNT, quickProblem, SIDES, studyBody, verdict, waitSolved, type Axis, type PastStudy, type QuickKind, type Side } from "@/lib/cad/caeQuick";
import type { CaeResultData } from "@/lib/cad/cae";
import type { BBox, Sig } from "@/lib/cad/mesh";

type Study = { study_id: number; status: string; node_count: number | null; element_count: number | null; max_disp_mm: number | null; max_von_mises_mpa: number | null; min_safety_factor: number | null; analysis_type?: string; error_code?: string | null; summary_metrics?: { frequencies_hz?: number[]; mesh_size_used_mm?: number; error_message?: string } };
const SOLVE_TIMEOUT_MS = 3 * 60 * 1000; // S11: past 3 minutes the page stops waiting (the result file)
const num = (v: number | null, d = 2) => (v === null ? "-" : v.toLocaleString("ko-KR", { maximumFractionDigits: d }));
// 12/28: the server retries a grid too coarse for a thin wall or a gear's teeth finer; say so
const refined = (s: Study) => (s.summary_metrics?.mesh_size_used_mm ? ` · 얇은 부분을 담으려고 요소 크기를 ${num(s.summary_metrics.mesh_size_used_mm)} mm로 줄여 풀었습니다` : "");

/** 12/22 점검 S1 1단계: fix one side of the selected body, push another, and read the largest
 * displacement, von Mises stress and the lowest safety factor (static, linear, tet4). */
// 12/23: the model page's face picker (the panel hides while the user clicks faces in 3D)
export type PickFaces = (initial: Sig[], done: (faces: Sig[]) => void, cancel: () => void) => void;

export default function CaeQuickPanel({ docId, featureId, name, bbox, onClose, onShow, onPickFaces }: { docId: string; featureId: number; name: string; bbox: BBox; onClose: () => void; onShow?: (r: CaeResultData) => void; onPickFaces?: PickFaces }) {
  const [kind, setKind] = useState<QuickKind>("STATIC");
  const [fixed, setFixed] = useState<Side>("X-");
  const [fixedFaces, setFixedFaces] = useState<Sig[]>([]);
  const [loadedFaces, setLoadedFaces] = useState<Sig[]>([]);
  const [picking, setPicking] = useState(false);
  const [loaded, setLoaded] = useState<Side>("X+");
  const [force, setForce] = useState("1000");
  const [dir, setDir] = useState<Axis>("z");
  const [sign, setSign] = useState<1 | -1>(-1);
  const [mat, setMat] = useState(MATERIALS[0].material_code);
  const [meshMm, setMeshMm] = useState(String(defaultMesh(bbox)));
  const [busy, setBusy] = useState(false);
  const [solving, setSolving] = useState<number | null>(null); // seconds since the solve started
  const [err, setErr] = useState<string | null>(null);
  const [study, setStudy] = useState<Study | null>(null);
  const [past, setPast] = useState<PastStudy[] | null>(null); // 12/23: this body's earlier studies, newest first

  const loadPast = useCallback(
    () =>
      api<{ studies: PastStudy[] }>(`/documents/${encodeURIComponent(docId)}/cae/studies?feature_id=${featureId}&limit=10`)
        .then((r) => setPast(r.studies))
        .catch(() => setPast([])),
    [docId, featureId],
  );
  useEffect(() => {
    void loadPast();
  }, [loadPast]);

  const material = MATERIALS.find((m) => m.material_code === mat) ?? MATERIALS[0];
  const input = { featureId, bbox, fixed, loaded, forceN: Number(force), dir, sign, material, meshMm: Number(meshMm), kind, fixedFaces, loadedFaces };
  const modal = study?.analysis_type === "MODAL";
  const problem = quickProblem(input);
  const v = verdict(study?.min_safety_factor ?? null);

  async function run() {
    if (problem) return;
    setBusy(true);
    setErr(null);
    setStudy(null);
    const t0 = Date.now();
    const tick = setInterval(() => setSolving(Math.round((Date.now() - t0) / 1000)), 1000);
    setSolving(0);
    try {
      const s = await api<Study>(`/documents/${encodeURIComponent(docId)}/cae/studies`, { method: "POST", json: studyBody(input) });
      const started = await api<Study>(`/cae/studies/${s.study_id}/solve`, { method: "POST", json: { background: true } });
      void loadPast();
      setStudy(started.status === "SOLVED" ? started : await waitSolved(() => api<Study>(`/cae/studies/${s.study_id}`)));
    } catch (e) {
      setErr(errText(e));
    } finally {
      clearInterval(tick);
      setSolving(null);
      setBusy(false);
      void loadPast();
    }
  }

  // S1 2단계: the node values of the solved study, drawn over the model by the 3D view
  async function show() {
    if (!study || !onShow) return;
    setBusy(true);
    setErr(null);
    try {
      onShow(await api<CaeResultData>(`/cae/studies/${study.study_id}/result`, { timeoutMs: SOLVE_TIMEOUT_MS }));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  const pick = (faces: Sig[], setFaces: (f: Sig[]) => void) => {
    if (!onPickFaces) return;
    setPicking(true);
    onPickFaces(
      faces,
      (f) => (setPicking(false), setFaces(f), setStudy(null)),
      () => setPicking(false),
    );
  };
  const sideSelect = (label: string, value: Side, set: (s: Side) => void, faces: Sig[], setFaces: (f: Sig[]) => void) => (
    <Field label={label}>
      <select
        value={faces.length ? "PICK" : value}
        onChange={(e) => (e.target.value === "PICK" ? pick(faces, setFaces) : (setFaces([]), set(e.target.value as Side)))}
        className={field}
      >
        {SIDES.map((s) => (
          <option key={s.side} value={s.side}>
            {s.label}
          </option>
        ))}
        {onPickFaces && <option value="PICK">{faces.length ? `3D에서 고른 면 ${faces.length}개` : "3D에서 면 고르기…"}</option>}
      </select>
      {faces.length > 0 && onPickFaces && (
        <button type="button" className="mt-1 text-xs text-[var(--color-primary)] underline" onClick={() => pick(faces, setFaces)}>
          면 다시 고르기
        </button>
      )}
    </Field>
  );
  if (picking) return null; // the 3D view takes the clicks; its footer says what to do

  return (
    <Modal title={`구조 해석 (간이) · ${name}`} onClose={onClose} wide>
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          바깥 상자 면이나 3D에서 고른 면(축 구멍, 이 한 개 등)을 고정하고 다른 면에 힘을 주거나(정적), 고정한 채 흔들리기 쉬운 진동수를 구합니다(고유진동수). 사면체 요소 선형 해석이라 설계 초기 점검용이며, 최종 판정은 상세 해석으로 확인하세요.
        </p>
        <div className="flex gap-1" role="group" aria-label="해석 종류">
          {(
            [
              ["STATIC", "정적 (힘·응력)"],
              ["MODAL", `고유진동수 (${MODE_COUNT}차까지)`],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" onClick={() => (setKind(k), setStudy(null))} className={`rounded px-2 py-0.5 text-xs font-medium ${kind === k ? "bg-[var(--color-primary)] text-white" : "border border-line bg-card text-foreground hover:bg-hover"}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {sideSelect("고정면", fixed, setFixed, fixedFaces, setFixedFaces)}
          {kind === "STATIC" && sideSelect("하중면", loaded, setLoaded, loadedFaces, setLoadedFaces)}
          <Field label="재질">
            <select value={mat} onChange={(e) => setMat(e.target.value)} className={field}>
              {MATERIALS.map((m) => (
                <option key={m.material_code} value={m.material_code}>
                  {materialLabel(m)}
                </option>
              ))}
            </select>
          </Field>
          {kind === "STATIC" && (
            <Field label="하중 (N)">
              <input type="number" min="1" value={force} onChange={(e) => setForce(e.target.value)} className={`${field} font-mono`} />
            </Field>
          )}
          {kind === "STATIC" && (
            <Field label="하중 방향">
              <select value={`${sign}${dir}`} onChange={(e) => (setSign(e.target.value.startsWith("-") ? -1 : 1), setDir(e.target.value.slice(-1) as Axis))} className={field}>
                {AXES.flatMap((a) => [
                  <option key={`-1${a}`} value={`-1${a}`}>
                    −{a.toUpperCase()}
                  </option>,
                  <option key={`1${a}`} value={`1${a}`}>
                    +{a.toUpperCase()}
                  </option>,
                ])}
              </select>
            </Field>
          )}
          <Field label="요소 크기 (mm)">
            <input type="number" min="0.1" step="0.1" value={meshMm} onChange={(e) => setMeshMm(e.target.value)} className={`${field} font-mono`} />
          </Field>
        </div>
        {problem && <p className="text-amber-800">{problem}</p>}
        {solving !== null && (
          <p role="status" className="text-muted-foreground">
            서버에서 해석하고 있습니다 ({solving}초). 얇은 벽이 있는 고유진동수 해석은 몇 분 걸릴 수 있으니 창을 닫지 말고 기다려 주세요.
          </p>
        )}
        <Err text={err} />
        {study && modal && (
          <section aria-label="해석 결과" className="space-y-1 rounded-md border border-line p-3">
            <p>
              고유진동수 <b className="font-mono">{freqText(study.summary_metrics?.frequencies_hz)}</b>
            </p>
            <p className="text-xs text-muted-foreground">
              모터·팬 회전수(rpm÷60)나 맞물림 주파수가 1차 진동수 가까이 오면 공진 위험이 있습니다. 절점 {num(study.node_count, 0)} · 요소 {num(study.element_count, 0)}
              {refined(study)}
            </p>
          </section>
        )}
        {study && !modal && (
          <section aria-label="해석 결과" className="space-y-1 rounded-md border border-line p-3">
            <p>
              최대 변위 <b className="font-mono">{num(study.max_disp_mm, 4)} mm</b> · 최대 von Mises 응력 <b className="font-mono">{num(study.max_von_mises_mpa)} MPa</b> · 최소 안전율{" "}
              <b className="font-mono">{num(study.min_safety_factor)}</b>
            </p>
            {v && <p className={v.ok ? "text-emerald-700" : "text-red-700"}>{v.text}</p>}
            <p className="text-xs text-muted-foreground">
              절점 {num(study.node_count, 0)} · 요소 {num(study.element_count, 0)}
              {refined(study)}
            </p>
          </section>
        )}
        {past && past.length > 0 && (
          <details className="rounded-md border border-line p-2" open={!study}>
            <summary className="cursor-pointer text-sm font-medium">지난 해석 {past.length}건</summary>
            <ul className="mt-1 space-y-1">
              {past.map((p) => (
                <li key={p.study_id} className="flex items-center justify-between gap-2 text-xs">
                  <span className={study?.study_id === p.study_id ? "font-semibold" : ""}>
                    #{p.study_id} {historyLine(p, bbox)}
                  </span>
                  {p.status === "SOLVED" && (
                    <button type="button" className={btn2} disabled={busy || study?.study_id === p.study_id} onClick={() => (setErr(null), setStudy(p))}>
                      열기
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </details>
        )}
        <div className="flex justify-end gap-2">
          {study && onShow && (
            <button type="button" className={btn2} disabled={busy} onClick={() => void show()}>
              {modal ? "3D에 진동 모양 표시" : "3D에 결과 표시"}
            </button>
          )}
          {study && (
            <button type="button" className={btn2} onClick={() => download(`/cae/studies/${study.study_id}/report`, `cae-${study.study_id}.pdf`).catch((e) => setErr(errText(e)))}>
              보고서 PDF
            </button>
          )}
          <button type="button" className={btn2} onClick={onClose}>
            닫기
          </button>
          <button type="button" className={btnPrimary} disabled={busy || !!problem} onClick={() => void run()}>
            {busy ? "해석 중..." : study ? "다시 해석" : "해석"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
