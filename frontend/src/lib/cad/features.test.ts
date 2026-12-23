import { describe, expect, it } from "vitest";
import { atBar, type SurfDraft, rampColors, SURF_DEFAULT, surfParams, axisLine, createBody, massKg, pickWhat, rollbackBar, booleanCandidates, failedDependent, featureName, MACH_DEFAULT, machDraftOf, machiningParams, PAD_DEFAULT, padDraftOf, padParams, holeDraftFromCopilot, SHEET_DEFAULT, sheetBaseParams, sheetFlangeParams, sheetSides, SHEET_CUT_DEFAULT, sheetCutParams, sheetConvertParams, type SheetInfo, PRIM_DEFAULT, primDraftOf, primitiveParams, gearDims, revolveParams, holeText, pitches, type Feature, type MachDraft, type MachParams, type Sig } from "./features";

const ok = { px: "0", py: "0", dx: "0", dy: "1", angle: "360" };

describe("revolveParams", () => {
  it("parses a valid axis", () => {
    expect(revolveParams(ok)).toEqual({ axis_point: [0, 0], axis_dir: [0, 1], angle_deg: 360 });
  });
  it.each([
    [{ dx: "0", dy: "0" }, "(0, 0)"],
    [{ px: "" }, "숫자"],
    [{ py: "abc" }, "숫자"],
    [{ angle: "0" }, "각도"],
    [{ angle: "361" }, "각도"],
  ])("rejects %o", (patch, msg) => {
    expect(revolveParams({ ...ok, ...patch })).toContain(msg);
  });
});

describe("axisLine", () => {
  const ext = { min: [0, 0] as [number, number], max: [40, 30] as [number, number] };
  it("passes through the point along the direction, beyond the extents", () => {
    const [a, b] = axisLine({ ...ok, px: "10" }, ext);
    expect(a[0]).toBeCloseTo(10);
    expect(b[0]).toBeCloseTo(10);
    expect(a[1]).toBeLessThan(0);
    expect(b[1]).toBeGreaterThan(30);
  });
  it("is empty for a zero or invalid direction", () => {
    expect(axisLine({ ...ok, dy: "0" }, ext)).toEqual([]);
    expect(axisLine({ ...ok, px: "x" }, ext)).toEqual([]);
  });
});

const base = { status: "OK" as const, error_code: null, metrics: null, created_at: "", updated_at: "", inputs: [] as number[], suppressed: false };
const ext = (id: number, seq: number, visible = true): Feature => ({ ...base, feature_id: id, seq, visible, feature_type: "EXTRUDE", params: { source_revision_id: "a".repeat(32), handles: ["1"], distance: 1, direction: "+Z" } });
const cut: Feature = { ...base, feature_id: 3, seq: 3, visible: true, inputs: [1, 2], feature_type: "BOOLEAN", params: { op: "CUT", target_feature_id: 1, tool_feature_id: 2 } };

describe("booleanCandidates", () => {
  const all = [ext(1, 1, false), ext(2, 2, false), cut, ext(4, 4), { ...ext(5, 5), status: "ERROR" as const }];
  it("new BOOLEAN: visible, built features only", () => {
    expect(booleanCandidates(all).map((f) => f.feature_id)).toEqual([3, 4]);
  });
  it("editing a BOOLEAN: its own inputs stay, later features and itself excluded", () => {
    expect(booleanCandidates(all, cut).map((f) => f.feature_id)).toEqual([1, 2]);
  });
});

describe("names and errors", () => {
  it("names by type/op and seq", () => {
    expect(featureName(ext(1, 1))).toBe("Extrude001");
    expect(featureName(cut)).toBe("Cut003");
  });
  it("reads the failed dependent id", () => {
    expect(failedDependent({ feature_id: 7 })).toBe(7);
    expect(failedDependent(undefined)).toBeNull();
    expect(failedDependent({ feature_id: "7" })).toBeNull();
  });
});


describe("machining params (Track 5-3)", () => {
  const d = (o: Partial<MachDraft>): MachDraft => ({ ...MACH_DEFAULT, target: "7", ...o });
  it("each kind builds its API params", () => {
    expect(machiningParams(d({ kind: "FILLET", size: "2" }))).toEqual({ target_feature_id: 7, radius: 2, edges: "VERTICAL" });
    expect(machiningParams(d({ kind: "HOLE", holeBy: "DIAMETER", size: "6", positions: "10,10; 30, 20", depth: "" }))).toEqual({ target_feature_id: 7, positions: [[10, 10], [30, 20]], diameter: 6, depth: null });
    expect(machiningParams(d({ kind: "PATTERN", patKind: "POLAR", copies: "4", center: "0,0", angle: "360" }))).toMatchObject({ kind: "POLAR", copies: 4, center: [0, 0] });
    expect(machiningParams(d({ kind: "MIRROR", plane: "ZX", offset: "-5" }))).toEqual({ target_feature_id: 7, plane: "ZX", offset: -5 });
    expect(machiningParams(d({ kind: "SHELL", size: "1", openFace: "BOTTOM" }))).toEqual({ target_feature_id: 7, thickness: 1, open_face: "BOTTOM", outward: false, join: "ARC" });
  });
  it("rejects bad input in Korean", () => {
    expect(machiningParams(d({ target: "" }))).toContain("대상");
    expect(machiningParams(d({ kind: "HOLE", positions: "10;20" }))).toContain("x,y");
    expect(machiningParams(d({ kind: "PATTERN", copies: "1" }))).toContain("2~100");
    expect(machiningParams(d({ kind: "PATTERN", step: "0,0,0" }))).toContain("0이 아닌");
    expect(machiningParams(d({ kind: "CHAMFER", size: "-1" }))).toContain("0보다");
  });
  it("draft round-trips a stored feature", () => {
    const p = { target_feature_id: 3, positions: [[1, 2]] as [number, number][], diameter: 5, depth: 4 };
    expect(machiningParams(machDraftOf("HOLE", p))).toEqual(p);
  });
});

describe("picked edges and the hole wizard (Track 8 P2-4)", () => {
  const d = (o: Partial<MachDraft>): MachDraft => ({ ...MACH_DEFAULT, target: "7", ...o });
  const edge: Sig = { kind: "LINE", mid: [40, 30, 5], length: 10, dir: [0, 0, 1] };
  it("fillet, thickness and draft take picked refs", () => {
    expect(machiningParams(d({ kind: "FILLET", edgeSrc: "EDGES", refs: [edge] }))).toEqual({ target_feature_id: 7, radius: 2, edge_refs: [edge] });
    expect(machiningParams(d({ kind: "CHAMFER", edgeSrc: "FACES" }))).toMatch(/면을/);
    expect(machiningParams(d({ kind: "SHELL", size: "1", faceSrc: "FACES", refs: [edge] }))).toMatchObject({ open_face: "NONE", face_refs: [edge] });
    expect(machiningParams(d({ kind: "DRAFT", angle: "3", faceSrc: "FACES", refs: [] }))).toMatch(/옆면/);
    const p = machiningParams(d({ kind: "FILLET", edgeSrc: "EDGES", refs: [edge] })) as MachParams;
    expect(machDraftOf("FILLET", p)).toMatchObject({ edgeSrc: "EDGES", refs: [edge] });
  });
  it("hole wizard params round-trip", () => {
    const tap = d({ kind: "HOLE", holeSize: "M8", pitch: "1", depth: "12", threadDepth: "10", positions: "5,5" });
    const p = machiningParams(tap);
    expect(p).toEqual({ target_feature_id: 7, positions: [[5, 5]], depth: 12, spec: { size: "M8", kind: "TAPPED", pitch: 1, fit: "MEDIUM", head: "NONE", head_diameter: null, head_depth: null, thread_depth: 10 } });
    expect(machiningParams(machDraftOf("HOLE", p as MachParams))).toEqual(p);
    const cb = machiningParams(d({ kind: "HOLE", holeKind: "CLEARANCE", head: "COUNTERBORE", posBy: "SKETCH", holeSketch: "4" }));
    expect(cb).toMatchObject({ sketch_feature_id: 4, spec: { kind: "CLEARANCE", pitch: null, head: "COUNTERBORE", thread_depth: null } });
    expect(cb).not.toHaveProperty("positions");
    expect(machiningParams(d({ kind: "HOLE", posBy: "FACE" }))).toMatch(/면을/);
    expect(machiningParams(d({ kind: "HOLE", depth: "5", threadDepth: "6" }))).toMatch(/나사 깊이/);
    expect(pitches("M10")).toEqual([1.5, 1.25, 1]);
    expect(holeText({ count: 2, diameter: 6.8, depth: 10, thread: { label: "M8x1", major: 8, pitch: 1, fine: true, length: 8 }, centers: [], axis: [0, 0, -1] })).toBe("M8x1 탭 ×2");
  });
});

describe("rollback bar and measurement (Track 8 P2-5)", () => {
  const f = (feature_id: number, inputs: number[] = []) => ({ feature_id, seq: feature_id, inputs, visible: false }) as unknown as Feature;
  it("shows the model as it was at the bar", () => {
    const tree = [f(1), f(2, [1]), f(3, [2])]; // box -> fillet -> hole
    expect(atBar(tree, 1).map((x) => [x.feature_id, x.visible])).toEqual([[1, true]]);
    expect(atBar(tree, 2).map((x) => x.visible)).toEqual([false, true]);
    expect(atBar(tree, null)).toBe(tree);
  });
  it("sends new features after the bar", () => {
    expect(createBody("HOLE", {})).toEqual({ feature_type: "HOLE", params: {} });
    rollbackBar.seq = 2;
    expect(createBody("HOLE", {})).toMatchObject({ insert_after: 2 });
    rollbackBar.seq = null;
  });
  it("tells picks apart and weighs a body", () => {
    expect(pickWhat({ kind: "PLANE", mid: [0, 0, 0], area: 3 })).toBe("FACE");
    expect(pickWhat({ kind: "LINE", mid: [0, 0, 0], length: 3 })).toBe("EDGE");
    expect(massKg(12000, 7.85)).toBeCloseTo(0.0942);
  });
});

describe("pad / pocket / primitive forms (Track 8 P2-2)", () => {
  it("builds each length mode and refuses missing values", () => {
    expect(padParams({ ...PAD_DEFAULT, mode: "SYMMETRIC", distance: "8" })).toEqual({ mode: "SYMMETRIC", direction: "+Z", taper_deg: 0, distance: 8, distance2: null, up_to: null });
    expect(padParams({ ...PAD_DEFAULT, mode: "TWO_SIDED", distance: "8", distance2: "" })).toMatch(/두 번째/);
    expect(padParams({ ...PAD_DEFAULT, mode: "UP_TO_FACE" })).toMatch(/면/);
    const up = { origin: [0, 0, 9], normal: [0, 0, 1] } as const;
    expect(padParams({ ...PAD_DEFAULT, mode: "UP_TO_FACE", upTo: { origin: [...up.origin], normal: [...up.normal] } })).toMatchObject({ distance: null, up_to: up });
    expect(padParams({ ...PAD_DEFAULT, mode: "THROUGH_ALL", direction: "-Z" })).toMatchObject({ mode: "THROUGH_ALL", distance: null });
    expect(padParams({ ...PAD_DEFAULT, taper: "75" })).toMatch(/테이퍼/);
    // 12/23 Playbook-03: a start height stacks a 2nd floor; 0 or blank is not sent
    expect(padParams({ ...PAD_DEFAULT, offset: "3000" })).toMatchObject({ offset: 3000, distance: 10 });
    expect("offset" in (padParams({ ...PAD_DEFAULT, offset: "" }) as object)).toBe(false);
    expect(padParams({ ...PAD_DEFAULT, offset: "x" })).toMatch(/시작 높이/);
    expect(padDraftOf({ direction: "+Z", offset: 200 }).offset).toBe("200");
    expect(padDraftOf({ mode: "TWO_SIDED", distance: 3, distance2: 2, direction: "-Z", taper_deg: 1.5 })).toMatchObject({ distance: "3", distance2: "2", taper: "1.5" });
  });

  it("checks primitive dimensions and names bodies by kind", () => {
    expect(primitiveParams({ ...PRIM_DEFAULT, kind: "CYLINDER", origin: "1,2,3", axis: "X" })).toEqual({ kind: "CYLINDER", origin: [1, 2, 3], axis: "X", radius: 10, height: 10 });
    expect(primitiveParams({ ...PRIM_DEFAULT, kind: "CONE", dims: { radius: "5", radius2: "0", height: "4" } })).toMatchObject({ radius2: 0 });
    expect(primitiveParams({ ...PRIM_DEFAULT, kind: "CONE", dims: { radius: "5", radius2: "5", height: "4" } })).toMatch(/원뿔/);
    expect(primitiveParams({ ...PRIM_DEFAULT, kind: "TORUS", dims: { radius: "2", radius2: "3" } })).toMatch(/관 반지름/);
    expect(primitiveParams({ ...PRIM_DEFAULT, origin: "1,2" })).toMatch(/기준점/);
    const box = { feature_id: 4, seq: 4, feature_type: "PRIMITIVE", params: { kind: "BOX", length: 1, width: 1, height: 1, origin: [0, 0, 0], axis: "Z" } } as unknown as Feature;
    expect(featureName(box)).toBe("Box004");
    expect(primDraftOf((box as Extract<Feature, { feature_type: "PRIMITIVE" }>).params).dims.length).toBe("1");
  });

  it("builds an involute spur gear (Playbook-03) and checks module, teeth and bore", () => {
    const g = { ...PRIM_DEFAULT, kind: "SPUR_GEAR" as const, axis: "X" as const, dims: { module: "2", teeth: "20", height: "10", bore: "5" } };
    expect(primitiveParams(g)).toEqual({ kind: "SPUR_GEAR", origin: [0, 0, 0], axis: "Z", module: 2, teeth: 20, height: 10, bore: 5 });
    expect(primitiveParams({ ...g, dims: { ...g.dims, bore: "0" } })).toMatchObject({ bore: 0 });
    expect(primitiveParams({ ...g, dims: { ...g.dims, teeth: "7" } })).toMatch(/잇수/);
    expect(primitiveParams({ ...g, dims: { ...g.dims, teeth: "20.5" } })).toMatch(/잇수/);
    expect(primitiveParams({ ...g, dims: { ...g.dims, module: "0.1" } })).toMatch(/모듈/);
    // root circle Ø35 → bore must stay under 17.5 − 2 = 15.5
    expect(primitiveParams({ ...g, dims: { ...g.dims, bore: "15.5" } })).toMatch(/축 구멍/);
    expect(gearDims(2, 20)).toMatchObject({ pitch: 40, tip: 44, root: 35 });
    const gear = { feature_id: 7, seq: 7, feature_type: "PRIMITIVE", params: primitiveParams(g) } as unknown as Feature;
    expect(featureName(gear)).toBe("Gear007");
    // 12/23: a turn to phase a mating gear; 0 is not sent, out of range is refused
    expect(primitiveParams({ ...g, dims: { ...g.dims, angle_deg: "4.5" } })).toMatchObject({ angle_deg: 4.5 });
    expect(primitiveParams({ ...g, dims: { ...g.dims, angle_deg: "-400" } })).toMatch(/회전각/);
    expect(primDraftOf({ kind: "SPUR_GEAR", module: 2, teeth: 40, height: 10, bore: 5, angle_deg: 4.5, origin: [60, 0, 0], axis: "Z" }).dims.angle_deg).toBe("4.5");
  });
});

describe("draft and thickness forms (Track 8 P2-3)", () => {
  it("builds draft params and refuses a zero or steep angle", () => {
    const d = { ...MACH_DEFAULT, kind: "DRAFT" as const, target: "3", angle: "5", pull: "-Z" as const, neutral: "TOP" as const };
    expect(machiningParams(d)).toEqual({ target_feature_id: 3, angle_deg: 5, pull: "-Z", neutral: "TOP" });
    expect(machiningParams({ ...d, angle: "0" })).toMatch(/구배/);
    expect(machiningParams({ ...d, angle: "50" })).toMatch(/구배/);
    expect(machDraftOf("DRAFT", { target_feature_id: 3, angle_deg: 5, pull: "-Z", neutral: "TOP" })).toMatchObject({ angle: "5", pull: "-Z", neutral: "TOP" });
  });

  it("carries the thickness options and reads old shells", () => {
    const d = { ...MACH_DEFAULT, kind: "SHELL" as const, target: "2", size: "2", openFace: "NONE" as const, outward: true, join: "INTERSECTION" as const };
    expect(machiningParams(d)).toEqual({ target_feature_id: 2, thickness: 2, open_face: "NONE", outward: true, join: "INTERSECTION" });
    expect(machDraftOf("SHELL", { target_feature_id: 2, thickness: 2, open_face: "TOP" })).toMatchObject({ openFace: "TOP", outward: false, join: "ARC" });
  });
});

describe("holeDraftFromCopilot", () => {
  it("fills the hole wizard from a Copilot proposal and stays valid", () => {
    const d = { ...MACH_DEFAULT, target: "1", ...holeDraftFromCopilot({ count: 4, size: "M8", kind: "TAPPED", depth: 15 }) };
    expect(d.positions).toBe("10,10; 30,10; 50,10; 70,10");
    expect([d.kind, d.holeBy, d.holeSize, d.holeKind, d.depth]).toEqual(["HOLE", "SPEC", "M8", "TAPPED", "15"]);
    const p = machiningParams(d);
    expect(typeof p).not.toBe("string");
    const byDia = holeDraftFromCopilot({ count: 2, diameter: 6.6 });
    expect([byDia.holeBy, byDia.size, byDia.depth]).toEqual(["DIAMETER", "6.6", ""]);
    expect(holeDraftFromCopilot({ count: 999 }).positions?.split(";")).toHaveLength(50);
    expect(holeDraftFromCopilot({}).positions).toBe("10,10");
  });
});

describe("sheet metal forms", () => {
  const edges = [{ index: 0, start: [0, 0] as [number, number], end: [100, 0] as [number, number], length: 100 }];
  it("base", () => {
    // plan §23 S1: blank R / K are left to the master data bend table (else R = T, K = 0.44 on the server)
    expect(sheetBaseParams({ ...SHEET_DEFAULT, sketch: "3" })).toEqual({ sketch_feature_id: 3, thickness: 2, bend_radius: null, k_factor: null });
    expect(sheetBaseParams({ ...SHEET_DEFAULT, sketch: "3", k: "0.4", material: "SPCC" })).toEqual({ sketch_feature_id: 3, thickness: 2, bend_radius: null, k_factor: 0.4, material_code: "SPCC" });
    expect(sheetBaseParams({ ...SHEET_DEFAULT, sketch: "3", radius: "1.5" })).toMatchObject({ bend_radius: 1.5 });
    expect(sheetBaseParams(SHEET_DEFAULT)).toContain("스케치");
    expect(sheetBaseParams({ ...SHEET_DEFAULT, sketch: "3", thickness: "0" })).toContain("두께");
    expect(sheetBaseParams({ ...SHEET_DEFAULT, sketch: "3", k: "2" })).toContain("K-factor");
  });
  it("flange", () => {
    expect(sheetFlangeParams({ ...SHEET_DEFAULT, target: "5", edge: "0", insetStart: "4" }, edges)).toEqual({ target_feature_id: 5, edge: 0, length: 20, angle: 90, up: true, inset_start: 4, inset_end: 0 });
    expect(sheetFlangeParams({ ...SHEET_DEFAULT, target: "5", edge: "3" }, edges)).toContain("변");
    expect(sheetFlangeParams({ ...SHEET_DEFAULT, target: "5", angle: "271" }, edges)).toContain("각도");
    // plan §23 S2: hem with its own radius, further bends, a flange on a flange's side
    expect(sheetFlangeParams({ ...SHEET_DEFAULT, target: "5", style: "HEM", angle: "180", length: "8", flangeRadius: "0.5" }, edges)).toMatchObject({ edge: 0, angle: 180, radius: 0.5, style: "HEM" });
    expect(sheetFlangeParams({ ...SHEET_DEFAULT, target: "5", steps: "90, d, 15\n45,U,10,1" }, edges)).toMatchObject({ steps: [{ angle: 90, up: false, length: 15 }, { angle: 45, up: true, length: 10, radius: 1 }] });
    expect(sheetFlangeParams({ ...SHEET_DEFAULT, target: "5", steps: "90, X, 15" }, edges)).toContain("추가 굽힘 1행");
    expect(sheetFlangeParams({ ...SHEET_DEFAULT, target: "5", length: "0", steps: "90, D, 15" }, edges)).toContain("직선부");
    const info = { flanges: [{ feature_id: 7, edge: 0, length: 30, angle: 90, up: true, inset_start: 0, inset_end: 0, steps: [{ angle: 90, up: false, length: 12 }] }] } as unknown as SheetInfo;
    expect(sheetSides(info).map((x) => x.key)).toEqual(["7:0:LEFT", "7:0:RIGHT", "7:1:LEFT", "7:1:RIGHT"]);
    expect(sheetFlangeParams({ ...SHEET_DEFAULT, target: "9", side: "7:1:RIGHT", insetStart: "2" }, edges, info)).toEqual({ target_feature_id: 9, parent_feature_id: 7, parent_step: 1, parent_side: "RIGHT", length: 20, angle: 90, up: true, inset_start: 2, inset_end: 0 });
    expect(sheetFlangeParams({ ...SHEET_DEFAULT, target: "9", side: "7:1:RIGHT", insetStart: "12" }, edges, info)).toContain("들여쓰기");
    expect(sheetFlangeParams({ ...SHEET_DEFAULT, target: "9", side: "8:0:LEFT" }, edges, info)).toContain("옆면");
    // S2b: reliefs, mitres, closed corners, a contour flange from its cross-section
    expect(sheetFlangeParams({ ...SHEET_DEFAULT, target: "5", insetStart: "5", reliefStart: "RECT", reliefEnd: "CORNER_ROUND", miterEnd: "1", closeStart: "4" }, edges)).toMatchObject({
      relief_start: { type: "RECT", width: 3, depth: 6 },
      relief_end: { type: "CORNER_ROUND", width: 3, depth: 6 },
      miter_end: 1,
      close_start: 4,
    });
    expect(sheetFlangeParams({ ...SHEET_DEFAULT, target: "5", reliefStart: "RECT" }, edges)).toContain("들여쓰기");
    expect(sheetFlangeParams({ ...SHEET_DEFAULT, target: "5", insetEnd: "5", reliefEnd: "ROUND", reliefWidth: "4", reliefDepth: "1" }, edges)).toContain("절반");
    expect(sheetFlangeParams({ ...SHEET_DEFAULT, target: "5", miterStart: "300" }, edges)).toContain("마이터");
    expect(sheetFlangeParams({ ...SHEET_DEFAULT, target: "9", side: "7:0:LEFT", miterStart: "1" }, edges, info)).toContain("베이스");
    expect(sheetFlangeParams({ ...SHEET_DEFAULT, target: "5", style: "CONTOUR", profile: "0, 0\n0, 20\n15, 20", steps: "ignored" }, edges)).toMatchObject({ style: "CONTOUR", profile: [[0, 0], [0, 20], [15, 20]] });
    expect(sheetFlangeParams({ ...SHEET_DEFAULT, target: "5", style: "CONTOUR", profile: "1, 0\n0, 20" }, edges)).toContain("첫 점");
    expect(sheetFlangeParams({ ...SHEET_DEFAULT, target: "5", style: "CONTOUR", profile: "0, 0\n0" }, edges)).toContain("단면 2행");
    // S3: cut and convert
    expect(sheetCutParams({ ...SHEET_CUT_DEFAULT, target: "5", sketch: "8" })).toEqual({ target_feature_id: 5, sketch_feature_id: 8 });
    expect(sheetCutParams({ ...SHEET_CUT_DEFAULT, target: "5", sketch: "8", reach: "DEPTH", depth: "4" })).toEqual({ target_feature_id: 5, sketch_feature_id: 8, depth: 4 });
    expect(sheetCutParams({ ...SHEET_CUT_DEFAULT, target: "5", sketch: "8", reach: "ALL" })).toMatchObject({ through_all: true });
    expect(sheetCutParams({ ...SHEET_CUT_DEFAULT, target: "5" })).toContain("스케치");
    expect(sheetCutParams({ ...SHEET_CUT_DEFAULT, target: "5", sketch: "8", reach: "DEPTH", depth: "0" })).toContain("깊이");
    expect(sheetConvertParams({ target: "3", thickness: "", k: "" })).toEqual({ target_feature_id: 3 });
    expect(sheetConvertParams({ target: "3", thickness: "1.6", k: "0.4" })).toEqual({ target_feature_id: 3, thickness: 1.6, k_factor: 0.4 });
    expect(sheetConvertParams({ target: "", thickness: "", k: "" })).toContain("몸체");
    expect(sheetConvertParams({ target: "3", thickness: "99", k: "" })).toContain("두께");
    expect(sheetFlangeParams({ ...SHEET_DEFAULT, target: "5", insetStart: "60", insetEnd: "40" }, edges)).toContain("들여쓰기");
  });
});

describe("sheet metal S3b/S4 params", () => {
  it("builds a form and rejects out-of-range input", async () => {
    const { sheetFormParams } = await import("./features");
    const d = { target: "3", sketch: "4", type: "LOUVER" as const, depth: "5", up: false };
    expect(sheetFormParams(d)).toEqual({ target_feature_id: 3, sketch_feature_id: 4, form_type: "LOUVER", depth: 5, up: false });
    expect(sheetFormParams({ ...d, sketch: "" })).toMatch(/스케치/);
    expect(sheetFormParams({ ...d, depth: "0" })).toMatch(/0.1~100/);
  });
  it("builds a sharp-edge conversion with an optional K", async () => {
    const { sheetSharpParams } = await import("./features");
    expect(sheetSharpParams({ target: "2", radius: "1.5", k: "" })).toEqual({ target_feature_id: 2, bend_radius: 1.5 });
    expect(sheetSharpParams({ target: "2", radius: "1.5", k: "0.4" })).toMatchObject({ k_factor: 0.4 });
    expect(sheetSharpParams({ target: "2", radius: "0", k: "" })).toMatch(/굽힘 R/);
  });
});

describe("surface form (plan §23)", () => {
  const d = { ...SURF_DEFAULT, sketch: "3", target: "5" };
  it("builds params per kind", () => {
    expect(surfParams(d)).toEqual({ sketch_feature_id: 3, distance: 10, direction: "+Z" });
    expect(surfParams({ ...d, kind: "SURF_TRIM", normal: "1,0,0", keepNegative: true })).toEqual({ target_feature_id: 5, plane_origin: [0, 0, 0], plane_normal: [1, 0, 0], keep_side: "negative" });
    expect(surfParams({ ...d, kind: "SURF_TRIM", cutter: "sketch", keepNegative: true })).toEqual({ target_feature_id: 5, sketch_feature_id: 3, keep_side: "negative" });
    expect(surfParams({ ...d, kind: "SURF_SPLIT", cutter: "tool", tool: "7" })).toEqual({ target_feature_id: 5, tool_feature_id: 7 });
    expect(surfParams({ ...d, kind: "SURF_SPLIT", cutter: "tool", tool: "5" })).toBe("자를 곡면을 몸체와 다르게 고르세요.");
    const edge = { kind: "LINE", mid: [0, 0, 0], length: 10, dir: [1, 0, 0] } as Sig;
    expect(surfParams({ ...d, kind: "SURF_FILL", fillFrom: "body", refs: [edge], continuity: "G2" })).toEqual({ target_feature_id: 5, edge_refs: [edge], continuity: "G2" });
    expect(surfParams({ ...d, kind: "SURF_FILL", fillFrom: "body" })).toBe("3D에서 구멍 둘레의 모서리를 고르세요.");
    expect(surfParams({ ...d, kind: "SURF_DELETE_FACE", refs: [edge] })).toEqual({ target_feature_id: 5, face_refs: [edge] });
    expect(surfParams({ ...d, kind: "SURF_DELETE_FACE" })).toBe("3D에서 지울 면을 고르세요.");
    expect(surfParams({ ...d, kind: "SURF_POLES", refs: [edge], moves: "1,1,0,0,5\n2,1,0,0,-3,2.5", insertU: "0.5" })).toEqual({
      target_feature_id: 5,
      face_refs: [edge],
      moves: [{ i: 1, j: 1, d: [0, 0, 5] }, { i: 2, j: 1, d: [0, 0, -3], w: 2.5 }],
      insert_u: [0.5],
      insert_v: [],
    });
    expect(surfParams({ ...d, kind: "SURF_POLES", refs: [edge], moves: "1,1,0,0" })).toBe('이동 1: "i,j,dx,dy,dz" 또는 "i,j,dx,dy,dz,가중치" 형식으로 입력하세요.');
    expect(surfParams({ ...d, kind: "SURF_POLES", refs: [edge] })).toBe("이동하거나 매듭을 넣을 값을 입력하세요.");
    expect(surfParams({ ...d, kind: "SURF_POLES", refs: [edge, edge], moves: "0,0,1,0,0" })).toBe("3D에서 제어점을 고칠 면을 하나만 고르세요.");
    expect(surfParams({ ...d, kind: "SURF_THICKEN", distance: "-2" })).toEqual({ target_feature_id: 5, thickness: -2 });
    expect(surfParams({ ...d, kind: "SURF_KNIT", ids: [4, 2] })).toEqual({ face_feature_ids: [4, 2] });
    expect(surfParams({ ...d, kind: "SURF_BOUNDARY", edges: "0,0,0; 1,0,0\n1,0,0; 1,1,0\n\n1,1,0; 0,0,0" })).toEqual({ edge_point_sets: [[[0, 0, 0], [1, 0, 0]], [[1, 0, 0], [1, 1, 0]], [[1, 1, 0], [0, 0, 0]]] });
  });
  it("refuses bad input with a message", () => {
    for (const bad of [{ ...d, sketch: "" }, { ...d, kind: "SURF_OFFSET", distance: "0" }, { ...d, kind: "SURF_TRIM", normal: "0,0,0" }, { ...d, kind: "SURF_LOFT", ids: [1] }, { ...d, kind: "SURF_FILL", edges: "0,0; 1,0,0" }, { ...d, kind: "SURF_REPLACE", tool: "5" }] as SurfDraft[])
      expect(typeof surfParams(bad)).toBe("string");
  });
  it("ramps blue to red, grey for undefined values", () => {
    expect([...rampColors([0, 1, NaN])]).toEqual([0, 0, 1, 1, 0, 0, 0.5, 0.5, 0.5]);
  });
});
