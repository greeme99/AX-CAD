"use client";

import { useEffect, useState } from "react";
import AppShell from "@/components/shell/AppShell";
import { btnPrimary, card, ConfirmButton, Err, field, Field, Loading } from "@/components/ui";
import { api, can, errText, type User } from "@/lib/api";
import { SUPPLIER_FIELDS, supplierBody, supplierProblems, type Supplier, type SupplierState } from "@/lib/supplier";
import { useApi } from "@/lib/useApi";

type Form = Record<keyof Supplier, string>;
const toForm = (s: SupplierState["supplier"]): Form =>
  Object.fromEntries(SUPPLIER_FIELDS.map((f) => [f.key, s[f.key] == null ? "" : String(s[f.key])])) as Form;

/** 12/22 점검 S6: the supplier block printed on official quotes. ADMIN edits it where the install
 * keeps supplier.json as its own file; elsewhere it is shown read-only with where to change it. */
export default function SupplierPage() {
  const me = useApi<User>("/auth/me").data;
  const { data, error, reload } = useApi<SupplierState>("/supplier");
  const [form, setForm] = useState<Form | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (data) setForm(toForm(data.supplier));
  }, [data]);

  const admin = !!me && can(me, "ADMIN");
  const editable = admin && !!data?.writable;
  const problems = form ? supplierProblems(form) : [];

  async function save() {
    if (!form || problems.length) return;
    setBusy(true);
    setMsg(null);
    try {
      await api("/supplier", { method: "PUT", json: supplierBody(form) });
      setMsg({ ok: true, text: "저장했습니다. 이제 정식 견적서에 이 정보가 들어갑니다." });
      reload();
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell title="공급자 정보">
      <Err text={error && errText(error)} />
      {!data || !form ? (
        !error && <Loading />
      ) : (
        <section aria-label="공급자 정보" className={`${card} max-w-2xl space-y-4 text-sm`}>
          <p className="text-muted-foreground">
            정식 견적서(PDF·엑셀)의 공급자 칸에 들어가는 정보입니다.{" "}
            {data.real ? "지금 정식 정보가 설정되어 있습니다." : data.configured ? "지금은 샘플 정보라 견적서에 샘플 표시가 붙습니다." : "아직 설정되지 않았습니다."}
          </p>
          {!data.writable && (
            <p role="note" className="rounded-md bg-muted px-3 py-2">
              이 설치에서는 서버의 supplier.json 파일로 관리합니다. 바꾸려면 서버 관리자가 파일을 고치고 AXCAD_SUPPLIER_FILE로 지정합니다(deploy/README.md).
            </p>
          )}
          {data.writable && !admin && <p className="text-muted-foreground">관리자만 바꿀 수 있습니다.</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            {SUPPLIER_FIELDS.map((f) => (
              <Field key={f.key} label={`${f.label}${f.required ? "" : " (선택)"}`} hint={f.hint}>
                <input
                  value={form[f.key]}
                  readOnly={!editable}
                  inputMode={f.key === "validity_days" ? "numeric" : undefined}
                  maxLength={f.required ? 200 : 500}
                  onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                  className={field}
                />
              </Field>
            ))}
          </div>
          {editable && problems.length > 0 && (
            <ul className="list-disc pl-5 text-amber-800">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          {msg && <p className={msg.ok ? "text-emerald-700" : "text-red-700"}>{msg.text}</p>}
          {editable && (
            <ConfirmButton
              className={btnPrimary}
              disabled={busy || problems.length > 0}
              label={busy ? "저장 중..." : "저장"}
              title="공급자 정보 저장"
              message={<p>{form.company.trim()}({form.business_no.trim()}) 정보로 바꿉니다. 이후 만드는 정식 견적서에 바로 들어가고, 바꾼 내용은 감사 로그에 남습니다.</p>}
              confirmLabel="저장"
              onConfirm={() => void save()}
            />
          )}
        </section>
      )}
    </AppShell>
  );
}
