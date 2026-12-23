"use client";

import { useCallback, useState } from "react";
import { btn2, btnPrimary, Err, field, Modal, Field } from "@/components/ui";
import { api } from "@/lib/api";
import { ACTION_TYPES, defaultAction, parseEntities, parsePoints, pointsText } from "@/lib/blockEditor";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type DynParam = {
  name: string;
  param_type: string;
  label: string;
  default?: number;
  default_x?: number;
  default_y?: number;
  min?: number;
  max?: number;
  base_angle?: number;
  lookup_rows?: Record<string, unknown>[];
};

type Action = {
  action_type: string;
  trigger_param: string;
  entities: number[];
  distance_x?: string;
  distance_y?: string;
  base_point?: number[];
  scale_expr?: string;
  angle_expr?: string;
  mirror_line?: number[][];
  stretch_frame?: number[][];
  [k: string]: unknown;
};

type Grip = {
  grip_type: string;
  position_x: string;
  position_y: string;
  param: string;
  action_index?: number;
  tooltip: string;
};

type Entity = {
  type: string;
  [k: string]: unknown;
};

type EvalResult = {
  entities: Entity[];
  grips: { grip_type: string; x: number; y: number; param: string; tooltip: string }[];
  state: string | null;
  param_values: Record<string, number>;
};

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const PARAM_TYPES: Record<string, string> = {
  Point: "점",
  Linear: "선형",
  Polar: "극좌표",
  XY: "XY",
  Rotation: "회전",
  Flip: "반전",
  Lookup: "검색",
  Alignment: "정렬",
};

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

interface Props {
  initialDef?: {
    name: string;
    label: string;
    category: string;
    base_entities: Entity[];
    states: string[];
    dynamic_params: DynParam[];
    // stored JSON (a company template's "dynamic" part), read as the editor's actions and grips
    actions: Record<string, unknown>[];
    grips: Record<string, unknown>[];
  };
  onClose: () => void;
  onSave: (def: Record<string, unknown>, result: EvalResult) => void;
  /** 12/23 회사 블록 통합: the parameters and entities come from the company template's JSON and
   * stay as they are; here only actions and grips are edited. */
  lockParams?: boolean;
}

export default function BlockEditorDialog({ initialDef, onClose, onSave, lockParams = false }: Props) {
  const [name, setName] = useState(initialDef?.name ?? "");
  const [label, setLabel] = useState(initialDef?.label ?? "");
  const [category, setCategory] = useState(initialDef?.category ?? "기계");
  const [params, setParams] = useState<DynParam[]>(initialDef?.dynamic_params ?? []);
  const [actions, setActions] = useState<Action[]>((initialDef?.actions ?? []) as Action[]);
  const [grips, setGrips] = useState<Grip[]>((initialDef?.grips ?? []) as Grip[]);
  const [entities] = useState<Entity[]>(initialDef?.base_entities ?? []);
  const [states] = useState<string[]>(initialDef?.states ?? []);

  const [err, setErr] = useState<string | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [evalResult, setEvalResult] = useState<EvalResult | null>(null);

  // -- add param form
  const [apName, setApName] = useState("");
  const [apType, setApType] = useState("Linear");
  const [apDefault, setApDefault] = useState("0");

  // -- add action form
  const [aaType, setAaType] = useState("Move");
  const [aaTrigger, setAaTrigger] = useState(initialDef?.dynamic_params[0]?.name ?? "");
  const [fieldErr, setFieldErr] = useState<string | null>(null);
  const updateAction = (i: number, patch: Partial<Action>) => setActions((prev) => prev.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  const updateGrip = (i: number, patch: Partial<Grip>) => setGrips((prev) => prev.map((g, j) => (j === i ? { ...g, ...patch } : g)));

  const buildDef = useCallback(
    () => ({
      name,
      label: label || name,
      category,
      base_point: "기준점 (0,0)",
      base_entities: entities,
      states,
      dynamic_params: params,
      actions,
      grips,
    }),
    [name, label, category, entities, states, params, actions, grips],
  );

  // Evaluate
  const evaluate = useCallback(async () => {
    setEvaluating(true);
    setErr(null);
    try {
      const defn = buildDef();
      const pv: Record<string, number> = {};
      for (const p of params) {
        pv[p.name] = p.default ?? 0;
      }
      const result = await api<EvalResult>("/dynamic-blocks/evaluate", {
        method: "POST",
        json: { block_def: defn, param_values: pv },
      });
      setEvalResult(result);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "평가 실패");
    } finally {
      setEvaluating(false);
    }
  }, [buildDef, params]);

  // Validate
  const validate = useCallback(async () => {
    setErr(null);
    try {
      await api("/dynamic-blocks/validate", { method: "POST", json: buildDef() });
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "검증 실패");
    }
  }, [buildDef]);

  // Add param
  const addParam = () => {
    if (!apName.trim()) return;
    setParams((prev) => [
      ...prev,
      {
        name: apName.trim(),
        param_type: apType,
        label: apName.trim(),
        default: parseFloat(apDefault) || 0,
        min: 0,
        max: 10000,
      },
    ]);
    setApName("");
    setApDefault("0");
  };

  // Add action
  const addAction = () => {
    if (!aaTrigger) return;
    setActions((prev) => [...prev, defaultAction(aaType, aaTrigger) as Action]);
  };

  // Add grip
  const addGrip = (paramName: string) => {
    setGrips((prev) => [
      ...prev,
      {
        grip_type: "Standard",
        position_x: "0",
        position_y: "0",
        param: paramName,
        tooltip: paramName,
      },
    ]);
  };

  const handleSave = async () => {
    setErr(null);
    try {
      const defn = buildDef();
      const pv: Record<string, number> = {};
      for (const p of params) {
        pv[p.name] = p.default ?? 0;
      }
      const result = await api<EvalResult>("/dynamic-blocks/evaluate", {
        method: "POST",
        json: { block_def: defn, param_values: pv },
      });
      onSave(defn, result);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "저장 실패");
    }
  };

  return (
    <Modal title="동적 블록 에디터" onClose={onClose} wide>
      <div className="space-y-4 text-sm">
        {/* Block info */}
        <div className="flex items-end gap-3">
          <Field label="블록 이름">
            <input value={name} disabled={lockParams} onChange={(e) => setName(e.target.value)} className={`${field} w-32`} placeholder="MY_BLOCK" />
          </Field>
          <Field label="표시 이름">
            <input value={label} disabled={lockParams} onChange={(e) => setLabel(e.target.value)} className={`${field} w-32`} placeholder="내 블록" />
          </Field>
          <Field label="카테고리">
            <input value={category} disabled={lockParams} onChange={(e) => setCategory(e.target.value)} className={`${field} w-24`} placeholder="기계" />
          </Field>
        </div>

        <Err text={err} />
        <Err text={fieldErr} />
        {lockParams && <p className="text-xs text-muted-foreground">매개변수·엔티티는 회사 블록 JSON에서 고칩니다. 여기서는 매개변수가 바뀔 때 엔티티를 움직이는 동작과 그립을 정합니다. 엔티티 번호는 JSON의 entities 순서(0부터)입니다.</p>}

        {/* Parameters */}
        <details open>
          <summary className="cursor-pointer font-medium">파라미터 ({params.length})</summary>
          <div className="mt-2 max-h-40 space-y-1 overflow-auto">
            {params.map((p, i) => (
              <div key={i} className="flex items-center gap-2 rounded border border-line px-2 py-1">
                <span className="font-mono text-xs font-bold">{p.name}</span>
                <span className="rounded bg-muted px-1 text-xs">{PARAM_TYPES[p.param_type] ?? p.param_type}</span>
                <span className="flex-1 text-xs text-muted-foreground">
                  기본: {p.default ?? 0}
                  {p.min != null && p.max != null ? ` (${p.min}~${p.max})` : ""}
                </span>
                <button type="button" className="text-xs text-blue-500" onClick={() => addGrip(p.name)}>
                  +그립
                </button>
                {!lockParams && (
                  <button type="button" className="text-red-500" onClick={() => setParams((prev) => prev.filter((_, j) => j !== i))}>
                    ×
                  </button>
                )}
              </div>
            ))}
          </div>
          {!lockParams && (
            <div className="mt-2 flex items-end gap-2">
              <Field label="이름">
                <input value={apName} onChange={(e) => setApName(e.target.value)} className={`${field} w-24`} placeholder="W" />
              </Field>
              <Field label="유형">
                <select value={apType} onChange={(e) => setApType(e.target.value)} className={`${field} w-24`}>
                  {Object.entries(PARAM_TYPES).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="기본값">
                <input value={apDefault} onChange={(e) => setApDefault(e.target.value)} className={`${field} w-20`} />
              </Field>
              <button type="button" className={btn2} onClick={addParam}>
                추가
              </button>
            </div>
          )}
        </details>

        {/* Actions */}
        <details open={lockParams}>
          <summary className="cursor-pointer font-medium">액션 ({actions.length})</summary>
          <div className="mt-2 max-h-40 space-y-1 overflow-auto">
            {actions.map((a, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 rounded border border-line px-2 py-1 text-xs">
                <span className="rounded bg-muted px-1">
                  {i}. {ACTION_TYPES[a.action_type] ?? a.action_type}
                </span>
                <select aria-label={`${i}번 동작 트리거`} value={a.trigger_param} onChange={(e) => updateAction(i, { trigger_param: e.target.value })} className={`${field} w-20 py-0.5`}>
                  {params.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <input
                  aria-label={`${i}번 동작 대상 엔티티`}
                  defaultValue={(a.entities ?? []).join(", ")}
                  placeholder="대상 번호, 비우면 전체"
                  onBlur={(e) => {
                    const v = parseEntities(e.target.value);
                    setFieldErr(v ? null : `${i}번 동작: 대상은 0 이상의 엔티티 번호를 쉼표로 씁니다`);
                    if (v) updateAction(i, { entities: v });
                  }}
                  className={`${field} w-36 py-0.5`}
                />
                {(a.action_type === "Move" || a.action_type === "Stretch") && (
                  <>
                    <input aria-label={`${i}번 동작 X 이동식`} value={String(a.distance_x ?? "0")} onChange={(e) => updateAction(i, { distance_x: e.target.value })} className={`${field} w-24 py-0.5 font-mono`} placeholder="ΔX 식" />
                    <input aria-label={`${i}번 동작 Y 이동식`} value={String(a.distance_y ?? "0")} onChange={(e) => updateAction(i, { distance_y: e.target.value })} className={`${field} w-24 py-0.5 font-mono`} placeholder="ΔY 식" />
                  </>
                )}
                {(a.action_type === "Scale" || a.action_type === "Rotate") && (
                  <>
                    <input
                      aria-label={`${i}번 동작 기준점`}
                      defaultValue={pointsText([a.base_point ?? [0, 0]])}
                      onBlur={(e) => {
                        const v = parsePoints(e.target.value);
                        setFieldErr(v && v.length === 1 ? null : `${i}번 동작: 기준점은 x,y 숫자 두 개입니다`);
                        if (v && v.length === 1) updateAction(i, { base_point: v[0] });
                      }}
                      className={`${field} w-20 py-0.5 font-mono`}
                      placeholder="기준 x,y"
                    />
                    <input
                      aria-label={`${i}번 동작 ${a.action_type === "Scale" ? "배율" : "각도"}식`}
                      value={String((a.action_type === "Scale" ? a.scale_expr : a.angle_expr) ?? "")}
                      onChange={(e) => updateAction(i, a.action_type === "Scale" ? { scale_expr: e.target.value } : { angle_expr: e.target.value })}
                      className={`${field} w-24 py-0.5 font-mono`}
                      placeholder={a.action_type === "Scale" ? "배율 식" : "각도(°) 식"}
                    />
                  </>
                )}
                {(a.action_type === "Flip" || a.action_type === "Stretch") && (
                  <input
                    aria-label={`${i}번 동작 ${a.action_type === "Flip" ? "대칭선" : "신축 틀"}`}
                    defaultValue={pointsText(a.action_type === "Flip" ? a.mirror_line : a.stretch_frame)}
                    onBlur={(e) => {
                      const v = parsePoints(e.target.value);
                      const ok = !!v && (a.action_type === "Flip" ? v.length === 2 : v.length >= 3);
                      setFieldErr(ok ? null : `${i}번 동작: ${a.action_type === "Flip" ? "대칭선은 점 두 개(x,y; x,y)" : "신축 틀은 점 3개 이상"}입니다`);
                      if (ok && v) updateAction(i, a.action_type === "Flip" ? { mirror_line: v } : { stretch_frame: v });
                    }}
                    className={`${field} w-44 py-0.5 font-mono`}
                    placeholder={a.action_type === "Flip" ? "x,y; x,y" : "x,y; x,y; x,y"}
                  />
                )}
                <button type="button" className="ml-auto text-red-500" onClick={() => setActions((prev) => prev.filter((_, j) => j !== i))}>
                  ×
                </button>
              </div>
            ))}
          </div>
          <div className="mt-2 flex items-end gap-2">
            <Field label="유형">
              <select value={aaType} onChange={(e) => setAaType(e.target.value)} className={`${field} w-24`}>
                {Object.entries(ACTION_TYPES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="트리거 파라미터">
              <select value={aaTrigger} onChange={(e) => setAaTrigger(e.target.value)} className={`${field} w-24`}>
                <option value="">고르세요</option>
                {params.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <button type="button" className={btn2} disabled={!aaTrigger} onClick={addAction}>
              추가
            </button>
          </div>
        </details>

        {/* Grips */}
        <details>
          <summary className="cursor-pointer font-medium">그립 ({grips.length})</summary>
          <div className="mt-2 max-h-32 space-y-1 overflow-auto">
            {grips.map((g, i) => (
              <div key={i} className="flex items-center gap-2 rounded border border-line px-2 py-1">
                <span className="rounded bg-muted px-1 text-xs">{g.grip_type}</span>
                <input aria-label={`${i}번 그립 X 식`} value={g.position_x} onChange={(e) => updateGrip(i, { position_x: e.target.value })} className={`${field} w-20 py-0.5 font-mono text-xs`} />
                <input aria-label={`${i}번 그립 Y 식`} value={g.position_y} onChange={(e) => updateGrip(i, { position_y: e.target.value })} className={`${field} w-20 py-0.5 font-mono text-xs`} />
                <span className="flex-1 text-xs text-muted-foreground">→ {g.param || "(없음)"}</span>
                <button type="button" className="text-red-500" onClick={() => setGrips((prev) => prev.filter((_, j) => j !== i))}>
                  ×
                </button>
              </div>
            ))}
          </div>
        </details>

        {/* Preview */}
        {evalResult && (
          <details open>
            <summary className="cursor-pointer font-medium">미리보기</summary>
            <div className="mt-2 rounded border border-line p-2 text-xs">
              <div className="text-muted-foreground">엔티티: {evalResult.entities.length} | 그립: {evalResult.grips.length}</div>
              {evalResult.grips.map((g, i) => (
                <div key={i} className="text-muted-foreground">
                  그립 {i}: ({g.x.toFixed(1)}, {g.y.toFixed(1)}) {g.tooltip}
                </div>
              ))}
            </div>
          </details>
        )}

        {/* Actions bar */}
        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <button type="button" className={btn2} onClick={validate}>
            검증
          </button>
          <button type="button" className={btn2} onClick={evaluate} disabled={evaluating}>
            {evaluating ? "평가 중..." : "미리보기"}
          </button>
          <button type="button" className={btn2} onClick={onClose}>
            닫기
          </button>
          <button type="button" className={btnPrimary} onClick={handleSave} disabled={!name || !!fieldErr}>
            {lockParams ? "블록에 넣기" : "저장"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
