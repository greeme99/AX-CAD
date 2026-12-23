import { describe, expect, it } from "vitest";
import type { RenderEntity } from "@/components/cad/CanvasViewport";
import { buildSendTo3dModelUrl, parseFrom2dParams, pickAllClosedProfiles } from "./modelFlow";

describe("modelFlow (2D -> 3D Model handoff)", () => {
  it("builds and parses /model/<docId> handoff URL with revision, action, and persisted handles", () => {
    const url = buildSendTo3dModelUrl("42", 108, {
      action: "extrude",
      handles: ["H1", "new-3", "H2"],
    });
    expect(url).toBe("/model/42?from_rev=108&action=extrude&handles=H1%2CH2");
    const parsed = parseFrom2dParams(new URLSearchParams(url.split("?")[1]));
    expect(parsed).toEqual({ fromRev: "108", action: "extrude", handles: ["H1", "H2"] });
  });

  it("auto-selects closed circles/polylines on visible layers for quick 3D extrusion", () => {
    const ents: RenderEntity[] = [
      { handle: "A1", type: "LWPOLYLINE", layer: "OUTLINE", color: null, paths: [], geom: { type: "LWPOLYLINE", points: [[0, 0, 0], [10, 0, 0], [10, 10, 0]], closed: true } },
      { handle: "A2", type: "CIRCLE", layer: "HIDDEN", color: null, paths: [], geom: { type: "CIRCLE", center: [5, 5], radius: 2 } },
      { handle: "A3", type: "LINE", layer: "OUTLINE", color: null, paths: [], geom: { type: "LINE", start: [0, 0], end: [5, 0] } },
      { handle: "A4", type: "TEXT", layer: "OUTLINE", color: null, paths: [], geom: { type: "TEXT", insert: [0, 0], height: 3, value: "10", rotation: 0 } },
    ];
    expect(pickAllClosedProfiles(ents, new Set(["HIDDEN"]))).toEqual(["A1"]);
    // When no closed entities exist, falls back to visible lines/arcs
    expect(pickAllClosedProfiles([ents[2], ents[3]], new Set())).toEqual(["A3"]);
  });

  it("also picks outlines drawn as separate lines and arcs, but not loose lines (Playbook-03)", () => {
    const L = (h: string, a: number[], b: number[]): RenderEntity => ({ handle: h, type: "LINE", layer: "GEAR", color: null, paths: [], geom: { type: "LINE", start: a, end: b } as RenderEntity["geom"] });
    const ents: RenderEntity[] = [
      L("S1", [0, 0], [10, 0]),
      L("S2", [10, 0], [10, 10]),
      { handle: "S3", type: "ARC", layer: "GEAR", color: null, paths: [], geom: { type: "ARC", center: [5, 10], radius: 5, start_angle: 0, end_angle: 180 } as RenderEntity["geom"] },
      L("S4", [0, 10], [0, 0]),
      { handle: "B", type: "CIRCLE", layer: "GEAR", color: null, paths: [], geom: { type: "CIRCLE", center: [5, 5], radius: 2 } },
      L("X", [20, 0], [30, 0]),
    ];
    expect(pickAllClosedProfiles(ents, new Set())).toEqual(["S1", "S2", "S3", "S4", "B"]);
  });
});
