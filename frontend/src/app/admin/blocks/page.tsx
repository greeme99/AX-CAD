"use client";

import { useEffect, useMemo, useState } from "react";
import BlockEditorDialog from "@/components/cad/BlockEditorDialog";
import AppShell from "@/components/shell/AppShell";
import { btn2, btnPrimary, card, ConfirmButton, Err, field, Field, Loading } from "@/components/ui";
import { api, can, errText, type User } from "@/lib/api";
import { companyText, copyBuiltin, parseCompany, toEditorDef, withDynamic, type TemplateJson } from "@/lib/companyBlocks";
import { useApi } from "@/lib/useApi";

/** 12/22 점검 S2 후속: the company's own parametric blocks. They show under 회사 in the drawing
 * screen's 파라메트릭 블록 dialog. ADMIN edits the list as JSON; the server checks every template. */
export default function CompanyBlocksPage() {
  const me = useApi<User>("/auth/me").data;
  const { data, error, reload } = useApi<{ items: TemplateJson[] }>("/param-blocks");
  const [text, setText] = useState<string | null>(null);
  const [pick, setPick] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [editName, setEditName] = useState(""); // 12/23: company block opened in the block editor
  const [editing, setEditing] = useState<TemplateJson | null>(null);
  useEffect(() => {
    if (data) setText(companyText(data.items));
  }, [data]);

  const builtins = useMemo(() => (data?.items ?? []).filter((t) => t.builtin), [data]);
  const builtinNames = useMemo(() => new Set(builtins.map((t) => t.name)), [builtins]);
  const parsed = text === null ? null : parseCompany(text, builtinNames);
  const admin = !!me && can(me, "ADMIN");

  const addCopy = () => {
    const t = builtins.find((b) => b.name === pick);
    if (!t || !parsed || "error" in parsed) return;
    const next = [...parsed.templates, copyBuiltin(t, new Set([...builtinNames, ...parsed.templates.map((x) => x.name)]))];
    setText(JSON.stringify(next, null, 2));
  };

  async function save() {
    if (!parsed || "error" in parsed) return;
    setBusy(true);
    setMsg(null);
    try {
      await api("/param-blocks", { method: "PUT", json: { templates: parsed.templates } });
      setMsg({ ok: true, text: `회사 블록 ${parsed.templates.length}개를 저장했습니다. 도면 화면의 파라메트릭 블록 → 회사에서 씁니다.` });
      reload();
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell title="회사 블록">
      <Err text={error && errText(error)} />
      {!data || text === null ? (
        !error && <Loading />
      ) : !admin ? (
        <p className="text-sm text-muted-foreground">관리자만 회사 블록을 고칠 수 있습니다. 도면 화면의 파라메트릭 블록 → 회사에서 쓸 수 있습니다.</p>
      ) : (
        <section aria-label="회사 블록" className={`${card} max-w-4xl space-y-3 text-sm`}>
          <p className="text-muted-foreground">
            회사에서 자주 쓰는 블록을 매개변수(치수) 템플릿으로 등록합니다. 내장 템플릿을 복사해 이름·치수식을 고치는 방법이 가장 쉽습니다. 저장하면 회사 블록 목록 전체가 이 내용으로 바뀝니다.
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="내장 템플릿 복사">
              <select value={pick} onChange={(e) => setPick(e.target.value)} className={field}>
                <option value="">고르세요</option>
                {builtins.map((t) => (
                  <option key={t.name} value={t.name}>
                    {String(t.label ?? t.name)} ({t.name})
                  </option>
                ))}
              </select>
            </Field>
            <button type="button" className={btn2} disabled={!pick || !parsed || "error" in parsed} onClick={addCopy}>
              목록에 추가
            </button>
          </div>
          <textarea
            aria-label="회사 블록 JSON"
            value={text}
            onChange={(e) => setText(e.target.value)}
            spellCheck={false}
            rows={22}
            className={`${field} w-full font-mono text-xs`}
          />
          {parsed && "error" in parsed && <p className="text-amber-800">{parsed.error}</p>}
          {parsed && !("error" in parsed) && parsed.templates.length > 0 && (
            <div className="flex flex-wrap items-end gap-2">
              <Field label="동작·그립 편집 (블록 편집기)">
                <select value={editName} onChange={(e) => setEditName(e.target.value)} className={field}>
                  <option value="">고르세요</option>
                  {parsed.templates.map((t) => (
                    <option key={t.name} value={t.name}>
                      {String(t.label ?? t.name)} ({t.name}){t.dynamic ? " · 동작 있음" : ""}
                    </option>
                  ))}
                </select>
              </Field>
              <button type="button" className={btn2} disabled={!editName} onClick={() => setEditing(parsed.templates.find((t) => t.name === editName) ?? null)}>
                블록 편집기 열기
              </button>
            </div>
          )}
          {editing && (
            <BlockEditorDialog
              key={editing.name}
              lockParams
              initialDef={toEditorDef(editing)}
              onClose={() => setEditing(null)}
              onSave={(def) => {
                if (parsed && !("error" in parsed)) {
                  const d = def as { actions?: unknown[]; grips?: unknown[] };
                  setText(JSON.stringify(withDynamic(parsed.templates, editing.name, d.actions ?? [], d.grips ?? []), null, 2));
                  setMsg({ ok: true, text: `${editing.name}에 동작·그립을 넣었습니다. 검사 후 저장을 눌러야 저장됩니다.` });
                }
                setEditing(null);
              }}
            />
          )}
          {msg && <p className={msg.ok ? "text-emerald-700" : "text-red-700"}>{msg.text}</p>}
          <ConfirmButton
            className={btnPrimary}
            disabled={busy || !parsed || "error" in parsed}
            label={busy ? "저장 중..." : "검사 후 저장"}
            title="회사 블록 저장"
            message={<p>회사 블록 목록을 지금 편집한 {parsed && !("error" in parsed) ? parsed.templates.length : 0}개로 바꿉니다. 목록에서 뺀 블록은 새로 배치할 수 없게 됩니다(이미 그린 도면은 그대로입니다).</p>}
            confirmLabel="저장"
            onConfirm={() => void save()}
          />
        </section>
      )}
    </AppShell>
  );
}
