import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { buildCaeResultOverlay, buildModeOverlay, caeColorRamp, modeAmplitude, rampCss, type CaeResultData } from "./cae";

describe("CAE 3D color map & deformation overlay (E3)", () => {
  const sampleResult: CaeResultData = {
    study_id: 1,
    node_count: 4,
    element_count: 1,
    max_disp_mm: 0.76,
    max_von_mises_mpa: 60.0,
    min_safety_factor: 4.1667,
    nodes: [
      [0, 0, 0],
      [200, 0, 0],
      [0, 20, 0],
      [0, 0, 10],
    ],
    elements: [[0, 1, 2, 3]],
    displacements_mm: [
      [0, 0, 0],
      [0, 0, -0.76],
      [0, 0, 0],
      [0, 0, 0],
    ],
    von_mises_mpa: [60.0, 0.5, 30.0, 45.0],
    safety_factor: [4.1667, 500.0, 8.3333, 5.5556],
  };

  it("maps 0..1 to blue..red and inverts for safety factor", () => {
    expect(caeColorRamp(0)).toEqual([0, 0, 1]);
    expect(caeColorRamp(1)).toEqual([1, 0, 0]);
    expect(caeColorRamp(0, true)).toEqual([1, 0, 0]);
    expect(caeColorRamp(1, true)).toEqual([0, 0, 1]);
  });

  it("builds vertex-colored point cloud + min/max markers and disposes all buffers", () => {
    const h = buildCaeResultOverlay(sampleResult, "von_mises", 10);
    // 1 Points + 1 max marker Mesh + 1 min marker Mesh = 3 children
    expect(h.group.children.length).toBe(3);
    expect(h.minVal).toBeCloseTo(0.5);
    expect(h.maxVal).toBeCloseTo(60.0);
    h.dispose();
    expect(h.group.children.length).toBe(0);
  });
});

describe("rampCss", () => {
  it("runs blue to red, and red to blue for the safety factor", () => {
    expect(rampCss(false)).toBe("linear-gradient(to right, rgb(0,0,255) 0%, rgb(0,255,255) 25%, rgb(0,255,0) 50%, rgb(255,255,0) 75%, rgb(255,0,0) 100%)");
    expect(rampCss(true).startsWith("linear-gradient(to right, rgb(255,0,0) 0%")).toBe(true);
  });
});

describe("mode shape overlay (12/23)", () => {
  const result = {
    study_id: 3,
    analysis_type: "MODAL",
    frequencies_hz: [120, 340],
    nodes: [
      [0, 0, 0],
      [100, 0, 0],
      [100, 0, 50],
    ],
    mode_shapes: [
      [
        [0, 0, 0],
        [0, 0, 0.5],
        [0, 0, 1],
      ],
      [
        [0, 0, 0],
        [1, 0, 0],
        [0, 0, 0],
      ],
    ],
  } as unknown as CaeResultData;

  it("swings the nodes by phase x amplitude x shape and colours by motion", () => {
    expect(modeAmplitude(result.nodes)).toBeCloseTo(0.08 * Math.hypot(100, 0, 50));
    const h = buildModeOverlay(result, 0, 10);
    const pts = h.group.children[0] as THREE.Points;
    const pos = pts.geometry.getAttribute("position");
    expect(pos.getZ(2)).toBeCloseTo(60); // starts at full deflection
    h.setPhase(-1);
    expect(pos.getZ(2)).toBeCloseTo(40);
    expect(pos.getZ(1)).toBeCloseTo(-5);
    h.setPhase(0);
    expect(pos.getX(1)).toBeCloseTo(100);
    const col = pts.geometry.getAttribute("color");
    expect([col.getX(0), col.getY(0), col.getZ(0)]).toEqual([0, 0, 1]); // still: blue
    expect([col.getX(2), col.getY(2), col.getZ(2)]).toEqual([1, 0, 0]); // most motion: red
    h.dispose();
    expect(h.group.children.length).toBe(0);
    expect(buildModeOverlay(result, 5, 10).group.children.length).toBe(1); // a missing mode draws nothing
  });
});
