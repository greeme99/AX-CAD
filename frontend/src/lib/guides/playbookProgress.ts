// Playbook progress (12/28): which steps of which case the reader has ticked, kept in this browser.
// A case is done when every step and its "확인 기준" check are ticked. Pure functions here; the page's
// hook (components/guides/usePlaybookProgress) only loads, saves and shares them between tabs.
import type { Playbook, PlaybookChapter, PlaybookScenario } from "./types";

/** case id → ticked items: step indexes 0..n-1, and n for the "확인 기준" check */
export type Progress = Record<string, number[]>;
export type CaseStatus = "todo" | "doing" | "done";
export type Tally = { done: number; total: number; ticked: number; items: number };

export const STORAGE_KEY = "axcad.playbook.progress.v1";

/** Items in a case: its steps plus the check against "확인 기준". */
export const itemCount = (s: PlaybookScenario) => s.steps.length + 1;
/** The index of the "확인 기준" item. */
export const checkIndex = (s: PlaybookScenario) => s.steps.length;

export function ticked(p: Progress, s: PlaybookScenario): number[] {
  const n = itemCount(s);
  return [...new Set(p[s.id] ?? [])].filter((i) => Number.isInteger(i) && i >= 0 && i < n);
}

export function caseStatus(p: Progress, s: PlaybookScenario): CaseStatus {
  const t = ticked(p, s).length;
  return t === 0 ? "todo" : t === itemCount(s) ? "done" : "doing";
}

export function toggle(p: Progress, s: PlaybookScenario, i: number): Progress {
  const cur = ticked(p, s);
  const next = cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i].sort((a, b) => a - b);
  const out = { ...p };
  if (next.length) out[s.id] = next;
  else delete out[s.id];
  return out;
}

/** Tick or clear every item of a case at once. */
export function setAll(p: Progress, s: PlaybookScenario, on: boolean): Progress {
  const out = { ...p };
  if (on) out[s.id] = Array.from({ length: itemCount(s) }, (_, i) => i);
  else delete out[s.id];
  return out;
}

export function tally(p: Progress, cases: PlaybookScenario[]): Tally {
  return cases.reduce<Tally>(
    (a, s) => ({
      done: a.done + (caseStatus(p, s) === "done" ? 1 : 0),
      total: a.total + 1,
      ticked: a.ticked + ticked(p, s).length,
      items: a.items + itemCount(s),
    }),
    { done: 0, total: 0, ticked: 0, items: 0 },
  );
}

export const chapterTally = (p: Progress, c: PlaybookChapter) => tally(p, c.scenarios);
export const playbookTally = (p: Progress, pb: Playbook) => tally(p, pb.chapters.flatMap((c) => c.scenarios));

/** Percent of ticked items, rounded down so 100 means really finished. */
export const percent = (t: Tally) => (t.items ? Math.floor((t.ticked / t.items) * 100) : 0);

/** Where to carry on: the first case in progress, else the first not started; null when all are done. */
export function nextCase(p: Progress, pb: Playbook): PlaybookScenario | null {
  const all = pb.chapters.flatMap((c) => c.scenarios);
  return all.find((s) => caseStatus(p, s) === "doing") ?? all.find((s) => caseStatus(p, s) === "todo") ?? null;
}

/** Clear one playbook's cases, leaving the others' progress. */
export function resetPlaybook(p: Progress, pb: Playbook): Progress {
  const out = { ...p };
  for (const c of pb.chapters) for (const s of c.scenarios) delete out[s.id];
  return out;
}

/** Read what was saved; anything malformed counts as nothing ticked. */
export function parseProgress(raw: string | null): Progress {
  if (!raw) return {};
  try {
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: Progress = {};
    for (const [k, xs] of Object.entries(v as Record<string, unknown>)) {
      if (Array.isArray(xs)) out[k] = xs.filter((x): x is number => Number.isInteger(x));
    }
    return out;
  } catch {
    return {};
  }
}

export const STATUS_LABEL: Record<CaseStatus, string> = { todo: "시작 전", doing: "진행 중", done: "완료" };

/** The cases whose ticks differ between two records, as the server takes them: an empty list clears a case. */
export function changedCases(prev: Progress, next: Progress): Progress {
  const out: Progress = {};
  for (const id of new Set([...Object.keys(prev), ...Object.keys(next)])) {
    const a = [...new Set(prev[id] ?? [])].sort((x, y) => x - y);
    const b = [...new Set(next[id] ?? [])].sort((x, y) => x - y);
    if (a.join() !== b.join()) out[id] = b;
  }
  return out;
}

/** Ticks from both records (used once, to bring what a browser kept on its own into the account). */
export function mergeProgress(a: Progress, b: Progress): Progress {
  const out: Progress = { ...a };
  for (const [id, items] of Object.entries(b)) {
    const all = [...new Set([...(a[id] ?? []), ...items])].sort((x, y) => x - y);
    if (all.length) out[id] = all;
  }
  return out;
}

/** Apply a change set (as sent to the server) to a record. */
export function applyCases(p: Progress, cases: Progress): Progress {
  const out: Progress = { ...p };
  for (const [id, items] of Object.entries(cases)) {
    if (items.length) out[id] = items;
    else delete out[id];
  }
  return out;
}

/** The playbook to carry on from the home page: the first one under way, else the first not finished. */
export function resumePlaybook(p: Progress, pbs: Playbook[]): Playbook | null {
  const pct = (pb: Playbook) => percent(playbookTally(p, pb));
  return pbs.find((pb) => pct(pb) > 0 && pct(pb) < 100) ?? pbs.find((pb) => pct(pb) < 100) ?? null;
}
