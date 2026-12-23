import { describe, expect, it } from "vitest";
import { lewis, lewisY, loadProblem, pair, span } from "./gearCalc";

describe("gear pair calculation (12/23)", () => {
  it("reads and interpolates the Lewis form factor", () => {
    expect(lewisY(20)).toBe(0.322);
    expect(lewisY(23)).toBeCloseTo(0.334);
    expect(lewisY(11)).toBe(null);
    expect(lewisY(1000)).toBe(0.48);
  });
  it("gives the base tangent length of standard gears (KS B ISO 21771 tables)", () => {
    expect(span(2, 20).k).toBe(3);
    expect(span(2, 20).w).toBeCloseTo(15.3209, 4);
    expect(span(3, 40).w).toBeCloseTo(41.5344, 4);
    expect(span(1, 100)).toMatchObject({ k: 12 });
  });
  it("places and turns the mating gear", () => {
    expect(pair(2, 20, 40)).toEqual({ center: 60, ratio: 2, angleDeg: 4.5 });
    expect(pair(2, 20, 31).angleDeg).toBe(0);
  });
  it("checks bending with the Lewis equation", () => {
    // 1.5 kW at 1,500 rpm on m2 z20 b10: T = 9.549 N·m, Ft = 477.45 N, v = 3.1416 m/s
    const r = lewis({ m: 2, z: 20, faceWidth: 10, powerKw: 1.5, rpm: 1500, allowMpa: 200 });
    expect(r.torqueNm).toBeCloseTo(9.549, 3);
    expect(r.ft).toBeCloseTo(477.45, 2);
    expect(r.kv).toBeCloseTo((6.1 + Math.PI) / 6.1, 6);
    expect(r.stress).toBeCloseTo((r.kv * 477.45) / (10 * 2 * 0.322), 1);
    expect(r.meshHz).toBe(500);
    expect(r.safety).toBeCloseTo(200 / r.stress!, 6);
    expect(loadProblem({ m: 2, z: 10, faceWidth: 10, powerKw: 1, rpm: 100, allowMpa: 100 })).toMatch(/12 미만/);
    expect(loadProblem({ m: 2, z: 20, faceWidth: 10, powerKw: 0, rpm: 100, allowMpa: 100 })).toMatch(/동력/);
  });
});
