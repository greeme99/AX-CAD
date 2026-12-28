"use client";

import { btn2, ConfirmButton } from "@/components/ui";
import {
  caseStatus,
  chapterTally,
  checkIndex,
  nextCase,
  percent,
  playbookTally,
  resetPlaybook,
  setAll,
  STATUS_LABEL,
  toggle,
  ticked,
  type CaseStatus,
  type Progress,
  type Tally,
} from "@/lib/guides/playbookProgress";
import type { Playbook, PlaybookChapter, PlaybookScenario } from "@/lib/guides/types";
import type { ProgressSync } from "./usePlaybookProgress";

type Update = (f: (p: Progress) => Progress) => void;

// Progress on the playbooks page (12/28): a board per playbook (진도표), a flow per chapter (흐름도)
// and a checklist per case. Status is never colour alone: each mark also has a symbol and a word.
const MARK: Record<CaseStatus, string> = { todo: "○", doing: "◐", done: "●" };
const TONE: Record<CaseStatus, string> = {
  todo: "border-line text-muted-foreground",
  doing: "border-[var(--color-warning-text)] text-[var(--color-warning-text)]",
  done: "border-[var(--color-success-text)] text-[var(--color-success-text)]",
};

export function ProgressBar({ t, label }: { t: Tally; label: string }) {
  const pct = percent(t);
  return (
    <div className="flex items-center gap-2">
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-valuetext={`${pct}% · 사례 ${t.done}/${t.total} 완료`}
        className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--color-bg-subtle)]"
      >
        <div
          className={`h-full rounded-full transition-[width] duration-300 ${pct === 100 ? "bg-[var(--color-success-text)]" : "bg-[var(--color-primary)]"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="w-10 shrink-0 text-right font-mono text-xs text-muted-foreground">{pct}%</span>
    </div>
  );
}

export function StatusBadge({ status, children }: { status: CaseStatus; children?: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${TONE[status]}`}>
      <span aria-hidden="true">{MARK[status]}</span>
      {children ?? STATUS_LABEL[status]}
    </span>
  );
}

/** 진도표: the playbook's progress, a row per chapter with its cases, and where to carry on. */
export function ProgressBoard({ pb, p, update, sync }: { pb: Playbook; p: Progress; update: Update; sync: ProgressSync }) {
  const all = playbookTally(p, pb);
  const next = nextCase(p, pb);
  return (
    <section aria-labelledby={`${pb.id}-board`} className="space-y-3 rounded-lg border border-line bg-[var(--color-bg-subtle)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`${pb.id}-board`} className="text-sm font-semibold text-foreground">
          진도표 <span className="font-normal text-muted-foreground">· 사례 {all.done}/{all.total} 완료, 단계 {all.ticked}/{all.items}</span>
        </h3>
        <div className="flex flex-wrap gap-2">
          {next ? (
            <a href={`#${next.id}`} className={btn2}>
              {all.ticked ? "이어서 하기" : "처음부터 시작"}: {next.id} →
            </a>
          ) : (
            <StatusBadge status="done">모든 사례 완료</StatusBadge>
          )}
          <ConfirmButton
            label="진도 초기화"
            title={`${pb.code} 진도 초기화`}
            message={`${pb.code}에서 체크한 단계를 모두 지웁니다. 이 계정으로 연 다른 PC에서도 지워지고, 다른 플레이북의 진도는 그대로입니다.`}
            confirmLabel="초기화"
            danger
            disabled={all.ticked === 0}
            className={btn2}
            onConfirm={() => update((cur) => resetPlaybook(cur, pb))}
          />
        </div>
      </div>
      <ProgressBar t={all} label={`${pb.code} 전체 진도`} />
      <table className="w-full text-left text-sm">
        <caption className="sr-only">{pb.code} 장별 진도</caption>
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="py-1 pr-2 font-medium">장</th>
            <th scope="col" className="py-1 pr-2 font-medium">사례</th>
            <th scope="col" className="hidden w-40 py-1 font-medium sm:table-cell">진도</th>
          </tr>
        </thead>
        <tbody>
          {pb.chapters.map((c) => {
            const t = chapterTally(p, c);
            return (
              <tr key={c.id} className="border-t border-line align-middle">
                <th scope="row" className="py-1.5 pr-2 font-normal">
                  <a href={`#${pb.id}-${c.id}`} className="text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                    {c.title}
                  </a>
                  <span className="ml-1 text-xs text-muted-foreground">
                    {t.done}/{t.total}
                  </span>
                </th>
                <td className="py-1.5 pr-2">
                  <CaseChips cases={c.scenarios} p={p} />
                </td>
                <td className="hidden py-1.5 sm:table-cell">
                  <ProgressBar t={t} label={`${c.title} 진도`} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="text-xs text-muted-foreground" data-sync={sync}>
        {sync === "account"
          ? "진도는 로그인한 계정에 저장됩니다. 다른 PC나 브라우저에서 같은 계정으로 열어도 이어집니다."
          : sync === "local"
            ? "서버에 연결되지 않아 진도를 이 브라우저에만 저장하고 있습니다. 다시 연결되면 계정으로 옮깁니다."
            : "진도를 불러오는 중..."}
      </p>
    </section>
  );
}

/** Case numbers as links, each marked with its status (symbol, colour and a title). */
export function CaseChips({ cases, p }: { cases: PlaybookScenario[]; p: Progress }) {
  return (
    <span className="flex flex-wrap gap-1">
      {cases.map((s) => {
        const st = caseStatus(p, s);
        return (
          <a
            key={s.id}
            href={`#${s.id}`}
            title={`${s.id} ${STATUS_LABEL[st]}`}
            data-status={st}
            className={`inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 font-mono text-xs hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring ${TONE[st]}`}
          >
            <span aria-hidden="true">{MARK[st]}</span>
            {s.id}
          </a>
        );
      })}
    </span>
  );
}

/** 흐름도: the chapter's cases in order, each a step of the flow with its question and status. */
export function ChapterFlow({ c, p }: { c: PlaybookChapter; p: Progress }) {
  return (
    <ol aria-label={`${c.title} 흐름`} className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-stretch">
      {c.scenarios.map((s, i) => {
        const st = caseStatus(p, s);
        const t = ticked(p, s).length;
        return (
          <li key={s.id} className="flex items-center gap-1 sm:max-w-[16rem] sm:flex-1">
            {i > 0 && (
              <span aria-hidden="true" className="px-1 text-muted-foreground">
                <span className="sm:hidden">↓</span>
                <span className="hidden sm:inline">→</span>
              </span>
            )}
            <a
              href={`#${s.id}`}
              data-status={st}
              className={`flex min-w-0 flex-1 flex-col gap-0.5 rounded-lg border-2 bg-card px-2.5 py-1.5 text-xs transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring ${TONE[st]}`}
            >
              <span className="flex items-center justify-between gap-1 font-mono font-semibold">
                <span>
                  <span aria-hidden="true">{MARK[st]}</span> {s.id}
                </span>
                <span className="font-sans font-normal">
                  {STATUS_LABEL[st]} {t}/{s.steps.length + 1}
                </span>
              </span>
              <span className="line-clamp-2 text-body">{s.question}</span>
            </a>
          </li>
        );
      })}
    </ol>
  );
}

/** A case's steps as a checklist, ending with the check against "확인 기준". */
export function CaseChecklist({ s, p, update }: { s: PlaybookScenario; p: Progress; update: Update }) {
  const done = new Set(ticked(p, s));
  const ci = checkIndex(s);
  const item = (i: number, text: React.ReactNode, extra = "") => {
    const on = done.has(i);
    return (
      <li key={i} className={`flex gap-2 rounded-lg px-2 py-1.5 ${on ? "bg-[var(--color-bg-subtle)]" : ""} ${extra}`}>
        <input
          id={`${s.id}-item-${i}`}
          type="checkbox"
          checked={on}
          onChange={() => update((cur) => toggle(cur, s, i))}
          className="mt-0.5 size-4 shrink-0 accent-[var(--color-success-text)]"
        />
        <label htmlFor={`${s.id}-item-${i}`} className={`cursor-pointer text-sm ${on ? "text-muted-foreground line-through decoration-1" : "text-body"}`}>
          {text}
        </label>
      </li>
    );
  };
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-muted-foreground">따라 하기 체크리스트</p>
        <button
          type="button"
          onClick={() => update((cur) => setAll(cur, s, done.size < s.steps.length + 1))}
          className="text-xs text-[var(--color-primary)] hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        >
          {done.size < s.steps.length + 1 ? "모두 체크" : "모두 해제"}
        </button>
      </div>
      <ol aria-label={`${s.id} 체크리스트`} className="space-y-0.5">
        {s.steps.map((x, i) =>
          item(
            i,
            <>
              <span className="mr-1.5 font-mono text-xs text-muted-foreground">{i + 1}.</span>
              {x}
            </>,
          ),
        )}
        {item(
          ci,
          <>
            <span className="mr-1.5 font-semibold text-foreground">확인 기준</span>
            {s.check}
          </>,
          "border border-dashed border-[var(--color-success-text)]",
        )}
      </ol>
    </div>
  );
}
