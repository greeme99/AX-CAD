"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import AppShell, { useMe } from "@/components/shell/AppShell";
import { btn2, btnPrimary, ConfirmButton, Err, field, Field, fmt, link, Loading, Modal, StatusBadge, td, th } from "@/components/ui";
import { api, can, CODE_HINT, CODE_PATTERN, errText, qs, type List, type Project } from "@/lib/api";
import { useApi } from "@/lib/useApi";
import QuoteChoice from "@/components/cad/QuoteChoice";

function NewProject({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [quote, setQuote] = useState<boolean | null>(null);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const code = String(f.get("project_code")).trim();
    const name = String(f.get("project_name")).trim();
    if (!code || !name) return setError("프로젝트 코드와 이름은 필수입니다");
    if (quote === null) return setError("견적서 유무를 고르세요");
    setBusy(true);
    try {
      await api("/projects", { method: "POST", json: { project_code: code, project_name: name, customer_name: String(f.get("customer_name")).trim() || undefined, needs_quote: quote } });
      onDone();
    } catch (err) {
      setError(errText(err));
      setBusy(false);
    }
  }
  return (
    <Modal title="새 프로젝트" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <Field label="프로젝트 코드" hint={CODE_HINT}>
          <input name="project_code" required pattern={CODE_PATTERN} title={CODE_HINT} className={field} />
        </Field>
        <Field label="프로젝트 이름">
          <input name="project_name" required className={field} />
        </Field>
        <Field label="고객사 (선택)">
          <input name="customer_name" className={field} />
        </Field>
        <QuoteChoice project name="project-quote" value={quote} onChange={setQuote} />
        <Err text={error} />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={btn2}>
            취소
          </button>
          <button type="submit" disabled={busy} className={btnPrimary}>
            {busy ? "생성 중..." : "생성"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

const QUICK_CODE = "QUICK-CAD"; // the shared 빠른 도면 project: never deleted (backend/api/routes_admin.py)

function Projects() {
  const me = useMe();
  const router = useRouter();
  const sp = useSearchParams();
  const status = sp.get("status") ?? "";
  const urlQ = sp.get("q") ?? "";
  const [q, setQ] = useState(urlQ);
  const [open, setOpen] = useState(false);
  const { data, error, reload } = useApi<List<Project>>("/projects" + qs({ q: urlQ, status }));
  // 12/28: ADMIN ticks projects and deletes them (marked DELETED, restorable under 삭제됨)
  const admin = can(me, "ADMIN");
  const deleted = status === "DELETED";
  const [picked, setPicked] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [actErr, setActErr] = useState<string | null>(null);
  const rows = data?.items ?? [];
  const pickable = rows.filter((p) => p.project_code !== QUICK_CODE);
  const chosen = pickable.filter((p) => picked.includes(p.project_id));
  const allPicked = pickable.length > 0 && chosen.length === pickable.length;
  const toggle = (id: number) => setPicked((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));

  // one call per project, so one refusal does not hide the others' results
  async function run(items: Project[], call: (p: Project) => Promise<unknown>) {
    setBusy(true);
    setActErr(null);
    const failed: string[] = [];
    for (const p of items) {
      try {
        await call(p);
      } catch (err) {
        failed.push(`${p.project_code}: ${errText(err)}`);
      }
    }
    setBusy(false);
    setPicked([]);
    if (failed.length) setActErr(failed.join(" / "));
    reload();
  }
  const remove = () => run(chosen, (p) => api(`/projects/${p.project_id}`, { method: "DELETE" }));
  const restore = (p: Project) => run([p], () => api(`/projects/${p.project_id}/restore`, { method: "POST" }));

  // 300 ms debounce, synced to the URL
  useEffect(() => {
    if (q === urlQ) return;
    const t = setTimeout(() => router.replace("/projects" + qs({ q, status })), 300);
    return () => clearTimeout(t);
  }, [q, urlQ, status, router]);

  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="검색">
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="코드 / 이름" className={field} />
        </Field>
        <Field label="상태">
          <select value={status} onChange={(e) => router.replace("/projects" + qs({ q, status: e.target.value }))} className={field}>
            <option value="">전체</option>
            <option value="ACTIVE">진행중</option>
            <option value="ARCHIVED">보관</option>
            {admin && <option value="DELETED">삭제됨</option>}
          </select>
        </Field>
        <span className="flex-1" />
        {admin && !deleted && (
          <ConfirmButton
            label={busy ? "삭제 중..." : `선택 삭제${chosen.length ? ` (${chosen.length})` : ""}`}
            disabled={busy || chosen.length === 0}
            title={`프로젝트 ${chosen.length}개 삭제`}
            danger
            confirmLabel="삭제"
            className={btn2}
            onConfirm={remove}
            message={
              <>
                <ul className="mb-2 list-disc pl-5">
                  {chosen.map((p) => (
                    <li key={p.project_id}>
                      <span className="font-mono">{p.project_code}</span> {p.project_name} (도면 {p.document_count}개)
                    </li>
                  ))}
                </ul>
                <p>목록과 화면에서 사라지고 안의 도면·견적도 열 수 없게 됩니다. 견적·이력 기록은 지워지지 않아, 상태 &lsquo;삭제됨&rsquo;에서 다시 복구할 수 있습니다.</p>
              </>
            }
          />
        )}
        {can(me, "DESIGNER") && (
          <button type="button" onClick={() => setOpen(true)} className={btnPrimary}>
            새 프로젝트
          </button>
        )}
      </div>
      <Err text={error && errText(error)} />
      <Err text={actErr} />
      {!data ? (
        !error && <Loading />
      ) : (
        <table className="ax-table w-full text-sm">
          <thead>
            <tr>
              {admin && !deleted && (
                <th className={`${th} w-8`}>
                  <input
                    type="checkbox"
                    aria-label="모두 선택"
                    checked={allPicked}
                    disabled={pickable.length === 0}
                    onChange={() => setPicked(allPicked ? [] : pickable.map((p) => p.project_id))}
                  />
                </th>
              )}
              <th className={th}>코드</th>
              <th className={th}>이름</th>
              <th className={th}>고객사</th>
              <th className={th}>상태</th>
              <th className={th}>도면</th>
              <th className={th}>생성일</th>
              {deleted && <th className={th}>복구</th>}
            </tr>
          </thead>
          <tbody>
            {data.items.map((p) => (
              <tr key={p.project_id} className="border-t border-line">
                {admin && !deleted && (
                  <td className={td}>
                    {p.project_code !== QUICK_CODE && (
                      <input
                        type="checkbox"
                        aria-label={`${p.project_code} 선택`}
                        checked={picked.includes(p.project_id)}
                        onChange={() => toggle(p.project_id)}
                      />
                    )}
                  </td>
                )}
                <td className={`${td} font-mono`}>{p.project_code}</td>
                <td className={td}>
                  {deleted ? (
                    p.project_name
                  ) : (
                    <Link href={`/projects/${p.project_id}`} className={link}>
                      {p.project_name}
                    </Link>
                  )}
                </td>
                <td className={td}>{p.customer_name ?? "-"}</td>
                <td className={td}>
                  <StatusBadge status={p.status} kind="project" />
                </td>
                <td className={td}>{p.document_count}</td>
                <td className={td}>{fmt(p.created_at)}</td>
                {deleted && (
                  <td className={td}>
                    <button type="button" disabled={busy} onClick={() => restore(p)} className={btn2} aria-label={`${p.project_code} 복구`}>
                      복구
                    </button>
                  </td>
                )}
              </tr>
            ))}
            {data.items.length === 0 && (
              <tr>
                <td colSpan={7} className={`${td} text-muted-foreground`}>
                  {deleted ? "삭제된 프로젝트가 없습니다." : "프로젝트가 없습니다."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      )}
      {open && (
        <NewProject
          onClose={() => setOpen(false)}
          onDone={() => {
            setOpen(false);
            reload();
          }}
        />
      )}
    </>
  );
}

export default function ProjectsPage() {
  return (
    <AppShell title="프로젝트">
      <Suspense>
        <Projects />
      </Suspense>
    </AppShell>
  );
}
