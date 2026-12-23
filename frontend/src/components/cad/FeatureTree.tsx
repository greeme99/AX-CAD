"use client";

import { featureName, holeText, isMach, isSheet, isSurf, MACH_LABEL, OP_SYMBOL, standardText, SURF_LABEL, type SurfKind, type BooleanParams, type ExtrudeParams, type Feature, type PrimitiveParams } from "@/lib/cad/features";

/** Pad / Pocket length in short: +Z10, ±5, +10/−4, 면까지, 관통; a taper adds ∠3° */
function padText(p: ExtrudeParams) {
  const minus = p.direction === "-Z" ? "−" : "+";
  const len = {
    LENGTH: `${p.direction}${p.distance}`,
    SYMMETRIC: `±${(p.distance ?? 0) / 2}`,
    TWO_SIDED: `${minus}${p.distance}/${minus === "+" ? "−" : "+"}${p.distance2}`,
    UP_TO_FACE: "면까지",
    THROUGH_ALL: "관통",
  }[p.mode ?? "LENGTH"];
  return p.taper_deg ? `${len} ∠${p.taper_deg}°` : len;
}

const primText = (p: PrimitiveParams) =>
  p.kind === "SPUR_GEAR" ? `m${p.module} z${p.teeth} B${p.height}` : p.kind === "BOX" ? `${p.length}×${p.width}×${p.height}` : p.kind === "SPHERE" ? `R${p.radius}` : p.kind === "TORUS" ? `R${p.radius}/r${p.radius2}` : `R${p.radius}${p.kind === "CONE" ? `/${p.radius2}` : ""} H${p.height}`;

function summary(f: Feature, byId: Map<number, Feature>) {
  if (f.feature_type === "SKETCH") return `요소 ${f.params.entities.length} · 구속 ${f.params.constraints.length}`;
  if (f.feature_type === "EXTRUDE") return padText(f.params);
  if (f.feature_type === "PRIMITIVE") return primText(f.params);
  if (f.feature_type === "REVOLVE") return `${f.params.angle_deg}°`;
  if (f.feature_type === "IMPORT") return f.params.filename;
  if (f.feature_type === "STANDARD") return standardText(f.params);
  if (isSurf(f)) return SURF_LABEL[f.feature_type as SurfKind].replace(/ \(.*/, "");
  const n = (id: number) => (byId.has(id) ? featureName(byId.get(id)!) : `#${id}`);
  if (isSheet(f)) {
    if (f.feature_type === "SHEET_BASE") return `판금 T${f.params.thickness}`;
    if (f.feature_type === "SHEET_FLANGE") return `플랜지 L${f.params.length} ${f.params.angle}° · ${n(f.params.target_feature_id)}`;
    if (f.feature_type === "SHEET_CUT") return `판금 컷 · ${n(f.params.target_feature_id)}`;
    if (f.feature_type === "SHEET_FORM") return `성형 ${f.params.form_type} · ${n(f.params.target_feature_id)}`;
    if (f.feature_type === "SHEET_UNFOLD") return `전개 · ${n(f.params.target_feature_id)}`;
    if (f.feature_type === "SHEET_REFOLD") return `다시 접기 · ${n(f.params.target_feature_id)}`;
    const tid = (f.params as { target_feature_id?: number }).target_feature_id;
    return tid ? `판금 변환 · ${n(tid)}` : "판금 변환";
  }
  if (isMach(f)) return `${MACH_LABEL[f.feature_type]}${f.metrics?.holes ? ` ${holeText(f.metrics.holes)}` : ""} · ${n(f.params.target_feature_id)}`;
  if (f.feature_type === "POCKET") return `${n(f.params.target_feature_id)} · ${padText(f.params)}`;
  if (f.feature_type === "SWEEP") return `${n(f.params.profile_sketch_id)} → ${n(f.params.path_sketch_id)}`;
  if (f.feature_type === "LOFT") return `단면 ${f.params.sketch_ids.length}${f.params.ruled ? " · 직선" : ""}`;
  const b = f.params as BooleanParams;
  return `${n(b.target_feature_id)} ${OP_SYMBOL[b.op]} ${n(b.tool_feature_id)}`;
}

/** The feature tree; `bar` is the P2-5 rollback bar (features after it are not applied yet). */
export default function FeatureTree({ features, selectedId, onSelect, bar = null, onBar }: { features: Feature[]; selectedId: number | null; onSelect: (id: number) => void; bar?: number | null; onBar?: (seq: number | null) => void }) {
  if (!features.length) return <p className="text-sm text-muted-foreground">Feature가 없습니다.</p>;
  const byId = new Map(features.map((f) => [f.feature_id, f]));
  return (
    <ul aria-label="Feature 목록" className="space-y-1">
      {features.map((f) => {
        const err = f.status === "ERROR";
        const after = bar != null && f.seq > bar;
        const tag = err ? ["⚠", "오류"] : f.suppressed ? ["⏸", "억제"] : after ? ["⋯", "롤백"] : f.visible ? ["✓", "정상"] : ["↳", "사용됨"];
        return (
          <li key={f.feature_id}>
          <div className={after ? "opacity-40" : undefined}>
            <button
              type="button"
              aria-pressed={f.feature_id === selectedId}
              onClick={() => onSelect(f.feature_id)}
              className={`flex min-h-8 w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring ${f.feature_id === selectedId ? "bg-[var(--color-primary-light)] text-[var(--color-primary-hover)]" : "text-body hover:bg-hover"} ${f.visible ? "" : "opacity-60"}`}
            >
              <span className={`font-medium ${f.suppressed ? "line-through" : ""}`}>{featureName(f)}</span>
              <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">{summary(f, byId)}</span>
              <span className={`ml-auto shrink-0 rounded-full px-2 py-0.5 text-xs ${err ? "bg-red-500/15 text-[var(--color-danger-text)]" : tag[1] === "정상" ? "bg-snap/15 text-[var(--color-success-text)]" : "bg-muted text-muted-foreground"}`}>
                <span aria-hidden>{tag[0]}</span> {tag[1]}
              </span>
            </button>
          </div>
          {f.seq === bar && (
            <div role="separator" aria-label="롤백 위치" className="flex items-center gap-2 px-2 py-1 text-xs text-[var(--color-primary-hover)]">
              <span className="h-0.5 flex-1 bg-[var(--color-primary)]" />
              롤백 위치 · 새 Feature는 여기에 들어갑니다
              {onBar && (
                <button type="button" onClick={() => onBar(null)} className="rounded border border-line px-1.5 hover:bg-hover">
                  끝으로
                </button>
              )}
            </div>
          )}
          </li>
        );
      })}
    </ul>
  );
}
