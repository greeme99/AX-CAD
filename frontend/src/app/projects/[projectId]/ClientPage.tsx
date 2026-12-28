"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useEffect, useState } from "react";
import { BatchImport } from "@/components/cad/DwgTools";
import AppShell, { useMe } from "@/components/shell/AppShell";
import { btn2, btnPrimary, card, ConfirmButton, Err, field, Field, fmt, link, Loading, Modal, StatusBadge, td, th, TitleBlock } from "@/components/ui";
import { api, can, CODE_HINT, CODE_PATTERN, errText, qs, type Doc, type List, type Project, type User } from "@/lib/api";
import { SHEETS, startBlank, TEMPLATE_LABELS, TEMPLATES, type Sheet, type TemplateCode } from "@/lib/blank";
import { useApi } from "@/lib/useApi";

type Member = { user_id: number; login_id: string; user_name: string; roles: string[] };

type Start = "BLANK" | "UPLOAD" | "MODEL";
// how the new drawing begins: drafting right away here, a file made elsewhere, or a 3D part first
const START: [Start, string, string][] = [
  ["BLANK", "AX-CAD에서 바로 작도", "빈 2D 도면(표준 레이어·mm·용지)을 만들고 작도 화면을 엽니다"],
  ["UPLOAD", "외부 도면 올리기", "다른 CAD에서 만든 DXF·DWG를 도면 상세에서 올립니다"],
  ["MODEL", "3D 모델부터", "스케치·원시 형상으로 3D 부품을 바로 시작합니다 (STEP·IGES 가져오기 포함)"],
];

function NewDoc({ projectId, onClose, onDone }: { projectId: string; onClose: () => void; onDone: () => void }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [start, setStart] = useState<Start>("BLANK");
  const [made, setMade] = useState<Doc | null>(null); // registered, but its first sheet failed: a retry goes on from here
  const close = made ? onDone : onClose; // the list must show a document that was registered
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const doc_no = String(f.get("doc_no")).trim();
    const title = String(f.get("title")).trim();
    if (!doc_no || !title) return setError("도면번호와 제목은 필수입니다");
    setBusy(true);
    setError(null);
    let d = made; // its number, title and type are read-only by now
    try {
      d ??= await api<Doc>(`/projects/${projectId}/documents`, { method: "POST", json: { doc_no, title, doc_type: f.get("doc_type") } });
      setMade(d);
      const tpl = (f.get("template") as TemplateCode | null) ?? "COMPANY_INTERNAL";
      const sheet = (f.get("sheet") as Sheet | null) ?? "A3";
      const portrait = f.get("portrait") === "on";
      if (start === "BLANK") {
        const rev = await startBlank(d.document_id, sheet, portrait, tpl);
        router.push(`/viewer/${rev}?doc=${d.document_id}`);
      } else if (start === "MODEL") {
        // Initialize linked 2D company/domain template revision so 3D Model <-> 2D Draft share the same template
        await startBlank(d.document_id, sheet, portrait, tpl);
        router.push(`/model/${d.document_id}`);
      } else router.push(`/documents/${d.document_id}`);
    } catch (err) {
      setError(d ? `도면 ${d.doc_no}은(는) 등록했지만 시작 도면을 만들지 못했습니다: ${errText(err)} — '생성'을 다시 누르면 이어서 진행합니다` : errText(err));
      setBusy(false);
    }
  }
  return (
    <Modal title="새 도면" onClose={close}>
      <form onSubmit={submit} className="space-y-3">
        <Field label="도면번호" hint={CODE_HINT}>
          <input name="doc_no" readOnly={!!made} required pattern={CODE_PATTERN} title={CODE_HINT} className={field} />
        </Field>
        <Field label="유형">
          <select name="doc_type" disabled={!!made} className={field}>
            <option value="DRAWING">도면 (DRAWING)</option>
            <option value="PART">부품 (PART)</option>
            <option value="ASSEMBLY">조립 (ASSEMBLY)</option>
          </select>
        </Field>
        <Field label="제목">
          <input name="title" readOnly={!!made} required className={field} />
        </Field>
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium text-foreground">시작 방법</legend>
          {START.map(([k, label, hint]) => (
            <label key={k} className="flex items-start gap-2 text-sm">
              <input type="radio" name="start" value={k} checked={start === k} onChange={() => setStart(k)} className="mt-1" />
              <span>
                <span className="font-medium text-foreground">{label}</span>
                <span className="block text-xs text-muted-foreground">{hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {(start === "BLANK" || start === "MODEL") && <SheetFields />}
        <Err text={error} />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={close} className={btn2}>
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

function SheetFields() {
  return (
    <div className="space-y-2">
      <Field label="도면 템플릿 (2D · 3D 공통)">
        <select name="template" defaultValue="COMPANY_INTERNAL" className={field}>
          {TEMPLATES.map((code) => (
            <option key={code} value={code}>
              {TEMPLATE_LABELS[code]}
            </option>
          ))}
        </select>
      </Field>
      <div className="flex items-end gap-3">
        <Field label="용지 (작도 범위)">
          <select name="sheet" defaultValue="A3" className={field}>
            {SHEETS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </Field>
        <label className="flex items-center gap-2 pb-2 text-sm text-body">
          <input type="checkbox" name="portrait" />
          세로
        </label>
      </div>
    </div>
  );
}

function Members({ projectId }: { projectId: string }) {
  const me = useMe();
  const admin = can(me, "ADMIN");
  const members = useApi<List<Member>>(`/projects/${projectId}/members`);
  const users = useApi<List<User>>(admin ? "/users" : null);
  const [error, setError] = useState<string | null>(null);
  const list = members.data?.items;
  const candidates = users.data?.items.filter((u) => !list?.some((m) => m.user_id === u.user_id));

  async function act(path: string, init: Parameters<typeof api>[1]) {
    setError(null);
    try {
      await api(path, init);
      members.reload();
    } catch (err) {
      setError(errText(err));
    }
  }

  return (
    <section aria-labelledby="members" className={card}>
      <h2 id="members" className="mb-2 text-lg font-semibold text-foreground">
        구성원
      </h2>
      <Err text={error ?? (members.error && errText(members.error))} />
      {!list ? (
        !members.error && <Loading />
      ) : (
        <ul className="divide-y divide-[var(--color-border)] text-sm">
          {list.map((m) => (
            <li key={m.user_id} className="flex items-center justify-between py-1.5">
              <span>
                {m.user_name} <span className="text-muted-foreground">({m.login_id} · {m.roles.join(", ")})</span>
              </span>
              {admin && (
                <ConfirmButton
                  className={btn2}
                  danger
                  label="제거"
                  title="구성원 제거"
                  message={<p>{m.user_name}({m.login_id})을(를) 이 프로젝트에서 빼면 이 프로젝트의 도면·견적을 더 볼 수 없습니다. 다시 넣으려면 구성원 추가를 해야 합니다.</p>}
                  confirmLabel="제거"
                  onConfirm={() => void act(`/projects/${projectId}/members/${m.user_id}`, { method: "DELETE" })}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {admin && candidates && (
        <form
          className="mt-3 flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const id = Number(new FormData(e.currentTarget).get("user_id"));
            if (id) void act(`/projects/${projectId}/members`, { method: "POST", json: { user_id: id } });
          }}
        >
          <Field label="구성원 추가">
            <select name="user_id" className={field} defaultValue="">
              <option value="">사용자 선택</option>
              {candidates.map((u) => (
                <option key={u.user_id} value={u.user_id}>
                  {u.user_name} ({u.login_id})
                </option>
              ))}
            </select>
          </Field>
          <button type="submit" className={btnPrimary}>
            추가
          </button>
        </form>
      )}
    </section>
  );
}

function Detail({ projectId }: { projectId: string }) {
  const me = useMe();
  const [q, setQ] = useState("");
  const [dq, setDq] = useState("");
  const [type, setType] = useState("");
  const [open, setOpen] = useState(false);
  const project = useApi<Project>(`/projects/${projectId}`);
  const docs = useApi<List<Doc>>(`/projects/${projectId}/documents` + qs({ q: dq, doc_type: type }));

  useEffect(() => {
    const t = setTimeout(() => setDq(q), 300);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <>
      <Err text={project.error && errText(project.error)} />
      {project.data && (
        <TitleBlock
          label="프로젝트 정보"
          cells={[
            ["프로젝트", project.data.project_name],
            ["코드", <span key="c" className="font-mono">{project.data.project_code}</span>],
            ["고객사", project.data.customer_name ?? "-"],
            ["상태", <StatusBadge key="s" status={project.data.status} kind="project" />],
            ["도면", <span key="d" className="tabular-nums">{project.data.document_count}개</span>],
          ]}
        />
      )}
      <div className="flex flex-wrap items-end gap-3">
        <Field label="검색">
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="도면번호 / 제목" className={field} />
        </Field>
        <Field label="유형">
          <select value={type} onChange={(e) => setType(e.target.value)} className={field}>
            <option value="">전체</option>
            <option value="DRAWING">도면 (DRAWING)</option>
            <option value="PART">부품 (PART)</option>
            <option value="ASSEMBLY">조립 (ASSEMBLY)</option>
          </select>
        </Field>
        <span className="flex-1" />
        <Link href={`/projects/${encodeURIComponent(projectId)}/construction`} className={btn2}>
          공사 공정 · 비용 시뮬레이션
        </Link>
        {can(me, "DESIGNER") && (
          <button type="button" onClick={() => setOpen(true)} className={btnPrimary}>
            새 도면
          </button>
        )}
      </div>
      <Err text={docs.error && errText(docs.error)} />
      {!docs.data ? (
        !docs.error && <Loading />
      ) : (
        <table className="ax-table w-full text-sm">
          <thead>
            <tr>
              <th className={th}>도면번호</th>
              <th className={th}>제목</th>
              <th className={th}>유형</th>
              <th className={th}>개정</th>
              <th className={th}>상태</th>
              <th className={th}>생성일</th>
              <th className={th}>작업</th>
            </tr>
          </thead>
          <tbody>
            {docs.data.items.map((d) => (
              <tr key={d.document_id} className="border-t border-line">
                <td className={`${td} font-mono`}>{d.doc_no}</td>
                <td className={td}>{d.title}</td>
                <td className={td}>{d.doc_type}</td>
                <td className={td}>{d.current_revision_no ?? "-"}</td>
                <td className={td}>
                  <StatusBadge status={d.status} />
                </td>
                <td className={td}>{fmt(d.created_at)}</td>
                <td className={`${td} space-x-3`}>
                  {d.current_revision_id ? (
                    <Link href={`/viewer/${d.current_revision_id}?doc=${d.document_id}`} className={link}>
                      열기
                    </Link>
                  ) : (
                    <span aria-disabled="true" title="리비전이 없습니다" className="text-muted-foreground">
                      열기
                    </span>
                  )}
                  <Link href={`/documents/${d.document_id}`} className={link}>
                    상세
                  </Link>
                </td>
              </tr>
            ))}
            {docs.data.items.length === 0 && (
              <tr>
                <td colSpan={7} className={`${td} text-muted-foreground`}>
                  도면이 없습니다.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      )}
      {can(me, "DESIGNER") && project.data?.status !== "ARCHIVED" && <BatchImport projectId={projectId} onDone={docs.reload} />}
      <Members projectId={projectId} />
      {open && (
        <NewDoc
          projectId={projectId}
          onClose={() => setOpen(false)}
          onDone={() => {
            setOpen(false);
            docs.reload();
          }}
        />
      )}
    </>
  );
}

export default function ProjectPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = use(params);
  return (
    <AppShell title="도면 목록">
      <Detail projectId={projectId} />
    </AppShell>
  );
}
