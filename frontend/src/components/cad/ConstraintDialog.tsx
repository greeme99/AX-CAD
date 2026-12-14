"use client";

import { useCallback, useState } from "react";
import { btn2, btnPrimary, Err, field, Modal, Field } from "@/components/ui";
import { api } from "@/lib/api";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Ref = { handle: string; p: string };
type Constraint = { type: string; refs: Ref[]; value?: number | string | null };
type Entity = { handle: string; dxf_type: string; geom: Record<string, unknown>; vertices?: number[][]; closed?: boolean };
type Param = { name: string; expression: string; value?: number | null; deps?: string[] };

type SolveResult = {
  entities: { handle: string; type: string; [k: string]: unknown }[];
  dof: number;
  status: string;
  conflicting: number[];
  redundant: number[];
};

type AutoResult = { constraints: Constraint[]; count: number };
type EvalResult = { parameters: Param[] };

// ---------------------------------------------------------------------------
// Constraint type labels (한국어)
// ---------------------------------------------------------------------------

const C_LABELS: Record<string, string> = {
  COINCIDENT: "일치",
  CONCENTRIC: "동심",
  HORIZONTAL: "수평",
  VERTICAL: "수직",
  PARALLEL: "평행",
  PERPENDICULAR: "직교",
  TANGENT: "접선",
  EQUAL: "같음",
  FIXED: "고정",
  DISTANCE: "거리",
  DISTANCE_X: "X 거리",
  DISTANCE_Y: "Y 거리",
  RADIUS: "반지름",
  DIAMETER: "지름",
  ANGLE: "각도",
  POINT_ON_OBJECT: "점 위에",
  SYMMETRIC: "대칭",
};

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

interface Props {
  entities: Entity[];
  constraints: Constraint[];
  parameters: Param[];
  onClose: () => void;
  onApply: (solved: SolveResult, constraints: Constraint[], params: Param[]) => void;
}

export default function ConstraintDialog({ entities, constraints: initCons, parameters: initParams, onClose, onApply }: Props) {
  const [cons, setCons] = useState<Constraint[]>(initCons);
  const [params, setParams] = useState<Param[]>(initParams);
  const [err, setErr] = useState<string | null>(null);
  const [solving, setSolving] = useState(false);
  const [dof, setDof] = useState<number | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  // -- add parameter
  const [pName, setPName] = useState("");
  const [pExpr, setPExpr] = useState("");

  // Solve
  const solve = useCallback(async () => {
    setSolving(true);
    setErr(null);
    try {
      const result = await api<SolveResult>("/constraint2d/solve", {
        method: "POST",
        json: { entities, constraints: cons, parameters: params.map((p) => ({ name: p.name, expression: p.expression })) },
      });
      setDof(result.dof);
      setStatus(result.status);
      onApply(result, cons, params);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "풀기 실패");
    } finally {
      setSolving(false);
    }
  }, [entities, cons, params, onApply]);

  // Auto-constrain
  const autoConstrain = useCallback(async () => {
    setErr(null);
    try {
      const result = await api<AutoResult>("/constraint2d/auto", {
        method: "POST",
        json: { entities, tolerance: 1.0 },
      });
      setCons((prev) => [...prev, ...result.constraints]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "자동 구속 실패");
    }
  }, [entities]);

  // Evaluate params
  const evalParams = useCallback(async () => {
    setErr(null);
    try {
      const result = await api<EvalResult>("/constraint2d/params/eval", {
        method: "POST",
        json: { parameters: params.map((p) => ({ name: p.name, expression: p.expression })) },
      });
      setParams(result.parameters);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "매개변수 계산 실패");
    }
  }, [params]);

  const removeCon = (idx: number) => setCons((prev) => prev.filter((_, i) => i !== idx));
  const removeParam = (idx: number) => setParams((prev) => prev.filter((_, i) => i !== idx));

  const addParam = () => {
    if (!pName.trim() || !pExpr.trim()) return;
    setParams((prev) => [...prev, { name: pName.trim(), expression: pExpr.trim() }]);
    setPName("");
    setPExpr("");
  };

  return (
    <Modal title="2D 파라메트릭 구속" onClose={onClose} wide>
      <div className="space-y-4 text-sm">
        {/* Status bar */}
        <div className="flex items-center gap-4 text-xs text-muted-foreground">
          <span>엔티티: {entities.length}</span>
          <span>구속: {cons.length}</span>
          <span>매개변수: {params.length}</span>
          {dof !== null && <span className={dof === 0 ? "font-bold text-green-600" : "font-bold text-amber-600"}>자유도(DOF): {dof}</span>}
          {status && <span>상태: {status}</span>}
        </div>

        <Err text={err} />

        {/* Constraints list */}
        <details open>
          <summary className="cursor-pointer font-medium">구속 ({cons.length})</summary>
          <div className="mt-2 max-h-48 space-y-1 overflow-auto">
            {cons.length === 0 ? (
              <p className="text-muted-foreground">구속이 없습니다. 자동 구속을 실행하세요.</p>
            ) : (
              cons.map((c, i) => (
                <div key={i} className="flex items-center gap-2 rounded border border-line px-2 py-1">
                  <span className="font-mono text-xs">{C_LABELS[c.type] ?? c.type}</span>
                  <span className="flex-1 text-xs text-muted-foreground">{c.refs.map((r) => `${r.handle}:${r.p}`).join(" ↔ ")}</span>
                  {c.value != null && <span className="font-mono text-xs">{String(c.value)}</span>}
                  <button type="button" className="text-red-500 hover:text-red-700" onClick={() => removeCon(i)} aria-label="삭제">
                    ×
                  </button>
                </div>
              ))
            )}
          </div>
          <div className="mt-2 flex gap-2">
            <button type="button" className={btn2} onClick={autoConstrain}>
              자동 구속
            </button>
          </div>
        </details>

        {/* Parameters */}
        <details>
          <summary className="cursor-pointer font-medium">매개변수 ({params.length})</summary>
          <div className="mt-2 max-h-40 space-y-1 overflow-auto">
            {params.map((p, i) => (
              <div key={i} className="flex items-center gap-2 rounded border border-line px-2 py-1">
                <span className="font-mono text-xs font-bold">{p.name}</span>
                <span className="font-mono text-xs">=</span>
                <span className="flex-1 font-mono text-xs">{p.expression}</span>
                {p.value != null && <span className="text-xs text-muted-foreground">→ {p.value}</span>}
                <button type="button" className="text-red-500 hover:text-red-700" onClick={() => removeParam(i)} aria-label="삭제">
                  ×
                </button>
              </div>
            ))}
          </div>
          <div className="mt-2 flex items-end gap-2">
            <Field label="이름">
              <input value={pName} onChange={(e) => setPName(e.target.value)} className={`${field} w-24`} placeholder="d1" />
            </Field>
            <Field label="수식">
              <input value={pExpr} onChange={(e) => setPExpr(e.target.value)} className={`${field} w-40`} placeholder="100" />
            </Field>
            <button type="button" className={btn2} onClick={addParam}>
              추가
            </button>
            <button type="button" className={btn2} onClick={evalParams}>
              계산
            </button>
          </div>
        </details>

        {/* Actions */}
        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <button type="button" className={btn2} onClick={onClose}>
            닫기
          </button>
          <button type="button" className={btnPrimary} disabled={solving || entities.length === 0} onClick={solve}>
            {solving ? "풀기..." : "풀기"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
