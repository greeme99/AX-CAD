"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { ApiError, errText } from "@/lib/api";
import { SLOW_MS, WAKE_TEXT } from "@/lib/serverWake";

const b = "rounded-[var(--radius-btn)] px-3.5 py-1.5 text-sm font-medium transition-all duration-150 cursor-pointer active:translate-y-px focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50";
export const btnPrimary = `${b} bg-[var(--color-primary-solid)] text-white shadow-xs hover:bg-[var(--color-primary-solid-hover)]`;
export const btn2 = `${b} border border-[var(--color-border-strong)] bg-card text-foreground hover:bg-hover`;
export const btnDanger = `${b} bg-[#b42318] text-white hover:bg-[#912018]`;
export const field = "w-full rounded-[var(--radius-input)] border border-[var(--color-border-strong)] bg-card px-3 py-1.5 text-sm text-foreground transition-[color,border-color,box-shadow] focus-visible:border-[var(--color-primary)] focus-visible:outline-none focus-visible:shadow-[0_0_0_3px_var(--color-primary-light)]";
export const card = "rounded-[var(--radius-card)] border border-line bg-card p-5 shadow-[var(--shadow-card)] transition-shadow duration-200";
export const th = "px-3 py-2.5 text-left font-medium text-muted-foreground";
export const td = "px-3 py-2";
export const link = "text-[var(--color-primary)] hover:underline focus-visible:outline-2 focus-visible:outline-ring";

export const fmt = (s: string) => new Date(s).toLocaleString("ko-KR", { hour12: false });

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-foreground">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

export const Err = ({ text }: { text?: string | null }) =>
  text ? (
    <p role="alert" className="text-sm font-medium text-red-600 dark:text-red-400">
      {text}
    </p>
  ) : null;

/** A failed quote: with no prices yet, the message leads to the screen that fixes it. */
export const QuoteErr = ({ error }: { error: unknown }) =>
  error ? (
    <div className="space-y-1">
      <Err text={errText(error)} />
      {error instanceof ApiError && error.code === "MASTER_NOT_ACTIVE" && (
        <Link href="/admin/master-data" className={`text-sm ${link}`}>
          기준정보 화면 열기 →
        </Link>
      )}
    </div>
  ) : null;

/** "Loading…", and after SLOW_MS why it may take a while (a sleeping free-plan API wakes in about a minute). */
export function Loading() {
  const slow = useSlow(SLOW_MS);
  return (
    <div role="status" className="space-y-1 text-sm text-muted-foreground">
      <p>불러오는 중...</p>
      {slow && <p className="text-xs">{WAKE_TEXT}</p>}
    </div>
  );
}

/** True once `ms` have passed since the component appeared. */
export function useSlow(ms: number): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), ms);
    return () => clearTimeout(t);
  }, [ms]);
  return slow;
}

// DESIGN §1.3: color + icon + text, never color alone
const BADGE: Record<string, [string, string, string]> = {
  DRAFT: ["✎", "초안", "border border-line text-muted-foreground"],
  IN_REVIEW: ["◔", "검토중", "bg-[var(--color-primary-light)] text-[var(--color-primary-hover)]"],
  PENDING: ["◔", "대기", "bg-[var(--color-primary-light)] text-[var(--color-primary-hover)]"],
  APPROVED: ["✓", "승인", "bg-snap/15 text-[var(--color-success-text)]"],
  REJECTED: ["✕", "반려", "bg-red-500/15 text-red-600 dark:text-red-400 border border-red-500/20"],
  RELEASED: ["↑", "배포", "bg-emerald-600 text-white"],
  ACTIVE: ["✓", "확정", "bg-snap/15 text-[var(--color-success-text)]"],
  CONFIRMED: ["✓", "확정", "bg-snap/15 text-[var(--color-success-text)]"],
  SUPERSEDED: ["⇢", "개정됨", "border border-line text-muted-foreground"],
  ABANDONED: ["✕", "폐기", "border border-line text-muted-foreground"],
  AUTO: ["◎", "자동", "border border-line text-muted-foreground"],
  MANUAL: ["✎", "수동", "bg-[var(--color-primary-light)] text-[var(--color-primary-hover)]"],
  UNMAPPED: ["!", "미매핑", "bg-red-500/15 text-red-600 dark:text-red-400 border border-red-500/20"],
  RUNNING: ["◔", "전송중", "bg-[var(--color-primary-light)] text-[var(--color-primary-hover)]"],
  SUCCESS: ["✓", "성공", "bg-snap/15 text-[var(--color-success-text)]"],
  FAILED: ["✕", "실패", "bg-red-500/15 text-red-600 dark:text-red-400 border border-red-500/20"],
};
// a project's ACTIVE is "in progress", not the "확정" of a frozen master version
const PROJECT_BADGE: Record<string, [string, string, string]> = {
  ACTIVE: ["●", "진행중", "bg-[var(--color-primary-light)] text-[var(--color-primary-hover)]"],
  ARCHIVED: ["▣", "보관", "border border-line text-muted-foreground"],
  DELETED: ["✕", "삭제됨", "border border-line text-muted-foreground"],
};

export function StatusBadge({ status, kind }: { status: string; kind?: "project" }) {
  const [icon, label, cls] = (kind === "project" ? PROJECT_BADGE[status] : undefined) ?? BADGE[status] ?? ["", status, "border border-line text-muted-foreground"];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full whitespace-nowrap px-2 py-0.5 text-xs font-medium ${cls}`}>
      <span aria-hidden>{icon}</span>
      {label}
    </span>
  );
}

/** A drawing title block: labelled cells in one ruled strip (design v2 signature). */
export function TitleBlock({ cells, label }: { cells: [string, React.ReactNode][]; label?: string }) {
  return (
    <dl aria-label={label} className="grid overflow-hidden rounded-[var(--radius-card)] border border-line bg-card sm:grid-flow-col sm:auto-cols-fr">
      {cells.map(([k, v], i) => (
        <div key={k} className={`px-4 py-3 ${i ? "border-t border-line sm:border-t-0 sm:border-l" : ""}`}>
          <dt className="font-mono text-[10px] tracking-wider text-muted-foreground">{k}</dt>
          <dd className="mt-0.5 text-sm font-medium text-foreground">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

// native <dialog>: focus trap + Esc for free. Render it conditionally; onClose unmounts it.
export function Modal({ title, onClose, wide, inline, children }: { title: string; onClose: () => void; wide?: boolean; inline?: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => { if (!inline) ref.current?.showModal(); }, [inline]);

  if (inline) {
    return (
      <InlinePanel title={title} onClose={onClose}>
        {children}
      </InlinePanel>
    );
  }
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby={id} className={`m-auto w-full ${wide ? "max-w-3xl" : "max-w-md"} rounded-[var(--radius-card)] border border-line bg-card p-6 text-body shadow-[var(--shadow-card)] backdrop:bg-black/40`}>
      <h2 id={id} className="mb-4 text-lg font-semibold text-foreground">
        {title}
      </h2>
      {children}
    </dialog>
  );
}

/** 12/22 점검 S7: a button for a step that can't be taken back (activate, delete, remove, apply).
 * It asks first in a Modal that names the target; 취소 is focused so Enter alone never confirms. */
export function ConfirmButton({
  label,
  title,
  message,
  confirmLabel,
  danger,
  disabled,
  className,
  onConfirm,
}: {
  label: React.ReactNode;
  title: string;
  message: React.ReactNode;
  confirmLabel: string;
  danger?: boolean;
  disabled?: boolean;
  className: string;
  onConfirm: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" disabled={disabled} onClick={() => setOpen(true)} className={className}>
        {label}
      </button>
      {open && (
        <Modal title={title} onClose={() => setOpen(false)}>
          <div className="text-sm text-body">{message}</div>
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" autoFocus onClick={() => setOpen(false)} className={btn2}>
              취소
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onConfirm();
              }}
              className={danger ? btnDanger : btnPrimary}
            >
              {confirmLabel}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

// SolidCraft dialog_column.rs 패턴: 오른쪽에서 슬라이드인하는 사이드 패널
export function InlinePanel({ title, onClose, width, children }: { title: string; onClose: () => void; width?: string; children: React.ReactNode }) {
  const id = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside
      ref={panelRef}
      role="dialog"
      aria-labelledby={id}
      className="flex h-full shrink-0 animate-[slide-in-right_150ms_ease-out] flex-col border-l border-line bg-card text-body"
      style={{ width: width ?? "320px", maxWidth: "50vw" }}
    >
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <h2 id={id} className="text-sm font-semibold text-foreground truncate">{title}</h2>
        <button type="button" onClick={onClose} className="rounded p-1 text-muted-foreground hover:bg-hover hover:text-foreground" aria-label="닫기">
          ✕
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-4">
        {children}
      </div>
    </aside>
  );
}

export type Diff = { added: number; removed: number; changed: number; layers: { layer: string; added: number; removed: number; changed: number }[] };
export function DiffSummary({ d }: { d: Diff }) {
  return (
    <div className="space-y-2 text-sm">
      <p className="text-foreground">
        추가 <b>{d.added}</b> · 삭제 <b>{d.removed}</b> · 변경 <b>{d.changed}</b>
      </p>
      {d.layers.length > 0 && (
        <table className="w-full">
          <thead>
            <tr>
              <th className={th}>레이어</th>
              <th className={th}>추가</th>
              <th className={th}>삭제</th>
              <th className={th}>변경</th>
            </tr>
          </thead>
          <tbody>
            {d.layers.map((l) => (
              <tr key={l.layer} className="border-t border-line">
                <td className={td}>{l.layer}</td>
                <td className={td}>{l.added}</td>
                <td className={td}>{l.removed}</td>
                <td className={td}>{l.changed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
