import { describe, expect, it } from "vitest";
import {
  caseStatus,
  chapterTally,
  applyCases,
  changedCases,
  checkIndex,
  itemCount,
  mergeProgress,
  nextCase,
  parseProgress,
  percent,
  playbookTally,
  resetPlaybook,
  resumePlaybook,
  setAll,
  toggle,
} from "./playbookProgress";
import { playbooks } from "./playbooks";

const pb4 = playbooks.find((p) => p.id === "playbook-04")!;
const t1 = pb4.chapters[0].scenarios[0];
const t2 = pb4.chapters[0].scenarios[1];

describe("playbook progress", () => {
  it("counts a case's steps plus its 확인 기준 check", () => {
    expect(itemCount(t1)).toBe(t1.steps.length + 1);
    expect(checkIndex(t1)).toBe(t1.steps.length);
  });

  it("moves a case from 시작 전 through 진행 중 to 완료 as items are ticked", () => {
    let p = {};
    expect(caseStatus(p, t1)).toBe("todo");
    p = toggle(p, t1, 0);
    expect(caseStatus(p, t1)).toBe("doing");
    for (let i = 1; i < itemCount(t1); i++) p = toggle(p, t1, i);
    expect(caseStatus(p, t1)).toBe("done");
    p = toggle(p, t1, checkIndex(t1)); // the result not checked yet: not done
    expect(caseStatus(p, t1)).toBe("doing");
    p = setAll(p, t1, false);
    expect(p).toEqual({});
  });

  it("tallies a chapter and a playbook, and points to where to carry on", () => {
    let p = setAll({}, t1, true);
    p = toggle(p, t2, 0);
    const c = chapterTally(p, pb4.chapters[0]);
    expect(c).toMatchObject({ done: 1, total: pb4.chapters[0].scenarios.length, ticked: itemCount(t1) + 1 });
    const all = playbookTally(p, pb4);
    expect(all.total).toBe(9);
    expect(percent(all)).toBe(Math.floor((all.ticked / all.items) * 100));
    expect(nextCase(p, pb4)?.id).toBe("T-2"); // in progress first
    expect(nextCase({}, pb4)?.id).toBe("T-1");
    const finished = pb4.chapters.flatMap((x) => x.scenarios).reduce((acc, s) => setAll(acc, s, true), {});
    expect(nextCase(finished, pb4)).toBeNull();
    expect(percent(playbookTally(finished, pb4))).toBe(100);
  });

  it("resets one playbook and keeps the others", () => {
    const q1 = playbooks[0].chapters[0].scenarios[0];
    const p = setAll(setAll({}, t1, true), q1, true);
    const r = resetPlaybook(p, pb4);
    expect(r[t1.id]).toBeUndefined();
    expect(r[q1.id]).toHaveLength(itemCount(q1));
  });

  it("picks the playbook to carry on from the home page", () => {
    expect(resumePlaybook({}, playbooks)).toBe(playbooks[0]);
    expect(resumePlaybook(toggle({}, t1, 0), playbooks)).toBe(pb4);
    const all = playbooks.flatMap((pb) => pb.chapters.flatMap((c) => c.scenarios)).reduce((p, s) => setAll(p, s, true), {});
    expect(resumePlaybook(all, playbooks)).toBeNull();
  });

  it("ignores what it cannot read and items out of range", () => {
    expect(parseProgress(null)).toEqual({});
    expect(parseProgress("not json")).toEqual({});
    expect(parseProgress("[1,2]")).toEqual({});
    const p = parseProgress(JSON.stringify({ "T-1": [0, 0, 99, -1, "x", 1.5] }));
    expect(p["T-1"]).toEqual([0, 0, 99, -1]);
    expect(caseStatus(p, t1)).toBe("doing"); // 99 and -1 are not items of T-1
    expect(chapterTally(p, pb4.chapters[0]).ticked).toBe(1);
  });

  it("uses case ids that are unique across playbooks (progress is keyed by them)", () => {
    const ids = playbooks.flatMap((x) => x.chapters.flatMap((c) => c.scenarios.map((s) => s.id)));
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("playbook progress kept with the account", () => {
  it("sends only the cases that changed, an empty list clearing one", () => {
    expect(changedCases({ "T-1": [0, 1] }, { "T-1": [1, 0], "T-2": [3] })).toEqual({ "T-2": [3] });
    expect(changedCases({ "T-1": [0], "T-2": [1] }, { "T-2": [1, 2] })).toEqual({ "T-1": [], "T-2": [1, 2] });
    expect(changedCases({}, {})).toEqual({});
  });

  it("brings a browser's own ticks into the account once, keeping both", () => {
    expect(mergeProgress({ "T-1": [0], "Q-1": [2] }, { "T-1": [3, 0], "T-2": [1] })).toEqual({ "T-1": [0, 3], "Q-1": [2], "T-2": [1] });
  });

  it("applies a change set the way the server does", () => {
    expect(applyCases({ "T-1": [0], "T-2": [1] }, { "T-1": [], "T-3": [2] })).toEqual({ "T-2": [1], "T-3": [2] });
  });
});
