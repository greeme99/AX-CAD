import { describe, expect, it } from "vitest";
import { mergeLayerEdit, viewLayers, type ViewLayer } from "./layerview";

const saved: ViewLayer[] = [
  { name: "A-WALL", color: "#ff0000", visible: true, locked: false, aci: 1 },
  { name: "A-DOOR", color: null, visible: true, locked: true, aci: 7 },
];

describe("mergeLayerEdit", () => {
  it("keeps one change per layer, later fields winning", () => {
    let p = mergeLayerEdit([], { name: "A-WALL", locked: true });
    p = mergeLayerEdit(p, { name: "A-WALL", color: 5 });
    p = mergeLayerEdit(p, { name: "A-WALL", locked: false });
    p = mergeLayerEdit(p, { name: "A-DOOR", locked: false });
    expect(p).toEqual([
      { name: "A-WALL", locked: false, color: 5 },
      { name: "A-DOOR", locked: false },
    ]);
  });
});

describe("viewLayers", () => {
  it("shows the saved layers as they are with nothing pending", () => {
    expect(viewLayers(saved, [], [])).toEqual(saved);
  });
  it("applies unsaved lock and color changes", () => {
    const v = viewLayers(saved, [], [{ name: "A-WALL", locked: true, color: 5 }, { name: "A-DOOR", locked: false }]);
    expect(v[0]).toMatchObject({ name: "A-WALL", locked: true, aci: 5, color: "#0000ff" });
    expect(v[1]).toMatchObject({ name: "A-DOOR", locked: false, aci: 7, color: null });
  });
  it("adds layers made in this session once, after the saved ones", () => {
    const v = viewLayers(saved, ["E-LTNG", "A-WALL"], [{ name: "E-LTNG", color: 2 }]);
    expect(v.map((l) => l.name)).toEqual(["A-WALL", "A-DOOR", "E-LTNG"]);
    expect(v[2]).toMatchObject({ locked: false, aci: 2, color: "#ffff00" });
  });
  it("keeps the saved color for a color number it has no swatch for", () => {
    expect(viewLayers(saved, [], [{ name: "A-WALL", color: 30 }])[0]).toMatchObject({ aci: 30, color: "#ff0000" });
  });
});
