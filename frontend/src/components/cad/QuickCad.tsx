"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { btnPrimary, card, Err } from "@/components/ui";
import { api, errText, type Doc, type Project } from "@/lib/api";
import { SHEETS, startBlank, type Sheet } from "@/lib/blank";
import QuoteChoice from "./QuoteChoice";

const MAX_BYTES = 50 * 1024 * 1024;

// a unique drawing number for a throw-away drawing: Q-yyyymmdd-hhmmss-xx
function quickNo(): string {
  const t = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  return `Q-${t.slice(0, 8)}-${t.slice(8)}-${Math.random().toString(36).slice(2, 4)}`;
}

// 캐드 메뉴: draft or view a drawing right away, with no project to set up first.
// The drawings live in one shared "빠른 도면" project (POST /quick-cad), still reachable from 프로젝트.
// sheet sizes in mm (landscape), for the little preview only
const SHEET_MM: Record<Sheet, [number, number]> = { A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841] };

// `extra` adds a third card to the row (홈: 이어서 하기)
export default function QuickCad({ hideTitle = false, extra }: { hideTitle?: boolean; extra?: React.ReactNode }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [home, setHome] = useState<number | null>(null);
  // asked for every new drawing (no default): quote drawing or general drawing
  const [drawQuote, setDrawQuote] = useState<boolean | null>(null);
  const [viewQuote, setViewQuote] = useState<boolean | null>(null);
  const [sheet, setSheet] = useState<Sheet>("A3");
  const [portrait, setPortrait] = useState(false);
  const [over, setOver] = useState(false);

  async function newDoc(title: string, needsQuote: boolean): Promise<Doc> {
    const p = await api<Project>("/quick-cad", { method: "POST" });
    setHome(p.project_id);
    return api<Doc>(`/projects/${p.project_id}/documents`, { method: "POST", json: { doc_no: quickNo(), title, doc_type: "DRAWING", needs_quote: needsQuote } });
  }
  async function run(job: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await job();
    } catch (err) {
      setError(errText(err));
      setBusy(false);
    }
  }
  function draw(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (drawQuote === null) return setError("도면 종류(견적 도면 / 일반 도면)를 고르세요.");
    void run(async () => {
      const d = await newDoc("빠른 도면", drawQuote);
      const rev = await startBlank(d.document_id, sheet, portrait);
      router.push(`/viewer/${rev}?doc=${d.document_id}`);
    });
  }
  function view(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    open(file);
  }
  function drop(e: React.DragEvent) {
    e.preventDefault();
    setOver(false);
    open(e.dataTransfer.files?.[0]);
  }
  function open(file: File | undefined) {
    if (!file) return;
    if (viewQuote === null) return setError("도면 종류(견적 도면 / 일반 도면)를 고르세요.");
    if (!/\.(dxf|dwg)$/i.test(file.name)) {
      return setError("지원하지 않는 파일 형식입니다. .dxf 또는 .dwg 파일(최대 50MB)을 선택하거나 아래 '새 도면 그리기'로 시작하세요.");
    }
    if (file.size > MAX_BYTES) return setError("파일 크기는 50MB 이하여야 합니다.");
    void run(async () => {
      const d = await newDoc(file.name.replace(/\.[^.]+$/, "").slice(0, 200) || "빠른 도면", viewQuote);
      const body = new FormData();
      body.set("file", file);
      const saved = await api<{ revision_id: string }>(`/documents/${d.document_id}/dxf`, { method: "POST", body });
      router.push(`/viewer/${saved.revision_id}?doc=${d.document_id}`);
    });
  }

  const [w, h] = portrait ? [...SHEET_MM[sheet]].reverse() : SHEET_MM[sheet];
  const openReady = !busy && viewQuote !== null;
  const segOn = "bg-card text-foreground shadow-[0_1px_2px_rgba(14,21,37,0.14)]";
  const segOff = "text-body hover:text-foreground";

  return (
    <section aria-labelledby="quick-cad" className="space-y-3">
      {!hideTitle && (
        <h2 id="quick-cad" className="text-lg font-semibold text-foreground">
          캐드 메뉴
        </h2>
      )}
      <p className="text-sm text-body">프로젝트를 만들지 않고 바로 도면을 그리거나 열어 봅니다. 도면은 &ldquo;빠른 도면&rdquo; 프로젝트에 보관됩니다.</p>
      <div className={`grid items-stretch gap-5 md:grid-cols-2 ${extra ? "xl:grid-cols-3" : ""}`}>
        <form onSubmit={draw} className={`${card} card-hover-interactive flex flex-col gap-4`}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-foreground">새 도면 작성</h3>
              <p className="text-xs text-muted-foreground">표준 레이어·mm 단위의 빈 도면을 만들고 작도 화면을 엽니다.</p>
            </div>
            <span className="shrink-0 whitespace-nowrap font-mono text-[11px] text-muted-foreground tabular-nums">{w} × {h}</span>
          </div>
          {/* the chosen sheet, drawn to scale on a blueprint grid */}
          <div aria-hidden="true" className="flex h-28 items-center justify-center rounded-[var(--radius-btn)] bg-[var(--color-bg-subtle)] [background-image:radial-gradient(var(--color-border-strong)_1px,transparent_1px)] [background-size:12px_12px]">
            <div
              className="relative border-[1.5px] border-[var(--color-primary)] bg-card/80 transition-all duration-200"
              style={{ width: `${(w / 1189) * 150}px`, height: `${(h / 1189) * 150}px` }}
            >
              <span className="absolute right-0 bottom-0 h-[28%] w-[45%] border-t border-l border-[var(--color-primary)]" />
              <span className="absolute top-1 left-1.5 font-mono text-[10px] font-semibold text-[var(--color-primary-hover)]">{sheet}</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div role="radiogroup" aria-label="용지" className="flex gap-0.5 rounded-[var(--radius-btn)] bg-[var(--color-bg-subtle)] p-[3px]">
              {SHEETS.map((x) => (
                <button key={x} type="button" role="radio" aria-checked={sheet === x} onClick={() => setSheet(x)} className={`${"rounded-[8px] px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer"} ${sheet === x ? segOn : segOff}`}>
                  {x}
                </button>
              ))}
            </div>
            <div role="radiogroup" aria-label="방향" className="flex gap-0.5 rounded-[var(--radius-btn)] bg-[var(--color-bg-subtle)] p-[3px]">
              {(["가로", "세로"] as const).map((x) => (
                <button key={x} type="button" role="radio" aria-checked={portrait === (x === "세로")} onClick={() => setPortrait(x === "세로")} className={`${"rounded-[8px] px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer"} ${portrait === (x === "세로") ? segOn : segOff}`}>
                  {x}
                </button>
              ))}
            </div>
          </div>
          <QuoteChoice name="draw-quote" value={drawQuote} onChange={setDrawQuote} />
          <button type="submit" disabled={busy || drawQuote === null} className={`${btnPrimary} mt-auto py-2`}>
            {busy ? "여는 중…" : "작도 시작"}
          </button>
        </form>
        <div className={`${card} card-hover-interactive flex flex-col gap-4`}>
          <div>
            <h3 className="text-base font-semibold text-foreground">도면 열기 (뷰어)</h3>
            <p className="text-xs text-muted-foreground">DXF·DWG 파일(50MB 이하)을 골라 바로 보고, 필요하면 이어서 편집합니다.</p>
          </div>
          <QuoteChoice name="view-quote" value={viewQuote} onChange={setViewQuote} />
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={drop}
            className={`flex min-h-36 flex-1 flex-col items-center justify-center gap-2 rounded-[var(--radius-btn)] border-[1.5px] border-dashed px-4 py-6 text-center transition-colors ${
              over ? "border-[var(--color-primary)] bg-[var(--color-primary-light)]" : "border-[var(--color-border-strong)]"
            } ${openReady ? "cursor-pointer hover:border-[var(--color-primary)]" : "pointer-events-none opacity-60"}`}
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-[var(--color-primary)]">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            <span className="text-sm font-medium text-foreground">파일 선택</span>
            <span className="text-xs text-muted-foreground">{viewQuote === null ? "먼저 도면 종류를 고르세요" : "또는 여기로 끌어다 놓기 · .dxf .dwg"}</span>
            <input type="file" accept=".dxf,.dwg" onChange={view} disabled={!openReady} className="sr-only" />
          </label>
        </div>
        {extra}
      </div>
      <Err text={error} />
      {home !== null && (
        <Link href={`/projects/${home}`} className="text-sm underline">
          빠른 도면 목록 보기
        </Link>
      )}
    </section>
  );
}
