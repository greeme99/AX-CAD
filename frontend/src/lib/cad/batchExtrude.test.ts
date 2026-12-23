import { describe, expect, it } from "vitest";
import type { RenderEntity } from "@/components/cad/CanvasViewport";
import { batchPlan, batchRows, profileLayers } from "./batchExtrude";

const rect = (layer: string, x0: number, y0: number, x1: number, y1: number, tag: string): RenderEntity[] =>
  [
    [[x0, y0], [x1, y0]],
    [[x1, y0], [x1, y1]],
    [[x1, y1], [x0, y1]],
    [[x0, y1], [x0, y0]],
  ].map(([a, b], i) => ({ handle: `${tag}${i}`, type: "LINE", layer, color: null, paths: [], geom: { type: "LINE", start: a, end: b } as RenderEntity["geom"] }));

const ents = [...rect("1F-WALL", 0, 0, 100, 50, "W"), ...rect("1F-WALL", 2, 2, 98, 48, "I"), ...rect("1F-DOOR", 40, -1, 50, 3, "D"), ...rect("ROOF", 0, 0, 100, 50, "R")];
const layers = ["1F-WALL", "1F-DOOR", "ROOF", "A-ANNO"];

describe("batch extrude by layer (12/23)", () => {
  it("lists the profile layers and plans each with its own outline", () => {
    expect(profileLayers(ents, new Set())).toEqual(["1F-WALL", "1F-DOOR", "ROOF"]);
    const rows = batchRows(["1F-WALL", "1F-DOOR", "ROOF"]);
    rows[0] = { ...rows[0], on: true, distance: "30" };
    rows[1] = { ...rows[1], on: true, distance: "21", cutFrom: "1F-WALL" };
    rows[2] = { ...rows[2], on: true, distance: "2", offset: "30" };
    const plan = batchPlan(rows, ents, new Set(), layers);
    expect(plan).toEqual([
      { layer: "1F-WALL", handles: ["W0", "W1", "W2", "W3", "I0", "I1", "I2", "I3"], distance: 30, offset: 0, cutFrom: null },
      { layer: "1F-DOOR", handles: ["D0", "D1", "D2", "D3"], distance: 21, offset: 0, cutFrom: "1F-WALL" },
      { layer: "ROOF", handles: ["R0", "R1", "R2", "R3"], distance: 2, offset: 30, cutFrom: null },
    ]);
  });
  it("names what is wrong", () => {
    const rows = batchRows(["1F-WALL", "1F-DOOR"]);
    expect(batchPlan(rows, ents, new Set(), layers)).toMatch(/하나 이상/);
    expect(batchPlan([{ ...rows[0], on: true, distance: "0" }], ents, new Set(), layers)).toMatch(/거리/);
    expect(batchPlan([{ ...rows[1], on: true, distance: "5", cutFrom: "1F-WALL" }], ents, new Set(), layers)).toMatch(/먼저 만드는/);
    expect(batchPlan([{ layer: "A-ANNO", on: true, distance: "5", offset: "0", cutFrom: "" }], ents, new Set(), layers)).toMatch(/닫힌 외곽/);
  });
});
