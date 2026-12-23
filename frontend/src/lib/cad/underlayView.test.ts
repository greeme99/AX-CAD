import { describe, expect, it } from "vitest";
import { LIMITS, paddedWindow, windowCovers } from "./underlayView";

const page: [number, number] = [420, 297];

describe("underlay window reuse (12/23 속도 점검)", () => {
  it("pads the visible box by half its size on each side, inside the page", () => {
    const { box, px } = paddedWindow({ x0: 100, y0: 100, x1: 140, y1: 120 }, page, 10);
    expect(box).toEqual({ x0: 80, y0: 90, x1: 160, y1: 130 });
    expect(px).toBe(800);
    const edge = paddedWindow({ x0: 0, y0: 0, x1: 40, y1: 20 }, page, 10).box;
    expect(edge.x0).toBe(0);
    expect(edge.y0).toBe(0);
  });
  it("never asks for more than the pixel cap", () => {
    const { box, px } = paddedWindow({ x0: 100, y0: 100, x1: 110, y1: 105 }, page, 250);
    expect(px).toBeLessThanOrEqual(LIMITS.windowPx);
    expect(box.x1 - box.x0).toBeLessThanOrEqual(LIMITS.windowPx / 250 + 1e-9);
    expect(box.x0).toBeLessThanOrEqual(100);
  });
  it("reuses a window that holds the new view sharply enough", () => {
    const have = paddedWindow({ x0: 100, y0: 100, x1: 140, y1: 120 }, page, 10);
    expect(windowCovers(have, { x0: 105, y0: 102, x1: 145, y1: 122 }, 10)).toBe(true); // a small pan
    expect(windowCovers(have, { x0: 110, y0: 105, x1: 130, y1: 115 }, 20)).toBe(false); // zoomed in 2x: too blurry
    expect(windowCovers(have, { x0: 150, y0: 100, x1: 190, y1: 120 }, 10)).toBe(false); // panned out of it
  });
});
