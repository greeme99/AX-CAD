"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useRef, useState } from "react";
import { ConverterStatus, Conversion, SaveAs, useDwgConverter } from "@/components/cad/DwgTools";
import AppShell, { useMe } from "@/components/shell/AppShell";
import { btn2, btnPrimary, card, DiffSummary, Err, field, Field, fmt, link, Loading, QuoteErr, StatusBadge, td, th, type Diff } from "@/components/ui";
import { api, ApiError, can, download, errText, warnText, type Doc, type List } from "@/lib/api";
import { SHEETS, startBlank, TEMPLATE_LABELS, TEMPLATES, type Sheet, type TemplateCode } from "@/lib/blank";
import { useApi } from "@/lib/useApi";

type Rev = { revision_id: string; revision_no: number; parent_revision_id: string | null; note: string | null; created_by_name: string; created_at: string; is_current: boolean; entity_count: number };
type Saved = { revision_no: number; entity_count: number; warnings: string[] };
type Msg = { ok: boolean; text: string };

const MAX_BYTES = 50 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 5 * 60 * 1000; // S11: past 5 minutes the page stops waiting (the server may still finish)

const Note = ({ m }: { m: Msg | null }) =>
  m &&
  (m.ok ? (
    <p role="status" className="text-sm text-[var(--color-success-text)]">
      {m.text}
    </p>
  ) : (
    <Err text={m.text} />
  ));

function Upload({ docId, onDone }: { docId: string; onDone: () => void }) {
  const conv = useDwgConverter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg | null>(null);
  const stop = useRef<AbortController | null>(null); // S11: 취소 stops waiting on a long parse
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const file = f.get("file") as File;
    if (!file.name) return setMsg({ ok: false, text: "DXF 또는 DWG 파일을 선택하세요." });
    if (!/\.(dxf|dwg)$/i.test(file.name)) return setMsg({ ok: false, text: ".dxf 또는 .dwg 파일만 업로드할 수 있습니다." });
    if (file.size > MAX_BYTES) return setMsg({ ok: false, text: "파일 크기는 50MB 이하여야 합니다." });
    if (!f.get("note")) f.delete("note");
    setBusy(true);
    setMsg(null);
    try {
      // ponytail: fetch has no upload progress, busy state only; switch to XHR if a progress bar is needed
      stop.current = new AbortController();
      const d = await api<Saved>(`/documents/${docId}/dxf`, { method: "POST", body: f, signal: stop.current.signal, timeoutMs: UPLOAD_TIMEOUT_MS });
      const noChange = d.warnings.includes("NO_CHANGE");
      const rest = d.warnings.filter((w) => w !== "NO_CHANGE");
      setMsg({
        ok: true,
        text: (noChange ? "변경 사항이 없어 새 리비전이 만들어지지 않았습니다." : `리비전 ${d.revision_no} 업로드됨 · 엔티티 ${d.entity_count}`) + (rest.length ? ` · 경고: ${rest.map(warnText).join(", ")}` : ""),
      });
      form.reset();
      onDone();
    } catch (err) {
      setMsg({ ok: false, text: errText(err) });
      if (err instanceof ApiError && (err.code === "ABORTED" || err.code === "TIMEOUT")) onDone(); // the revision may exist anyway
    } finally {
      stop.current = null;
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className={`${card} space-y-3`}>
      <h2 className="text-lg font-semibold text-foreground">도면 업로드</h2>
      <Field label="DXF 또는 DWG 파일 (최대 50MB, DWG는 DXF로 바꿔 저장)">
        <input name="file" type="file" accept=".dxf,.dwg" disabled={busy} className="block w-full text-sm text-body" />
      </Field>
      <ConverterStatus conv={conv} />
      <Field label="메모 (선택)">
        <input name="note" disabled={busy} className={field} />
      </Field>
      <Note m={msg} />
      <div className="flex gap-2">
        <button type="submit" disabled={busy} aria-busy={busy} className={btnPrimary}>
          {busy ? "업로드 중..." : "업로드"}
        </button>
        {busy && (
          <button type="button" onClick={() => stop.current?.abort()} className={btn2}>
            취소
          </button>
        )}
      </div>
    </form>
  );
}

// a drawing with no revision yet can start as a blank drawing right here, instead of a file upload
function BlankStart({ docId }: { docId: string }) {
  const router = useRouter();
  const [template, setTemplate] = useState<TemplateCode>("COMPANY_INTERNAL");
  const [sheet, setSheet] = useState<Sheet>("A3");
  const [portrait, setPortrait] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function go() {
    setBusy(true);
    setError(null);
    try {
      router.push(`/viewer/${await startBlank(docId, sheet, portrait, template)}?doc=${encodeURIComponent(docId)}`);
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  }
  return (
    <section aria-labelledby="blank" className={`${card} space-y-3`}>
      <h2 id="blank" className="text-lg font-semibold text-foreground">
        AX-CAD 템플릿으로 바로 작도
      </h2>
      <p className="text-sm text-muted-foreground">
        회사 업무용(비공식) 또는 분야별 KS 표준 템플릿(레이어·윤곽선·표제란·부품란/마감표·기호 블록 포함)으로 즉시 작도를 시작합니다.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="템플릿">
          <select value={template} onChange={(e) => setTemplate(e.target.value as TemplateCode)} className={field}>
            {TEMPLATES.map((code) => (
              <option key={code} value={code}>
                {TEMPLATE_LABELS[code]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="용지">
          <select value={sheet} onChange={(e) => setSheet(e.target.value as Sheet)} className={field}>
            {SHEETS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </Field>
        <label className="flex items-center gap-2 pb-2 text-sm text-body">
          <input type="checkbox" checked={portrait} onChange={(e) => setPortrait(e.target.checked)} />
          세로
        </label>
        <button type="button" disabled={busy} aria-busy={busy} onClick={() => void go()} className={btnPrimary}>
          {busy ? "만드는 중..." : "템플릿으로 도면 열기"}
        </button>
        <button
          type="button"
          onClick={() => void download(`/templates/${template}/download?sheet=${sheet}&portrait=${portrait}`, `AXCAD_${template}_${sheet}.dxf`).catch((e) => setError(errText(e)))}
          className={btn2}
        >
          샘플 DXF 받기
        </button>
      </div>
      <Err text={error} />
    </section>
  );
}

function Compare({ revs }: { revs: Rev[] }) {
  const [diff, setDiff] = useState<Diff | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setDiff(null);
    setError(null);
    if (!f.get("a") || !f.get("b") || f.get("a") === f.get("b")) return setError("서로 다른 두 리비전을 선택하세요.");
    try {
      setDiff(await api<Diff>(`/revisions/${f.get("a")}/diff/${f.get("b")}`));
    } catch (err) {
      setError(errText(err));
    }
  }
  const sel = (name: string, label: string) => (
    <Field label={label}>
      <select name={name} defaultValue="" className={field}>
        <option value="">선택</option>
        {revs.map((r) => (
          <option key={r.revision_id} value={r.revision_id}>
            Rev {r.revision_no}
          </option>
        ))}
      </select>
    </Field>
  );
  return (
    <section aria-labelledby="cmp" className={`${card} space-y-3`}>
      <h2 id="cmp" className="text-lg font-semibold text-foreground">
        리비전 비교
      </h2>
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
        {sel("a", "A (기준)")}
        {sel("b", "B (비교)")}
        <button type="submit" className={btn2}>
          비교
        </button>
      </form>
      <Err text={error} />
      {diff && <DiffSummary d={diff} />}
    </section>
  );
}

function Detail({ docId }: { docId: string }) {
  const me = useMe();
  const doc = useApi<Doc & { current_revision: { note: string | null; checksum: string } | null }>(`/documents/${docId}`);
  const revs = useApi<List<Rev>>(`/documents/${docId}/revisions`);
  const [dl, setDl] = useState<string | null>(null);
  const d = doc.data;
  const reload = () => {
    doc.reload();
    revs.reload();
  };
  const items = revs.data?.items.toSorted((a, b) => b.revision_no - a.revision_no);

  return (
    <>
      <Err text={doc.error && errText(doc.error)} />
      {!d ? (
        !doc.error && <Loading />
      ) : (
        <>
          <Link href={`/projects/${d.project_id}`} className={link}>
            ← 도면 목록
          </Link>
          <section aria-label="도면 정보" className={`${card} flex flex-wrap items-center gap-x-8 gap-y-2 text-sm`}>
            <span className="font-mono text-base font-semibold text-foreground">{d.doc_no}</span>
            <span>{d.title}</span>
            <span>유형 {d.doc_type}</span>
            <span>현재 Rev {d.current_revision_no ?? "-"}</span>
            <StatusBadge status={d.status} />
            <span>
              {d.needs_quote ? "견적 도면" : "일반 도면"}
              {can(me, "DESIGNER") && (
                <button
                  type="button"
                  className={`${link} ml-1 text-xs`}
                  onClick={() => api(`/documents/${docId}`, { method: "PATCH", json: { needs_quote: !d.needs_quote } }).then(doc.reload, (e) => setDl(errText(e)))}
                >
                  {d.needs_quote ? "일반 도면으로 바꾸기" : "견적 도면으로 바꾸기"}
                </button>
              )}
            </span>
            <Link href={`/model/${docId}`} className={link}>
              3D Model
            </Link>
            {can(me, "DESIGNER", "MANUFACTURING") && (
              <Link href={`/documents/${docId}/bom`} className={link}>
                BOM
              </Link>
            )}
            <button
              type="button"
              disabled={!d.current_revision_id}
              onClick={() => {
                setDl(null);
                download(`/revisions/${d.current_revision_id}/dxf`, `${d.doc_no}.dxf`).catch((e) => setDl(errText(e)));
              }}
              className={`${btn2} ml-auto`}
            >
              DXF 다운로드
            </button>
            <Err text={dl} />
          </section>
          {d.current_revision_id && (
            <section aria-labelledby="saveas" className={`${card} space-y-2`}>
              <h2 id="saveas" className="text-lg font-semibold text-foreground">
                다른 이름으로 저장 (DWG·DXF 버전)
              </h2>
              <SaveAs revisionId={d.current_revision_id} name={d.doc_no} />
            </section>
          )}
          {d.current_revision_id && <Conversion key={d.current_revision_id} revisionId={d.current_revision_id} name={d.doc_no} />}
          {can(me, "DESIGNER") && !d.current_revision_id && <BlankStart docId={docId} />}
          {can(me, "DESIGNER") && <Upload docId={docId} onDone={reload} />}
          <section aria-labelledby="rev" className={card}>
            <h2 id="rev" className="mb-2 text-lg font-semibold text-foreground">
              리비전 이력
            </h2>
            <Err text={revs.error && errText(revs.error)} />
            {!items ? (
              !revs.error && <Loading />
            ) : (
              <table className="ax-table w-full text-sm">
                <thead>
                  <tr>
                    <th className={th}>Rev</th>
                    <th className={th}>작성자</th>
                    <th className={th}>일시</th>
                    <th className={th}>메모</th>
                    <th className={th}>엔티티</th>
                    <th className={th}></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((r) => (
                    <tr key={r.revision_id} className="border-t border-line">
                      <td className={td}>
                        {r.revision_no}
                        {r.is_current && <span className="ml-2 rounded-full bg-[var(--color-primary-light)] px-2 py-0.5 text-xs text-[var(--color-primary-hover)]">현재</span>}
                      </td>
                      <td className={td}>{r.created_by_name}</td>
                      <td className={td}>{fmt(r.created_at)}</td>
                      <td className={td}>{r.note ?? "-"}</td>
                      <td className={td}>{r.entity_count}</td>
                      <td className={td}>
                        <Link href={`/viewer/${r.revision_id}?doc=${docId}`} className={link}>
                          뷰어에서 열기
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          {items && <Compare revs={items} />}
          <Quotes docId={docId} revisionId={d.current_revision_id} />
        </>
      )}
    </>
  );
}

type QuoteRow = { quote_id: number; quote_no: string; revision_no: number; is_latest: boolean; source_kind: string; status: string; has_errors: boolean; total_amount: string; created_at: string };

// FN-17 entry points: list this drawing's quotes; a 3D quote prices the model's bodies
function Quotes({ docId, revisionId }: { docId: string; revisionId: string | null }) {
  const router = useRouter();
  const me = useMe();
  const reader = !!me && can(me, "ESTIMATOR", "REVIEWER", "MANUFACTURING");
  const list = useApi<List<QuoteRow>>(reader ? `/documents/${encodeURIComponent(docId)}/quotes` : null);
  const [material, setMaterial] = useState("");
  const [qty, setQty] = useState("1");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  // Track 8 P4-3: a body's own material / quantity (blank = the quote's)
  const estimator = !!me && can(me, "ESTIMATOR");
  const bodies = useApi<{ bodies: { feature_id: number; name: string }[] }>(estimator ? `/documents/${encodeURIComponent(docId)}/metrics3d` : null).data?.bodies ?? [];
  const [parts, setParts] = useState<Record<number, { material: string; qty: string }>>({});
  if (!reader) return null;
  async function quote3d(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const own = Object.entries(parts)
        .filter(([, v]) => v.material || v.qty)
        .map(([id, v]) => ({ feature_id: Number(id), material_code: v.material || undefined, qty: v.qty ? Number(v.qty) : undefined }));
      const q = await api<{ quote_id: number }>("/quotes", { method: "POST", json: { document_id: Number(docId), qty: Number(qty), material_code: material || undefined, parts: own } });
      router.push(`/quotes/${q.quote_id}`);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }
  return (
    <section id="quotes" aria-label="견적" className={`${card} scroll-mt-4`}>
      <h2 className="mb-2 font-semibold text-foreground">견적</h2>
      <p className="mb-3 text-sm text-muted-foreground">
        2D 견적은 뷰어의 &quot;견적 메트릭&quot;에서 만듭니다.{" "}
        {revisionId && (
          <Link href={`/viewer/${revisionId}?doc=${encodeURIComponent(docId)}`} className={link}>
            현재 개정을 뷰어로 열기
          </Link>
        )}
      </p>
      {me && can(me, "ESTIMATOR") && (
        <form onSubmit={quote3d} className="mb-3 flex flex-wrap items-end gap-2">
          <Field label="재질">
            <input value={material} onChange={(e) => setMaterial(e.target.value)} pattern="[A-Za-z0-9._\-]{1,40}" className={`${field} w-28 font-mono`} />
          </Field>
          <Field label="수량">
            <input type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} className={`${field} w-24 font-mono`} />
          </Field>
          <button type="submit" disabled={busy} className={btn2}>
            3D 모델로 견적
          </button>
          {bodies.length > 1 && (
            <table className="mt-2 w-full text-sm">
              <caption className="text-left text-xs text-muted-foreground">부품별 재질·수량 (비우면 위 값)</caption>
              <tbody>
                {bodies.map((b) => {
                  const v = parts[b.feature_id] ?? { material: "", qty: "" };
                  const put = (p: Partial<typeof v>) => setParts((all) => ({ ...all, [b.feature_id]: { ...v, ...p } }));
                  return (
                    <tr key={b.feature_id} className="border-t border-line">
                      <td className={td}>{b.name}</td>
                      <td className={td}>
                        <input aria-label={`${b.name} 재질`} value={v.material} onChange={(e) => put({ material: e.target.value })} pattern="[A-Za-z0-9._\-]{1,40}" className={`${field} w-28 font-mono`} />
                      </td>
                      <td className={td}>
                        <input aria-label={`${b.name} 수량`} type="number" min="1" value={v.qty} onChange={(e) => put({ qty: e.target.value })} className={`${field} w-24 font-mono`} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </form>
      )}
      <QuoteErr error={error || list.error} />
      {list.data && !list.data.items.length && <p className="text-sm text-muted-foreground">견적이 없습니다.</p>}
      {!!list.data?.items.length && (
        <table className="ax-table w-full text-sm">
          <thead>
            <tr>
              <th className={th}>견적번호</th>
              <th className={th}>원천</th>
              <th className={th}>상태</th>
              <th className={`${th} text-right`}>합계</th>
              <th className={th}>일시</th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((q) => (
              <tr key={q.quote_id} className="border-t border-line">
                <td className={td}>
                  <Link href={`/quotes/${q.quote_id}`} className={link}>
                    {q.quote_no}
                  </Link>
                  {q.has_errors && <span className="ml-1 text-xs text-red-700">⛔</span>}
                  {(q.revision_no > 0 || !q.is_latest) && <span className="ml-1 text-xs text-muted-foreground">{q.is_latest ? "최신" : "이전 산출"}</span>}
                </td>
                <td className={td}>{{ REVISION: "2D", DOCUMENT_3D: "3D", CONSTRUCTION: "공사" }[q.source_kind as string] ?? q.source_kind}</td>
                <td className={td}>
                  <StatusBadge status={q.status} />
                </td>
                <td className={`${td} text-right font-mono`}>{Number(q.total_amount).toLocaleString("ko-KR")}</td>
                <td className={td}>{fmt(q.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export default function DocumentPage({ params }: { params: Promise<{ documentId: string }> }) {
  const { documentId } = use(params);
  return (
    <AppShell title="도면 상세">
      <Detail docId={documentId} />
    </AppShell>
  );
}
