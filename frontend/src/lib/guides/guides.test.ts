import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DATASETS, datasetText } from "./datasets";
import { manualTopics } from "./manual";
import { playbooks } from "./playbooks";
import type { DatasetId, ScreenLink } from "./types";

const SRC = fileURLToPath(new URL("../../", import.meta.url));
const APP = join(SRC, "app");
const SAMPLES = fileURLToPath(new URL("../../../../docs/samples/", import.meta.url));

/** src/app/**\/page.tsx → "/projects/[projectId]" */
function routes(dir = APP): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return routes(p);
    if (name !== "page.tsx") return [];
    const r = relative(APP, dir).split(sep).join("/");
    return [r ? `/${r}` : "/"];
  });
}

const ROUTES = routes();
const matches = (route: string, to: string) =>
  new RegExp(`^${route.replace(/\[[^\]]+\]/g, "[^/]+")}$`).test(to.split(/[?#]/)[0].replace(/(.)\/$/, "$1"));

const allPaths: { owner: string; path: ScreenLink[] }[] = [
  ...manualTopics.map((t) => ({ owner: `manual:${t.id}`, path: t.path })),
  ...playbooks.flatMap((pb) => pb.chapters.flatMap((c) => c.scenarios.map((s) => ({ owner: s.id, path: s.path })))),
];
const scenarios = playbooks.flatMap((pb) => pb.chapters.flatMap((c) => c.scenarios));

describe("guide registries", () => {
  it("finds the app's routes", () => {
    expect(ROUTES).toEqual(expect.arrayContaining(["/", "/projects", "/manual", "/playbooks", "/viewer/[revisionId]"]));
  });

  it("links every menu-path step to a real screen", () => {
    for (const { owner, path } of allPaths) {
      expect(path.length, owner).toBeGreaterThan(0);
      expect(path[0].to, `${owner} starts at a menu`).toBeTruthy();
      for (const s of path.filter((x) => x.to)) {
        expect(ROUTES.some((r) => matches(r, s.to!)), `${owner}: ${s.to}`).toBe(true);
      }
    }
  });

  it("keeps ids unique across manual topics and every playbook", () => {
    const topicIds = manualTopics.map((t) => t.id);
    expect(new Set(topicIds).size).toBe(topicIds.length);
    const ids = scenarios.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    const pbIds = playbooks.map((p) => p.id);
    expect(new Set(pbIds).size).toBe(pbIds.length);
  });

  it("states the number of cases the playbook really has", () => {
    for (const pb of playbooks) {
      const n = pb.chapters.reduce((a, c) => a + c.scenarios.length, 0);
      expect(pb.summary).toContain(`${n}가지`);
    }
  });

  it("links every crosswalk screen that has a route and cites sources by https", () => {
    for (const pb of playbooks) {
      for (const r of pb.crosswalk ?? []) {
        if (r.screen.to) expect(ROUTES.some((x) => matches(x, r.screen.to!)), `${pb.id}: ${r.task}`).toBe(true);
        expect(r.autocad && r.fusion && r.nx && r.solidworks && r.use, r.task).toBeTruthy();
      }
      for (const src of pb.sources) if (src.url) expect(src.url.startsWith("https://"), src.title).toBe(true);
    }
  });

  it("keeps the manual to screens and the playbook to cases", () => {
    for (const t of manualTopics) expect(t.steps.length && t.terms.length && t.knowledge.length, t.id).toBeTruthy();
    for (const s of scenarios) expect(s.check && s.meaning && s.decision && s.tips.length, s.id).toBeTruthy();
  });
});

describe("sample datasets", () => {
  it("only references datasets that exist", () => {
    for (const s of scenarios) for (const d of s.datasets) expect(DATASETS[d], `${s.id}: ${d}`).toBeTruthy();
  });


  it.each(Object.keys(DATASETS) as DatasetId[])("%s is the same file as docs/samples", async (id) => {
    const text = await datasetText(id);
    if (DATASETS[id].mime) return expect(text).toBe(readFileSync(join(SAMPLES, DATASETS[id].fileName)).toString("base64"));
    // a Windows checkout may turn the repo file into CRLF; the content must still match
    expect(text).toBe(readFileSync(join(SAMPLES, DATASETS[id].fileName), "utf8").replace(/\r\n/g, "\n"));
    expect(text.startsWith("  0\nSECTION")).toBe(true);
  });

  // The counts quoted under "확인 기준" come from the drawing itself, not from memory.
  function count(text: string) {
    const lines = text.split("\n").map((l) => l.trim());
    const ents: { type: string; layer?: string; block?: string }[] = [];
    let inEntities = false;
    for (let i = 0; i + 1 < lines.length; i += 2) {
      const [code, value] = [lines[i], lines[i + 1]];
      if (code === "2" && lines[i - 1] === "SECTION") inEntities = value === "ENTITIES";
      if (!inEntities) continue;
      if (code === "0") ents.push({ type: value });
      else if (code === "8" && ents.length) ents[ents.length - 1].layer ??= value;
      else if (code === "2" && ents.length) ents[ents.length - 1].block ??= value;
    }
    const n = (type: string, layer: string, block = "") =>
      ents.filter((e) => e.type === type && e.layer === layer && (e.block ?? "").includes(block)).length;
    return {
      rooms: n("TEXT", "A-ANNO-TEXT"),
      doors: n("INSERT", "A-DOOR"),
      windows: n("INSERT", "A-WIND"),
      leds: n("INSERT", "E-LTNG", "LED_PANEL"),
      fcus: n("INSERT", "M-HVAC"),
    };
  }
  const check = (id: string) => scenarios.find((s) => s.id === id)!.check;

  it("C-1 quotes the apartment's rooms, doors and windows", async () => {
    const c = count(await datasetText("apartment84"));
    expect(c).toMatchObject({ rooms: 8, doors: 6, windows: 3 });
    expect(check("C-1")).toContain(`실 이름 ${c.rooms}개`);
    expect(check("C-1")).toContain(`문 블록 ${c.doors}개`);
    expect(check("C-1")).toContain(`창 블록 ${c.windows}개`);
  });

  it("C-2 quotes the office's rooms, doors, windows, lights and HVAC", async () => {
    const c = count(await datasetText("office150"));
    expect(c).toMatchObject({ rooms: 6, doors: 5, windows: 2, leds: 4, fcus: 2 });
    expect(check("C-2")).toContain(`실 이름 ${c.rooms}개`);
    expect(check("C-2")).toContain(`문 블록 ${c.doors}개`);
    expect(check("C-2")).toContain(`창 블록 ${c.windows}개`);
    expect(check("C-2")).toContain(`LED 조명 ${c.leds}개`);
    expect(check("C-2")).toContain(`천장형 냉난방기 ${c.fcus}대`);
  });
});

describe("app shell", () => {
  it("shows the playbook and manual as two separate top menus", () => {
    const shell = readFileSync(join(SRC, "components/shell/AppShell.tsx"), "utf8");
    expect(shell).toContain('["/playbooks", "플레이북"]');
    expect(shell).toContain('["/manual", "사용설명서"]');
  });
});
