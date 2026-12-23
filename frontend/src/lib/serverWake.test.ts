import { describe, expect, it, vi } from "vitest";
import { SLOW_MS, wakeServer } from "./serverWake";

describe("wakeServer", () => {
  it("pings the health check and reports whether the server answered", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 200 }));
    await expect(wakeServer(f as unknown as typeof fetch)).resolves.toBe(true);
    expect(f).toHaveBeenCalledWith("/api/health", { cache: "no-store" });
    await expect(wakeServer((async () => new Response("", { status: 503 })) as unknown as typeof fetch)).resolves.toBe(false);
  });
  it("never throws when the network fails", async () => {
    await expect(wakeServer((async () => Promise.reject(new TypeError("offline"))) as unknown as typeof fetch)).resolves.toBe(false);
  });
  it("waits a few seconds before saying the server is slow", () => {
    expect(SLOW_MS).toBeGreaterThanOrEqual(2000);
    expect(SLOW_MS).toBeLessThanOrEqual(5000);
  });
});
