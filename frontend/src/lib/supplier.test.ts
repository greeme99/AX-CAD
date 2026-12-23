import { describe, expect, it } from "vitest";
import { supplierBody, supplierProblems, type Supplier } from "./supplier";

const ok: Record<keyof Supplier, string> = {
  company: "(주)에이엑스정밀",
  business_no: "123-45-67890",
  ceo: "김대표",
  address: "경기도 안산시 단원구 공단로 1",
  phone: "031-123-4567",
  email: "quote@ax.example",
  validity_days: "30",
  delivery: "발주 후 14일",
  payment: "",
  note: "",
};

describe("supplierProblems", () => {
  it("accepts a complete supplier", () => {
    expect(supplierProblems(ok)).toEqual([]);
  });
  it("names each field to fix", () => {
    const p = supplierProblems({ ...ok, company: " ", business_no: "000-00-00000", validity_days: "400", note: "=1+1" });
    expect(p).toContain("상호을(를) 입력하세요");
    expect(p).toContain("사업자등록번호는 123-45-67890 형식으로 입력하세요");
    expect(p).toContain("견적 유효기간은 1~365일입니다");
    expect(p).toContain("비고은(는) =, +, -, @로 시작할 수 없습니다");
  });
});

describe("supplierBody", () => {
  it("trims text and sends the validity as a number", () => {
    expect(supplierBody({ ...ok, company: "  A사  " })).toMatchObject({ company: "A사", validity_days: 30 });
  });
});
