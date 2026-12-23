import { describe, expect, it } from "vitest";
import { blank, cycleText, footprint, groupHoles, initialPlan, pickDrill, pickEndmill, planOps, programOk, simGrid, usedDiameters, type CamTool, type Recognized } from "./camQuick";
import type { MeshFace, MeshJson } from "./mesh";

const tool = (tool_code: string, tool_type: string, diameter_mm: number): CamTool => ({ tool_code, tool_type, diameter_mm, spindle_rpm: 1000, feed_xy_mm_min: 300 });
const TOOLS = [tool("T01", "ENDMILL_FLAT", 10), tool("T02", "ENDMILL_FLAT", 6), tool("T03", "DRILL", 8), tool("T90", "LASER_NOZZLE", 0.2)];
const hole = (x: number, y: number, d: number, depth: number, z = 20) => ({ x, y, diameter_mm: d, depth_mm: depth, z_top: z, through: false });
const REC: Recognized = {
  z_min: 0,
  z_max: 20,
  holes: [hole(10, 10, 8, 12), hole(50, 10, 8, 15), hole(30, 30, 5, 10)],
  pockets: [{ loop: [[20, 20], [40, 20], [40, 40], [20, 40]], depth_mm: 5, z_top: 20, area_mm2: 400 }],
};
const BOX = { min: [0, 0, 0] as [number, number, number], max: [60, 50, 20] as [number, number, number] };

describe("groupHoles", () => {
  it("drills same diameter and top together to the deepest hole, small first", () => {
    const g = groupHoles(REC.holes);
    expect(g.length).toBe(2);
    expect(g[0].diameter_mm).toBe(5);
    expect(g[1].points).toEqual([[10, 10], [50, 10]]);
    expect(g[1].depth_mm).toBe(15);
  });
});

describe("tool picks", () => {
  it("finds the matching drill and flags a missing size", () => {
    expect(pickDrill(TOOLS, 8)).toEqual({ tool: TOOLS[2], exact: true });
    expect(pickDrill(TOOLS, 5).exact).toBe(false);
    expect(pickDrill([TOOLS[0]], 5).tool).toBe(null);
  });
  it("takes the smallest end mill for pockets", () => {
    expect(pickEndmill(TOOLS)?.tool_code).toBe("T02");
    expect(pickEndmill([TOOLS[2]])).toBe(null);
  });
});

describe("planOps", () => {
  it("leaves holes without a fitting drill off, then drills, pockets and profiles in order", () => {
    const plan = initialPlan(REC, TOOLS);
    expect(plan.holes.map((h) => h.on)).toEqual([false, true]);
    expect(planOps(plan, REC, BOX).map((o) => `${o.op_type}:${o.tool_code}`)).toEqual(["DRILL:T03", "POCKET:T02"]);
    plan.outline.on = true;
    const ops = planOps(plan, REC, BOX);
    expect(ops[2].op_type).toBe("CONTOUR");
    expect(ops[2].params).toEqual({ loops: [[[0, 0], [60, 0], [60, 50], [0, 50]]], depth_mm: 20, top_z: 20, side: "OUTSIDE" });
    expect(ops[0].params).toEqual({ points: [[10, 10], [50, 10]], depth_mm: 15, top_z: 20 });
  });
  it("makes nothing when nothing is chosen", () => {
    const plan = initialPlan({ ...REC, holes: [], pockets: [] }, TOOLS);
    expect(planOps(plan, REC, BOX).length).toBe(0);
  });
});

describe("text helpers", () => {
  it("reads cycle time and checks program names like the server", () => {
    expect(cycleText(65.4)).toBe("1분 05초");
    expect(cycleText(42)).toBe("42초");
    expect(programOk("O0001")).toBe(true);
    expect(programOk("O 1")).toBe(false);
    expect(programOk("")).toBe(false);
  });
});

// An L-shaped bottom (two squares side by side, one above) at z = 0, plus a top face that is ignored.
const quad = (pts: [number, number][], z: number, nz: number): MeshFace => ({
  face_index: 0,
  positions: pts.flatMap(([x, y]) => [x, y, z]),
  normals: pts.flatMap(() => [0, 0, nz]),
  indices: pts.length === 4 ? [0, 1, 2, 0, 2, 3] : [],
});
const lBottom: MeshFace = {
  face_index: 1,
  // squares (0,0)-(10,10), (10,0)-(20,10), (0,10)-(10,20), with shared corners repeated per square
  positions: [0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0, 10, 0, 0, 20, 0, 0, 20, 10, 0, 10, 10, 0, 0, 10, 0, 10, 10, 0, 10, 20, 0, 0, 20, 0],
  normals: Array.from({ length: 12 }, () => [0, 0, -1]).flat(),
  indices: [0, 2, 1, 0, 3, 2, 4, 6, 5, 4, 7, 6, 8, 10, 9, 8, 11, 10],
};
const MESH: MeshJson = { faces: [lBottom, quad([[0, 0], [20, 0], [20, 20], [0, 20]], 5, 1)], triangle_count: 8, bbox: { min: [0, 0, 0], max: [20, 20, 5] } };
const area = (l: [number, number][]) => l.reduce((a, [x, y], i) => a + x * l[(i + 1) % l.length][1] - l[(i + 1) % l.length][0] * y, 0) / 2;

describe("footprint", () => {
  it("traces the outer loop of the flat bottom face, counter-clockwise", () => {
    const loop = footprint(MESH)!;
    expect(area(loop)).toBe(300);
    expect(loop.length).toBe(8);
  });
  it("gives null when nothing faces down at the bottom", () => {
    expect(footprint({ ...MESH, faces: [MESH.faces[1]] })).toBe(null);
  });
  it("feeds the outside profile instead of the box", () => {
    const plan = initialPlan(REC, TOOLS);
    plan.outline.on = true;
    const loop = footprint(MESH)!;
    const ops = planOps(plan, REC, BOX, loop);
    expect((ops[2].params as { loops: unknown[] }).loops[0]).toBe(loop);
  });
});

describe("simulation inputs", () => {
  it("uses the body box as stock, a grid of at most about 40 000 cells and the tools in use", () => {
    expect(blank(BOX)).toEqual([0, 0, 0, 60, 50, 20]);
    expect(simGrid(BOX)).toBe(0.5);
    const big = { min: [0, 0, 0] as [number, number, number], max: [1000, 800, 50] as [number, number, number] };
    expect(simGrid(big)).toBe(4.5);
    const plan = initialPlan(REC, TOOLS);
    expect(usedDiameters(planOps(plan, REC, BOX), TOOLS)).toEqual([6, 8]);
  });
});
