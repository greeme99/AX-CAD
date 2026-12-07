import { describe, expect, it } from "vitest";
import { gripPoints, applyGripStretch, applyGripMove, GRIP_MODES, GRIP_MODE_LABEL } from "../grips";
import type { Geom } from "../geom";

describe("gripPoints", () => {
  it("extracts LINE grips: 2 endpoints + 1 midpoint", () => {
    const geom: Geom = { type: "LINE", start: [0, 0], end: [10, 0] };
    const pts = gripPoints("h1", geom);
    expect(pts).toHaveLength(3);
    expect(pts[0]).toMatchObject({ kind: "endpoint", pos: [0, 0], handle: "h1" });
    expect(pts[1]).toMatchObject({ kind: "endpoint", pos: [10, 0] });
    expect(pts[2]).toMatchObject({ kind: "midpoint", pos: [5, 0] });
  });

  it("extracts CIRCLE grips: center + 4 quadrants", () => {
    const geom: Geom = { type: "CIRCLE", center: [5, 5], radius: 3 };
    const pts = gripPoints("h2", geom);
    expect(pts).toHaveLength(5);
    expect(pts[0].kind).toBe("center");
    expect(pts.filter((p) => p.kind === "quadrant")).toHaveLength(4);
  });

  it("extracts LWPOLYLINE grips: vertices + midpoints", () => {
    const geom: Geom = { type: "LWPOLYLINE", points: [[0, 0, 0], [10, 0, 0], [10, 10, 0]], closed: false };
    const pts = gripPoints("h3", geom);
    expect(pts.filter((p) => p.kind === "vertex")).toHaveLength(3);
    expect(pts.filter((p) => p.kind === "midpoint")).toHaveLength(2);
  });

  it("returns empty for HATCH", () => {
    const geom: Geom = { type: "HATCH", boundary: [[0, 0, 0], [10, 0, 0], [10, 10, 0]], pattern: "SOLID", scale: 1, angle: 0 };
    expect(gripPoints("h4", geom)).toHaveLength(0);
  });
});

describe("applyGripStretch", () => {
  it("stretches LINE start endpoint", () => {
    const geom: Geom = { type: "LINE", start: [0, 0], end: [10, 0] };
    const result = applyGripStretch(geom, 0, 5, 3);
    expect(result).toMatchObject({ type: "LINE", start: [5, 3], end: [10, 0] });
  });

  it("stretches LINE end endpoint", () => {
    const geom: Geom = { type: "LINE", start: [0, 0], end: [10, 0] };
    const result = applyGripStretch(geom, 1, -2, 4);
    expect(result).toMatchObject({ type: "LINE", start: [0, 0], end: [8, 4] });
  });

  it("moves LINE midpoint (both endpoints)", () => {
    const geom: Geom = { type: "LINE", start: [0, 0], end: [10, 0] };
    const result = applyGripStretch(geom, 2, 5, 5);
    expect(result).toMatchObject({ type: "LINE", start: [5, 5], end: [15, 5] });
  });

  it("stretches CIRCLE quadrant (radius change)", () => {
    const geom: Geom = { type: "CIRCLE", center: [0, 0], radius: 5 };
    const result = applyGripStretch(geom, 1, 3, 0);
    expect(result).not.toBeNull();
    expect((result as Extract<Geom, { type: "CIRCLE" }>).radius).toBeCloseTo(8);
  });

  it("stretches LWPOLYLINE vertex", () => {
    const geom: Geom = { type: "LWPOLYLINE", points: [[0, 0, 0], [10, 0, 0]], closed: false };
    const result = applyGripStretch(geom, 0, 1, 2);
    expect(result).toMatchObject({ type: "LWPOLYLINE", points: [[1, 2, 0], [10, 0, 0]] });
  });

  it("returns null for unsupported grip index", () => {
    const geom: Geom = { type: "LINE", start: [0, 0], end: [10, 0] };
    expect(applyGripStretch(geom, 99, 1, 1)).toBeNull();
  });
});

describe("applyGripMove", () => {
  it("moves LINE by delta", () => {
    const geom: Geom = { type: "LINE", start: [0, 0], end: [10, 0] };
    const result = applyGripMove(geom, 5, 3);
    expect(result).toMatchObject({ type: "LINE", start: [5, 3], end: [15, 3] });
  });

  it("moves CIRCLE center", () => {
    const geom: Geom = { type: "CIRCLE", center: [5, 5], radius: 3 };
    const result = applyGripMove(geom, -2, 1);
    expect(result).toMatchObject({ type: "CIRCLE", center: [3, 6], radius: 3 });
  });

  it("moves LWPOLYLINE all vertices", () => {
    const geom: Geom = { type: "LWPOLYLINE", points: [[0, 0, 0], [10, 0, 0.5]], closed: true };
    const result = applyGripMove(geom, 1, 1) as Extract<Geom, { type: "LWPOLYLINE" }>;
    expect(result.points[0]).toEqual([1, 1, 0]);
    expect(result.points[1]).toEqual([11, 1, 0.5]);
  });
});

describe("GRIP_MODES and labels", () => {
  it("has 5 modes with Korean labels", () => {
    expect(GRIP_MODES).toHaveLength(5);
    for (const m of GRIP_MODES) expect(GRIP_MODE_LABEL[m]).toBeTruthy();
  });
});
