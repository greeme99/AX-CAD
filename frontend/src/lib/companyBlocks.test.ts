import { describe, expect, it } from "vitest";
import { companyText, copyBuiltin, parseCompany } from "./companyBlocks";

const builtin = new Set(["DOOR", "WINDOW"]);

describe("companyText", () => {
  it("shows only the company templates, without the builtin flag", () => {
    const t = companyText([
      { name: "DOOR", builtin: true },
      { name: "CO_DESK", builtin: false, category: "회사" },
    ]);
    expect(JSON.parse(t)).toEqual([{ name: "CO_DESK", category: "회사" }]);
  });
});

describe("parseCompany", () => {
  it("takes an empty editor as no company templates", () => {
    expect(parseCompany("  ", builtin)).toEqual({ templates: [] });
  });
  it("says what is wrong before sending", () => {
    expect(parseCompany("{", builtin)).toHaveProperty("error");
    expect(parseCompany('{"name":"A"}', builtin)).toEqual({ error: "맨 바깥은 [ ... ] 목록이어야 합니다" });
    expect(parseCompany('[{"name":"door"}]', builtin)).toHaveProperty("error");
    expect(parseCompany('[{"name":"DOOR"}]', builtin)).toEqual({ error: "DOOR은(는) 내장 템플릿 이름입니다. 다른 이름을 쓰세요" });
    expect(parseCompany('[{"name":"A"},{"name":"A"}]', builtin)).toEqual({ error: "템플릿 이름 A이(가) 겹칩니다" });
  });
  it("passes a list of named templates through for the server to check", () => {
    expect(parseCompany('[{"name":"CO_DESK","params":[]}]', builtin)).toEqual({ templates: [{ name: "CO_DESK", params: [] }] });
  });
});

describe("copyBuiltin", () => {
  it("copies under a free CO_ name in the 회사 category", () => {
    expect(copyBuiltin({ name: "DOOR", builtin: true, category: "창호·문", label: "문" }, new Set())).toEqual({ name: "CO_DOOR", category: "회사", label: "문" });
    expect(copyBuiltin({ name: "DOOR" }, new Set(["CO_DOOR"])).name).toBe("CO_DOOR_2");
  });
});
