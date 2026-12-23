import { beforeEach, describe, expect, it, vi } from "vitest";
import { abortError, api, ApiError, can, CODE_PATTERN, errText, is3dNotice, nav, qs, warnText } from "./api";
import { WAKE, WAKE_FAIL_TEXT } from "./serverWake";

const store = new Map<string, string>();
vi.stubGlobal("sessionStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
const local = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => local.get(k) ?? null,
  setItem: (k: string, v: string) => void local.set(k, v),
});
const loc = { hash: "", pathname: "/", search: "" };
vi.stubGlobal("location", loc);
vi.stubGlobal("history", { replaceState: vi.fn(() => (loc.hash = "")) });
const res = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => res(200, { success: true, data, error: null });
const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

beforeEach(() => {
  store.clear();
  fetchMock.mockReset();
  nav.toLogin = vi.fn();
});

describe("api", () => {
  it("unwraps data and sends the Bearer token", async () => {
    store.set("ax.access", "A1");
    fetchMock.mockResolvedValueOnce(ok({ x: 1 }));
    expect(await api("/p")).toEqual({ x: 1 });
    expect(fetchMock.mock.calls[0][1].headers.get("Authorization")).toBe("Bearer A1");
    expect(fetchMock.mock.calls[0][1].headers.get("X-AXCAD-Local")).toBe("1"); // server mode: ignored
  });

  it("sends the per-PC install token from the launch URL, then drops it from the address bar", async () => {
    const t = "ab".repeat(32);
    loc.hash = "#axcad=" + t;
    fetchMock.mockImplementation(async () => ok({}));
    await api("/p");
    expect(loc.hash).toBe("");
    await api("/p"); // later requests and tabs: from localStorage
    expect(fetchMock.mock.calls.map((c) => c[1].headers.get("X-AXCAD-Local"))).toEqual([t, t]);
    local.clear();
  });

  it("throws {code,message} from the error envelope", async () => {
    fetchMock.mockResolvedValueOnce(res(409, { success: false, data: null, error: { code: "DUPLICATE_KEY", message: "dup" } }));
    await expect(api("/p")).rejects.toMatchObject({ code: "DUPLICATE_KEY", message: "dup", status: 409 });
  });

  it("exposes error details", async () => {
    fetchMock.mockResolvedValueOnce(res(422, { success: false, data: null, error: { code: "GEOM_OPEN_WIRE", message: "open", details: { dangling: [[1, 2]] } } }));
    await expect(api("/p")).rejects.toMatchObject({ details: { dangling: [[1, 2]] } });
  });

  it("refreshes once on 401 and retries", async () => {
    store.set("ax.access", "old");
    store.set("ax.refresh", "R1");
    fetchMock
      .mockResolvedValueOnce(res(401, { success: false, error: { code: "AUTH_INVALID", message: "x" } }))
      .mockResolvedValueOnce(ok({ access_token: "new" }))
      .mockResolvedValueOnce(ok("done"));
    expect(await api("/p")).toBe("done");
    expect(store.get("ax.access")).toBe("new");
    expect(fetchMock.mock.calls[2][1].headers.get("Authorization")).toBe("Bearer new");
    expect(nav.toLogin).not.toHaveBeenCalled();
  });

  it("clears tokens and redirects when refresh fails", async () => {
    store.set("ax.access", "old");
    store.set("ax.refresh", "R1");
    fetchMock
      .mockResolvedValueOnce(res(401, { success: false, error: { code: "AUTH_INVALID", message: "x" } }))
      .mockResolvedValueOnce(res(401, { success: false, error: { code: "AUTH_INVALID", message: "x" } }));
    await expect(api("/p")).rejects.toMatchObject({ code: "AUTH_INVALID" });
    expect(store.size).toBe(0);
    expect(nav.toLogin).toHaveBeenCalledOnce();
  });
});

describe("api while the server wakes (12/24 502)", () => {
  const gateway = (status = 502) => new Response("An error occurred", { status });
  beforeEach(() => Object.assign(WAKE, { tries: 3, gapMs: 0 }));

  it("waits for the health check, then repeats a read once", async () => {
    fetchMock.mockResolvedValueOnce(gateway()).mockResolvedValueOnce(gateway(503)).mockResolvedValueOnce(ok({ status: "ok" })).mockResolvedValueOnce(ok("done"));
    expect(await api("/p")).toBe("done");
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(["/api/p", "/api/health", "/api/health", "/api/p"]);
  });

  it("repeats a sign-in, which only issues tokens", async () => {
    fetchMock.mockResolvedValueOnce(gateway(504)).mockResolvedValueOnce(ok({})).mockResolvedValueOnce(ok({ access_token: "A" }));
    expect(await api("/auth/login", { method: "POST", json: {}, anon: true })).toEqual({ access_token: "A" });
  });

  it("does not send a save twice; it says the server was waking", async () => {
    fetchMock.mockResolvedValueOnce(gateway());
    await expect(api("/p", { method: "POST", json: {} })).rejects.toMatchObject({ code: "SERVER_WAKING", message: WAKE_FAIL_TEXT, status: 502 });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("gives up after WAKE.tries health checks", async () => {
    fetchMock.mockResolvedValueOnce(gateway()).mockResolvedValue(gateway());
    await expect(api("/p")).rejects.toMatchObject({ code: "SERVER_WAKING" });
    expect(fetchMock).toHaveBeenCalledTimes(1 + 3);
  });

  it("keeps the plain HTTP code for other errors without an envelope", async () => {
    fetchMock.mockResolvedValueOnce(new Response("oops", { status: 500 }));
    await expect(api("/p")).rejects.toMatchObject({ code: "ERROR", message: "HTTP 500" });
  });
});

describe("helpers", () => {
  it("qs drops empty values", () => expect(qs({ q: "a b", status: "" })).toBe("?q=a+b"));
  it("can: ADMIN passes any role", () => {
    const u = (roles: string[]) => ({ user_id: 1, login_id: "a", user_name: "a", roles });
    expect(can(u(["ADMIN"]), "REVIEWER")).toBe(true);
    expect(can(u(["VIEWER"]), "DESIGNER")).toBe(false);
  });
  it("explains 3D-in-DXF warnings and leaves other codes as they are", () => {
    expect(warnText("VIEW_ONLY_3D:4")).toBe("3D 요소 4개는 위에서 본 선으로만 표시합니다 (편집·견적 제외)");
    expect(warnText("MODEL_3D_USE_STEP")).toContain("STEP");
    expect(warnText("UNITS_ASSUMED_MM")).toContain("mm로 가정");
    expect(warnText("DWG_CONVERTED:builtin")).toBe("DWG를 DXF로 변환해 저장했습니다 (내장 변환기)");
    expect(warnText("DWG_CONVERTED:ODA")).toBe("DWG를 DXF로 변환해 저장했습니다 (ODA)");
    expect(warnText("METRIC_OPEN_CONTOUR:3")).toBe("닫히지 않은 윤곽 3개가 있습니다. 절단길이·면적을 확인하세요");
    expect(warnText("UNSUPPORTED_ENTITY:3DSOLID x1")).toBe("UNSUPPORTED_ENTITY:3DSOLID x1");
    expect(["VIEW_ONLY_3D:2", "MODEL_3D_USE_STEP", "UNSUPPORTED_ENTITY:3DSOLID x1"].filter(is3dNotice)).toHaveLength(2);
  });
});

describe("errText", () => {
  const invalid = (details: unknown) => errText(new ApiError("REQUEST_INVALID", "Missing or invalid request fields", 422, details));
  it("names the refused fields in Korean, with the rule for codes", () => {
    expect(invalid([{ field: "project_code", type: "string_pattern_mismatch" }])).toMatch(/프로젝트 코드\(영문·숫자/);
    expect(invalid([{ field: "title", type: "string_too_short" }, { field: "constructor", type: "x" }])).toBe("입력값이 올바르지 않습니다: 제목, constructor");
    expect(errText(new ApiError("REQUEST_INVALID", "한 문장", 422))).toBe("한 문장");
  });
  it("explains missing master data in Korean", () => {
    expect(errText(new ApiError("MASTER_NOT_ACTIVE", "No active master data", 409))).toContain("기준정보");
  });
  it("code pattern follows the backend rule, and is valid for <input pattern> (v flag)", () => {
    const re = new RegExp(`^(?:${CODE_PATTERN})$`, "v");
    expect(["P-1.a_B", "a".repeat(64)].every((x) => re.test(x))).toBe(true);
    expect(["견적 테스트", "A B", "", "a".repeat(65)].some((x) => re.test(x))).toBe(false);
  });
});

describe("abortError", () => {
  it("reads a 취소 as a stopped wait, not a network failure", () => {
    const e = abortError(new DOMException("The operation was aborted.", "AbortError"));
    expect(e?.code).toBe("ABORTED");
    expect(e?.message).toContain("다시 확인");
  });
  it("names the timeout in seconds", () => {
    const e = abortError(new DOMException("signal timed out", "TimeoutError"), 300_000);
    expect(e?.code).toBe("TIMEOUT");
    expect(e?.message).toContain("300초");
  });
  it("leaves other errors alone", () => {
    expect(abortError(new TypeError("Failed to fetch"))).toBeNull();
    expect(abortError("x")).toBeNull();
    expect(abortError(null)).toBeNull();
  });
});
