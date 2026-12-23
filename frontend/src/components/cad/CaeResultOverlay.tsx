"use client";

import { useEffect, useState } from "react";
import type * as THREE from "three";
import { btn2 } from "@/components/ui";
import { buildCaeResultOverlay, rampCss, type CaeDisplayMode, type CaeResultData } from "@/lib/cad/cae";

const MODES: [CaeDisplayMode, string, string][] = [
  ["von_mises", "응력", "MPa"],
  ["displacement", "변위", "mm"],
  ["safety_factor", "안전율", ""],
];
const SCALES = [0, 10, 50]; // deformation shown x times; 0 = the shape as it is

/** 12/22 점검 S1 2단계: the solved study as coloured points over the model (body hidden), with the
 * value shown, the deformation scale and a legend. onGroup hands the drawing to the 3D view. */
export default function CaeResultOverlay({ result, onGroup, onClose }: { result: CaeResultData; onGroup: (g: THREE.Object3D | null) => void; onClose: () => void }) {
  const [mode, setMode] = useState<CaeDisplayMode>("von_mises");
  const [scale, setScale] = useState(10);
  const [range, setRange] = useState<[number, number]>([0, 0]);

  useEffect(() => {
    const h = buildCaeResultOverlay(result, mode, scale);
    setRange([h.minVal, h.maxVal]);
    onGroup(h.group);
    return () => {
      onGroup(null);
      h.dispose();
    };
  }, [result, mode, scale, onGroup]);

  const unit = MODES.find(([m]) => m === mode)?.[2] ?? "";
  const fmt = (v: number) => (mode === "safety_factor" && v >= 999 ? "999+" : v.toLocaleString("ko-KR", { maximumFractionDigits: mode === "displacement" ? 4 : 2 }));

  return (
    <section role="dialog" aria-label="해석 결과 표시" className="absolute top-3 right-3 w-72 space-y-2 rounded-md border border-line bg-card p-3 text-sm shadow">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-foreground">해석 결과 #{result.study_id}</h3>
        <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={onClose}>
          닫기
        </button>
      </div>
      <div className="flex gap-1" role="group" aria-label="표시 값">
        {MODES.map(([m, label]) => (
          <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} className={`${btn2} flex-1 ${mode === m ? "bg-[var(--color-primary-light)]" : ""}`}>
            {label}
          </button>
        ))}
      </div>
      <div>
        <div aria-hidden className="h-3 rounded" style={{ background: rampCss(mode === "safety_factor") }} />
        <div className="mt-1 flex justify-between font-mono text-xs">
          <span>
            {fmt(range[0])} {unit}
          </span>
          <span>
            {fmt(range[1])} {unit}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">빨간 점 = 최댓값 위치, 파란 점 = 최솟값 위치{mode === "safety_factor" ? " (색은 안전율이 낮을수록 빨강)" : ""}</p>
      </div>
      <label className="flex items-center gap-2 text-xs">
        변형 배율
        <select value={scale} onChange={(e) => setScale(Number(e.target.value))} className="rounded border border-line bg-background px-1 py-0.5">
          {SCALES.map((s) => (
            <option key={s} value={s}>
              {s === 0 ? "원래 형상" : `${s}배`}
            </option>
          ))}
        </select>
      </label>
    </section>
  );
}
