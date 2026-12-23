"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useEffect, useState } from "react";
import AppShell from "@/components/shell/AppShell";
import { btn2, btnPrimary, card, Err, field, Field, fmt, link, Loading, Modal, QuoteErr, StatusBadge, td, th } from "@/components/ui";
import { api, ApiError, can, download, errText, type Doc, type User } from "@/lib/api";
import { categoryLabel, lineStatus, recalcBody, scoreText, sourceLink, TOTAL_KEYS, totalLabel, unitPriceText, won, type Log, type Quote, type QuoteLine, type Scenario, type SimilarQuote, type Totals } from "@/lib/quote";
import { useApi } from "@/lib/useApi";

const BADGE = { AUTO: "border border-line text-muted-foreground", MANUAL: "bg-[var(--color-primary-light)] text-[var(--color-primary-hover)]", ERR: "bg-red-100 text-red-700" } as const;
const SEVERITY = { ERROR: ["⛔", "text-red-700"], WARN: ["⚠", "text-amber-700"], INFO: ["ℹ", "text-muted-foreground"] } as const;
const SOURCE = { USER: "직접 입력", TITLE_BLOCK: "표제란" } as Record<string, string>;
const FIELDS = { amount: "금액", unit_price: "단가", qty: "수량" } as const;

function Logs({ logs, onLine }: { logs: Log[]; onLine?: (no: number) => void }) {
  if (!logs.length) return <p className="text-sm text-[var(--color-success-text)]">✓ 문제 없음</p>;
  return (
    <ul className="space-y-1 text-sm">
      {logs.map((l, i) => {
        const [icon, cls] = SEVERITY[l.severity];
        return (
          <li key={i} className={cls}>
            <span aria-hidden>{icon}</span> {l.line_no && onLine ? (
              <button type="button" onClick={() => onLine(l.line_no!)} className="underline">
                라인 {l.line_no}
              </button>
            ) : null}{" "}
            {l.message}
          </li>
        );
      })}
    </ul>
  );
}

// SCR-10: how the line was computed, where it came from, and the FN-19 manual adjustment
function TraceDrawer({ q, line, canEdit, onClose, onChanged }: { q: Quote; line: QuoteLine; canEdit: boolean; onClose: () => void; onChanged: (q: Quote) => void }) {
  const [f, setF] = useState<keyof typeof FIELDS>("amount");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const status = lineStatus(line);

  async function run(fn: () => Promise<Quote>) {
    setBusy(true);
    setError(null);
    try {
      onChanged(await fn());
      setValue("");
      setReason("");
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }
  const apply = (e: React.FormEvent) => {
    e.preventDefault();
    void run(() => api<Quote>(`/quote-lines/${line.quote_line_id}`, { method: "PATCH", json: { field: f, value, reason } }));
  };

  return (
    <aside role="dialog" aria-label={`라인 ${line.line_no} 추적`} className="fixed inset-y-0 right-0 z-40 w-full max-w-[480px] space-y-4 overflow-y-auto border-l border-line bg-card p-5 shadow-[var(--shadow-card)]">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-lg font-semibold text-foreground">
          라인 {line.line_no} · {line.item_name}
        </h2>
        <button type="button" onClick={onClose} className={btn2} aria-label="닫기">
          ✕
        </button>
      </div>
      {line.traces.map((t, i) => {
        const href = sourceLink(t, q.document_id);
        return (
          <section key={i} className="space-y-2 rounded-md border border-line p-3 text-sm">
            <p>
              원천: {t.source_kind === "FEATURE" ? "3D 형상" : t.source_kind === "ENTITY" ? "도면 엔티티" : t.source_kind === "EXTERNAL" ? "외부 모델 요소" : "도면 전체"} {t.source_count}개
              {t.source_count > t.sources.length && ` (앞 ${t.sources.length}개 표시)`}{" "}
              {href && (
                <Link href={href} target="_blank" className={link}>
                  도면에서 보기 ↗
                </Link>
              )}
            </p>
            <p>
              규칙: <span className="font-mono">{t.rule_code}</span> (기준정보 #{q.master_version_id})
            </p>
            <p className="rounded bg-muted p-2 font-mono text-xs">{t.formula_text}</p>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5 font-mono text-xs">
              {Object.entries(t.inputs).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="truncate text-muted-foreground">{k}</dt>
                  <dd className="text-right">{String(v)}</dd>
                </div>
              ))}
            </dl>
            <p>
              단가: {t.price_item_code ?? "공식 결과"} {t.unit_price == null ? <span className="text-red-700">없음</span> : <span className="font-mono">{won(t.unit_price, 2)}</span>}
            </p>
          </section>
        );
      })}
      <p className="text-sm">
        금액: <span className="font-mono">{won(line.calculated_qty, 6)}</span> {line.unit} × <span className="font-mono">{won(line.calculated_unit_price, 2)}</span> = <span className={`font-mono ${status === "MANUAL" ? "line-through text-muted-foreground" : ""}`}>{won(line.calculated_amount)}</span>
        {status === "MANUAL" && <span className="ml-2 font-mono font-semibold">{won(line.override_amount)} (수동)</span>}
      </p>
      {line.override_reason && <p className="text-sm text-muted-foreground">조정 사유: {line.override_reason}</p>}
      {canEdit && q.status === "DRAFT" && (
        <form onSubmit={apply} className="space-y-3 border-t border-line pt-3" aria-label="수동 조정">
          <h3 className="font-semibold text-foreground">수동 조정</h3>
          <div className="flex gap-2">
            <Field label="항목">
              <select value={f} onChange={(e) => setF(e.target.value as keyof typeof FIELDS)} className={field}>
                {Object.entries(FIELDS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="값">
              <input type="number" min="0" step="any" required value={value} onChange={(e) => setValue(e.target.value)} className={`${field} font-mono`} />
            </Field>
          </div>
          <Field label="사유 (5자 이상)">
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className={field} />
          </Field>
          <Err text={error} />
          <div className="flex gap-2">
            <button type="submit" disabled={busy || reason.trim().length < 5 || value === ""} className={btnPrimary}>
              적용
            </button>
            {status === "MANUAL" && (
              <button type="button" disabled={busy} onClick={() => void run(() => api<Quote>(`/quote-lines/${line.quote_line_id}/override`, { method: "DELETE" }))} className={btn2}>
                조정 취소
              </button>
            )}
          </div>
        </form>
      )}
    </aside>
  );
}

// FN-21 (Track 7): no approval step — a draft prints its current values (marked 초안); 확정 locks them
function ReportButtons({ q, onError }: { q: Quote; onError: (m: string | null) => void }) {
  const [basis, setBasis] = useState(false);
  const [busy, setBusy] = useState(false);
  async function get(format: "pdf" | "xlsx") {
    setBusy(true);
    onError(null);
    try {
      await download(`/quotes/${q.quote_id}/report?format=${format}&basis=${basis}`, `${q.quote_no}.${format}`);
    } catch (e) {
      onError(errText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="ml-auto flex flex-wrap items-center gap-2" aria-label="견적서 출력">
      <label className="flex items-center gap-1 text-xs text-muted-foreground" title="원가·조정 사유가 들어갑니다. 외부 발송 금지">
        <input type="checkbox" checked={basis} onChange={(e) => setBasis(e.target.checked)} /> 산출근거 첨부(내부용)
      </label>
      <button type="button" disabled={busy} onClick={() => void get("pdf")} className={btnPrimary}>
        견적서 PDF
      </button>
      <button type="button" disabled={busy} onClick={() => void get("xlsx")} className={btn2}>
        견적서 Excel
      </button>
    </div>
  );
}

type ScenarioRow = { name: string; errors: string[]; factors: Record<string, string>; totals: Totals; delta: string; delta_pct: string | null };
type ScenarioResult = { base: { totals: Totals }; scenarios: ScenarioRow[]; sensitivity: (ScenarioRow & { factor: string; change: string })[] };
const FACTORS = { material: "재료비", labor: "노무비", overhead: "경비·간접비", outsource: "외주비", qty: "수량" } as const;
const newScenario = (i: number): Scenario => ({ name: `시나리오 ${i}`, material: "1", labor: "1", overhead: "1", outsource: "1", qty: "1" });

// Track 6-4: what-if scenarios against this quote and each factor's ±10 % sensitivity (engine values)
function ScenarioPanel({ q }: { q: Quote }) {
  const [rows, setRows] = useState<Scenario[]>([newScenario(1)]);
  const [res, setRes] = useState<ScenarioResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const url = `/quotes/${q.quote_id}/scenarios`;
  async function run() {
    setBusy(true);
    setError(null);
    try {
      setRes(await api<ScenarioResult>(url, { method: "POST", json: { scenarios: rows } }));
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }
  const set = (i: number, k: keyof Scenario, v: string) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const pct = (v: string | null) => (v == null ? "-" : `${Number(v) > 0 ? "+" : ""}${Number(v).toFixed(2)}%`);
  const ranked = res ? res.sensitivity.filter((r) => Number(r.change) > 0).sort((a, b) => Math.abs(Number(b.delta)) - Math.abs(Number(a.delta))) : [];
  const top = Math.max(1, ...ranked.map((r) => Math.abs(Number(r.delta))));
  return (
    <section aria-label="시나리오 비교" className={card}>
      <h2 className="mb-2 font-semibold text-foreground">시나리오 비교·민감도</h2>
      <p className="mb-2 text-xs text-muted-foreground">단가·수량 배율(1 = 그대로)로 다시 계산한 자동 산출값입니다. 수동 조정은 반영되지 않고 저장되지 않습니다.</p>
      {rows.map((r, i) => (
        <fieldset key={i} className="mb-2 space-y-1 border-t border-line pt-2 text-xs">
          <legend className="sr-only">{r.name}</legend>
          <input aria-label="시나리오 이름" value={r.name} maxLength={40} onChange={(e) => set(i, "name", e.target.value)} className={`${field} w-full`} />
          <div className="grid grid-cols-3 gap-1">
            {(Object.keys(FACTORS) as (keyof typeof FACTORS)[]).map((k) => (
              <label key={k} className="flex flex-col">
                <span className="text-muted-foreground">{FACTORS[k]}</span>
                <input type="number" min="0.01" max="10" step="0.01" value={r[k]} onChange={(e) => set(i, k, e.target.value)} className={`${field} font-mono`} />
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <div className="flex flex-wrap gap-2">
        {rows.length < 10 && (
          <button type="button" onClick={() => setRows([...rows, newScenario(rows.length + 1)])} className={btn2}>
            + 시나리오
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => void run()} className={btnPrimary}>
          {busy ? "계산 중..." : "비교"}
        </button>
        <button type="button" onClick={() => void download(`${url}?format=xlsx`, `${q.quote_no}-scenarios.xlsx`, { method: "POST", json: { scenarios: rows } }).catch((e) => setError(errText(e)))} className={btn2}>
          엑셀
        </button>
      </div>
      <Err text={error} />
      {res && (
        <div className="mt-3 space-y-3 text-sm">
          <dl className="space-y-1">
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">기준</dt>
              <dd className="font-mono">{won(res.base.totals.total_amount)}</dd>
            </div>
            {res.scenarios.map((s, i) => (
              <div key={i} className="flex justify-between gap-2">
                <dt className="truncate">{s.name}</dt>
                <dd className="text-right font-mono">
                  {s.errors.length ? (
                    <span className="text-red-700" title={s.errors.join(", ")}>
                      ⛔ 금액 범위 초과
                    </span>
                  ) : (
                    <>
                      {won(s.totals.total_amount)} <span className={Number(s.delta) > 0 ? "text-red-700" : "text-[var(--color-success-text)]"}>{pct(s.delta_pct)}</span>
                    </>
                  )}
                </dd>
              </div>
            ))}
          </dl>
          <div>
            <h3 className="mb-1 font-semibold text-foreground">민감도 (+10%일 때 합계 변화)</h3>
            <ul className="space-y-1">
              {ranked.map((r) => (
                <li key={r.factor} className="grid grid-cols-[64px_1fr_64px] items-center gap-2 text-xs">
                  <span>{FACTORS[r.factor as keyof typeof FACTORS]}</span>
                  <span className="h-2 rounded bg-[var(--color-primary)]" style={{ width: `${(Math.abs(Number(r.delta)) / top) * 100}%` }} aria-hidden />
                  <span className="text-right font-mono">{pct(r.delta_pct)}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}

const KIND = { REVISION: "2D 도면", DOCUMENT_3D: "3D 모델", CONSTRUCTION: "공사(수량산출)" } as const;

// S8: GET /quotes/{id}/similar (same project, same kind of source) as links to compare against
function SimilarPanel({ q }: { q: Quote }) {
  const { data, error } = useApi<{ results: SimilarQuote[] }>(`/quotes/${q.quote_id}/similar?limit=5`);
  return (
    <section aria-label="유사 견적" className={card}>
      <h2 className="mb-2 font-semibold text-foreground">유사 견적</h2>
      <p className="mb-2 text-xs text-muted-foreground">같은 프로젝트에서 형상·원가 구성이 비슷한 견적입니다. 금액을 비교할 때 참고하세요.</p>
      {error ? (
        <Err text={errText(error)} />
      ) : !data ? (
        <Loading />
      ) : !data.results.length ? (
        <p className="text-sm text-muted-foreground">비슷한 견적이 없습니다.</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {data.results.map((r) => (
            <li key={r.quote_id} className="flex flex-wrap items-baseline gap-x-2">
              <Link href={`/quotes/${r.quote_id}`} className={`${link} font-mono`}>
                {r.quote_no}
              </Link>
              <span className="text-muted-foreground">
                유사도 {scoreText(r.score)} · {KIND[r.source_kind] ?? r.source_kind}
                {r.material_match ? " · 같은 재질" : ""}
              </span>
              <span className="ml-auto font-mono">₩{won(String(r.total_amount))}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function QuotePage({ params }: { params: Promise<{ quoteId: string }> }) {
  const { quoteId } = use(params);
  const router = useRouter();
  const me = useApi<User>("/auth/me").data;
  const { data, error } = useApi<Quote>(`/quotes/${encodeURIComponent(quoteId)}`);
  const [q, setQ] = useState<Quote | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [check, setCheck] = useState<{ logs: Log[]; has_errors: boolean } | null>(null);
  const [msg, setMsg] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const canEdit = !!me && can(me, "ESTIMATOR");
  const quote = q ?? data ?? null;

  const validate = () =>
    api<{ logs: Log[]; has_errors: boolean }>(`/quotes/${encodeURIComponent(quoteId)}/validate`, { method: "POST" }).then(setCheck, setMsg);
  useEffect(() => {
    if (me && can(me, "ESTIMATOR", "REVIEWER")) void validate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, quote?.lines]);

  async function recalc() {
    if (!quote) return;
    setBusy(true);
    setMsg(null);
    try {
      const doc = await api<Doc>(`/documents/${quote.document_id}`); // now, not when the page opened
      const json = recalcBody(quote, doc.current_revision_id);
      const post = (extra = {}) => api<Quote>("/quotes", { method: "POST", json: { ...json, ...extra } });
      const n = await post().catch((e) => {
        if (!(e instanceof ApiError) || e.code !== "QUOTE_QTY_REQUIRED") throw e;
        const qty = Number(window.prompt("새 도면의 표제란에 수량이 없습니다. 수량을 입력하세요", String(quote.inputs.qty ?? "")));
        if (!Number.isInteger(qty) || qty < 1) throw e;
        return post({ qty });
      });
      router.push(`/quotes/${n.quote_id}`);
    } catch (e) {
      setMsg(e);
    } finally {
      setBusy(false);
    }
  }

  async function confirmQuote() {
    setBusy(true);
    setMsg(null);
    try {
      setQ(await api<Quote>(`/quotes/${encodeURIComponent(quoteId)}/confirm`, { method: "POST" }));
    } catch (e) {
      setMsg(e);
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  if (error) return <AppShell title="견적"><Err text={errText(error)} /></AppShell>;
  if (!quote) return <AppShell title="견적"><Loading /></AppShell>;
  const sel = quote.lines.find((l) => l.quote_line_id === selected) ?? null;
  const eff = quote.effective;
  const counts = { AUTO: 0, MANUAL: 0, ERR: 0 };
  quote.lines.forEach((l) => counts[lineStatus(l)]++);
  const src = quote.inputs.input_source ?? {};

  return (
    <AppShell title={`견적 ${quote.quote_no}`}>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <StatusBadge status={quote.status} />
        {quote.latest_quote_id !== quote.quote_id ? (
          <Link href={`/quotes/${quote.latest_quote_id}`} className={link}>
            이전 산출 · 최신 견적 열기 →
          </Link>
        ) : (
          quote.revision_no > 0 && <span className="text-xs text-muted-foreground">최신</span>
        )}
        {quote.parent_quote_id && (
          <Link href={`/quotes/${quote.parent_quote_id}`} className={link}>
            이전 견적
          </Link>
        )}
        <Link href={`/documents/${quote.document_id}`} className={link}>
          ← 원천 도면
        </Link>
        <Link href={`/documents/${quote.document_id}/bom`} className={link}>
          BOM
        </Link>
        <span className="text-muted-foreground">
          {KIND[quote.source_kind]} · 기준정보 #{quote.master_version_id} · {fmt(quote.created_at)}
        </span>
        {(quote.inputs.region || quote.inputs.escalation || quote.inputs.scenario) && (
          <span>
            보정 {[quote.inputs.region, quote.inputs.escalation].filter(Boolean).join(" · ") || "-"}
            {quote.inputs.scenario && ` · ${quote.inputs.scenario.name}`}
          </span>
        )}
        {quote.source_kind === "CONSTRUCTION" ? (
          <span>
            층고 <b>{quote.inputs.height_mm ?? "-"}</b> mm · 기존 도면 <b>{quote.inputs.base_revision_id ? "비교(철거·신설 구분)" : "없음"}</b>
          </span>
        ) : (
        <span>
          재질 <b>{quote.inputs.material_code ?? "-"}</b>
          {src.material_code && <span className="text-xs text-muted-foreground"> ({SOURCE[src.material_code]})</span>} · 두께 <b>{quote.inputs.thickness_mm ?? "-"}</b>
          {src.thickness_mm && <span className="text-xs text-muted-foreground"> ({SOURCE[src.thickness_mm]})</span>} · 수량 <b>{quote.inputs.qty}</b>
          {src.qty && <span className="text-xs text-muted-foreground"> ({SOURCE[src.qty]})</span>}
        </span>
        )}
        <div className="ml-auto flex gap-2">
          <button type="button" onClick={() => void validate()} className={btn2}>
            검증
          </button>
          {canEdit && quote.latest_quote_id === quote.quote_id && (
            <button type="button" disabled={busy} onClick={() => void recalc()} className={btn2} title="현재 기준정보와 최신 도면으로 새 견적을 만듭니다 (수동 조정은 옮기지 않습니다)">
              {busy ? "처리 중..." : "재산출"}
            </button>
          )}
          {canEdit && quote.status === "DRAFT" && (
            <button type="button" disabled={busy} onClick={() => setConfirming(true)} className={btnPrimary}>
              확정
            </button>
          )}
        </div>
      </div>
      <QuoteErr error={msg} />
      {confirming && (
        <Modal title="견적 확정" onClose={() => setConfirming(false)}>
          <p className="text-sm text-body">
            {quote.quote_no} · 합계 {eff ? `₩${won(eff.total_amount)}` : "-"}
          </p>
          <p className="mt-2 text-sm text-body">확정하면 금액을 더 조정할 수 없고 되돌릴 수 없습니다. 바꾸려면 재산출로 새 견적을 만드세요.</p>
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" onClick={() => setConfirming(false)} className={btn2}>
              취소
            </button>
            <button type="button" disabled={busy} onClick={() => void confirmQuote()} className={btnPrimary}>
              확정
            </button>
          </div>
        </Modal>
      )}
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="overflow-x-auto">
          <table className="w-full text-sm" aria-label="견적 라인">
            <thead>
              <tr>
                {["No", "구분", "항목", "수량", "단위", "단가", "금액", "상태"].map((h) => (
                  <th key={h} className={`${th} ${["수량", "단가", "금액"].includes(h) ? "text-right" : ""}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {quote.lines.map((l) => {
                const s = lineStatus(l);
                return (
                  <tr key={l.quote_line_id} onClick={() => setSelected(l.quote_line_id)} aria-selected={selected === l.quote_line_id} className={`cursor-pointer border-t border-line hover:bg-hover ${selected === l.quote_line_id ? "bg-[var(--color-primary-light)]" : ""}`}>
                    <td className={td}>{l.line_no}</td>
                    <td className={td}>{categoryLabel(quote, l.cost_category)}</td>
                    <td className={td}>
                      <button type="button" className="text-left hover:underline" onClick={() => setSelected(l.quote_line_id)}>
                        {l.item_name}
                      </button>
                    </td>
                    <td className={`${td} text-right font-mono`}>{won(l.override_qty ?? l.calculated_qty, 4)}</td>
                    <td className={td}>{l.unit}</td>
                    <td className={`${td} text-right font-mono`}>{unitPriceText(l)}</td>
                    <td className={`${td} text-right font-mono`}>
                      {s === "MANUAL" && <span className="mr-1 text-xs text-muted-foreground line-through">{won(l.calculated_amount)}</span>}
                      {won(l.effective_amount)}
                    </td>
                    <td className={td}>
                      <span className={`rounded-full px-2 py-0.5 text-xs ${BADGE[s]}`}>{s}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-muted-foreground">행을 누르면 계산 근거와 원천 도면을 볼 수 있습니다.</p>
        </div>

        <div className="space-y-4">
          <section aria-label="원가 요약" className={card}>
            <h2 className="mb-2 font-semibold text-foreground">원가 요약</h2>
            {eff ? (
              <dl className="space-y-1 text-sm">
                {TOTAL_KEYS.map((k) => (
                  <div key={k} className={`flex justify-between gap-2 ${k === "manufacturing_cost" || k === "supply_amount" ? "border-t border-line pt-1" : ""} ${k === "total_amount" ? "font-semibold text-foreground" : ""}`}>
                    <dt className="text-muted-foreground">{totalLabel(quote, k)}</dt>
                    <dd className="text-right font-mono">
                      {eff[k] !== quote[k] && <span className="mr-1 text-xs text-muted-foreground line-through">{won(quote[k])}</span>}
                      {won(eff[k])}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <Err text="합계가 범위를 벗어났습니다" />
            )}
          </section>
          {me && can(me, "ESTIMATOR", "REVIEWER") && <ScenarioPanel q={quote} />}
          {me && can(me, "ESTIMATOR", "REVIEWER") && <SimilarPanel key={quote.quote_id} q={quote} />}
          <section aria-label="검증" className={card}>
            <h2 className="mb-2 font-semibold text-foreground">검증</h2>
            {check ? <Logs logs={check.logs} onLine={(no) => setSelected(quote.lines.find((l) => l.line_no === no)?.quote_line_id ?? null)} /> : <Loading />}
          </section>
          {quote.logs.some((l) => l.severity !== "ERROR") && (
            <section aria-label="산출 메모" className={card}>
              <h2 className="mb-2 font-semibold text-foreground">산출 메모</h2>
              <Logs logs={quote.logs.filter((l) => l.severity !== "ERROR")} />
            </section>
          )}
        </div>
      </div>

      <footer className="flex flex-wrap items-center gap-4 border-t border-line pt-3 text-sm">
        <span>
          합계(VAT 포함) <b className="font-mono">{eff ? `₩${won(eff.total_amount)}` : "-"}</b>
        </span>
        <span className="text-muted-foreground">
          자동 {counts.AUTO} · 수동 {counts.MANUAL} · 오류 {counts.ERR}
        </span>
        {me && can(me, "ESTIMATOR", "REVIEWER") && <ReportButtons q={quote} onError={setMsg} />}
      </footer>

      {sel && <TraceDrawer key={sel.quote_line_id} q={quote} line={sel} canEdit={canEdit} onClose={() => setSelected(null)} onChanged={setQ} />}
    </AppShell>
  );
}
