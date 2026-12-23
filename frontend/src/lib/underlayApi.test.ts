import { describe, expect, it, vi } from "vitest";

import { traceUnderlayPage, uploadUnderlay } from "./underlayApi";

const { api } = vi.hoisted(() => ({ api: vi.fn<(path: string, init?: RequestInit & { json?: unknown }) => Promise<unknown>>(async () => ({ underlay_id: "u1" })) }));
vi.mock("@/lib/api", () => ({ api, apiBlob: vi.fn() }));
const file = (name: string) => new File([new Uint8Array(8)], name);

describe("uploadUnderlay", () => {
  it("sends PDF, DWFx and the image formats the attach dialog offers (the server turns images into a PDF page)", async () => {
    for (const n of ["a.pdf", "a.DWFX", "plan.jpg", "plan.JPEG", "a.png", "a.svg", "a.webp", "a.bmp"]) {
      await expect(uploadUnderlay(3, file(n)), n).resolves.toEqual({ underlay_id: "u1" });
    }
    expect(api).toHaveBeenCalledTimes(8);
    expect(api).toHaveBeenLastCalledWith("/projects/3/underlays", expect.objectContaining({ method: "POST" }));
  });

  it("stops other files before sending them", async () => {
    api.mockClear();
    await expect(uploadUnderlay(3, file("a.dwf"))).rejects.toThrow("고전 DWF");
    await expect(uploadUnderlay(3, file("a.dwg"))).rejects.toThrow("이미지 파일");
    expect(api).not.toHaveBeenCalled();
  });
});

describe("traceUnderlayPage", () => {
  it("sends the options as JSON (12/23: a text/plain string body got 422 from the server)", async () => {
    api.mockClear();
    await traceUnderlayPage("f1", 2, { mode: "auto" });
    expect(api).toHaveBeenCalledWith("/underlays/f1/pages/2/trace", { method: "POST", json: { mode: "auto" } });
    expect(api.mock.calls[0][1]).not.toHaveProperty("body");
  });
});
