import { describe, expect, it } from "vitest";
import { parseInput, start, step, type ToolState } from "./tools";
import { areaM2, areaText, roomGeoms, wallGeoms } from "./wall";

type P = [number, number];
const ring = (g: { type: string; points?: number[][] }) => (g.points ?? []).map(([x, y]) => [Math.round(x * 1e6) / 1e6, Math.round(y * 1e6) / 1e6]);

describe("WALL by centre line (12/23 Playbook-04)", () => {
  it("an L-shaped open run is one closed outline with mitred corners", () => {
    const g = wallGeoms([[0, 0], [4000, 0], [4000, 3000]], 200, false);
    if (typeof g === "string") throw new Error(g);
    expect(g.length).toBe(1);
    expect(ring(g[0])).toEqual([[0, 100], [3900, 100], [3900, 3000], [4100, 3000], [4100, -100], [0, -100]]);
    expect(areaM2(ring(g[0]) as P[])).toBeCloseTo((4000 + 3000) * 0.2 / 1000, 6); // centre length x thickness
  });
  it("a closed run is the outer and inner faces", () => {
    const g = wallGeoms([[0, 0], [10000, 0], [10000, 8000], [0, 8000]], 200, true);
    if (typeof g === "string") throw new Error(g);
    const [a, b] = g.map((x) => areaM2(ring(x) as P[]));
    expect([a, b].sort((x, y) => x - y)).toEqual([9.8 * 7.8, 10.2 * 8.2].map((v) => expect.closeTo(v, 6)));
  });
  it("refuses a bad thickness or too few points", () => {
    expect(wallGeoms([[0, 0], [1, 0]], 0, false)).toMatch(/두께/);
    expect(wallGeoms([[0, 0]], 200, false)).toMatch(/2개/);
    expect(wallGeoms([[0, 0], [1, 0], [1, 0]], 200, true)).toMatch(/3개/);
  });
  it("drives through the command line: thickness, picks, Enter", () => {
    let s: ToolState = start("WALL", 0).state;
    const run = (txt: string) => {
      const p = parseInput(txt, s);
      if (!("ev" in p)) throw new Error(JSON.stringify(p));
      const o = step(s, p.ev, []);
      s = o.state;
      return o;
    };
    run("150");
    run("0,0");
    run("3000,0");
    const o = run("");
    expect(o.results[0].created?.length).toBe(1);
    expect(s.tool).toBe("WALL");
    expect(s.n).toBe(150);
  });
});

describe("ROOM with name and area (12/23 Playbook-04)", () => {
  it("outline, name and area text; the area text is longer than the name", () => {
    const g = roomGeoms([[0, 0], [3600, 0], [3600, 3000], [0, 3000]], "방1");
    if (typeof g === "string") throw new Error(g);
    expect(g.map((x) => x.type)).toEqual(["LWPOLYLINE", "TEXT", "TEXT"]);
    expect(g[2]).toMatchObject({ value: "A = 10.80 m²" });
    expect(areaText(10.8).length).toBeGreaterThan("주방 및 식당".length);
    expect(roomGeoms([[0, 0], [1, 0], [2, 0]], "x")).toMatch(/면적이 0/);
    expect(roomGeoms([[0, 0], [1, 0], [1, 1]], " ")).toMatch(/이름/);
  });
  it("C closes the outline, then the next input is the name even when it reads as a number", () => {
    let s: ToolState = start("ROOM", 0).state;
    const run = (txt: string) => {
      const p = parseInput(txt, s);
      if (!("ev" in p)) throw new Error(JSON.stringify(p));
      const o = step(s, p.ev, []);
      s = o.state;
      return o;
    };
    for (const t of ["0,0", "2000,0", "2000,1500", "0,1500"]) run(t);
    expect(run("C").prompt).toMatch(/실 이름/);
    const o = run("101");
    expect(o.results[0].created?.map((c) => c.geom.type)).toEqual(["LWPOLYLINE", "TEXT", "TEXT"]);
    expect(o.results[0].created?.[1].geom).toMatchObject({ value: "101" });
    expect(o.prompt).toMatch(/꼭짓점/);
  });
});
