/** 12/22 점검 S6: the supplier block of official quotes (GET/PUT /api/supplier, routes_supplier.py). */
export type Supplier = {
  company: string;
  business_no: string;
  ceo: string;
  address: string;
  phone: string;
  email: string;
  validity_days: number;
  delivery: string;
  payment: string;
  note: string;
};
export type SupplierState = { supplier: Partial<Record<keyof Supplier, string | number | null>>; configured: boolean; real: boolean; writable: boolean };

export const SUPPLIER_FIELDS: { key: keyof Supplier; label: string; required: boolean; hint?: string }[] = [
  { key: "company", label: "상호", required: true },
  { key: "business_no", label: "사업자등록번호", required: true, hint: "123-45-67890 형식" },
  { key: "ceo", label: "대표자", required: true },
  { key: "address", label: "주소", required: true },
  { key: "phone", label: "전화", required: true },
  { key: "email", label: "이메일", required: true },
  { key: "validity_days", label: "견적 유효기간(일)", required: true, hint: "1~365" },
  { key: "delivery", label: "납기", required: false },
  { key: "payment", label: "결제 조건", required: false },
  { key: "note", label: "비고", required: false },
];

const BUSINESS_NO = /^\d{3}-\d{2}-\d{5}$/;
const FORMULA = /^[=+\-@]/;

/** The same checks the server makes (routes_supplier.SupplierIn), so the form says what to fix first. */
export function supplierProblems(v: Record<keyof Supplier, string>): string[] {
  const out: string[] = [];
  for (const f of SUPPLIER_FIELDS) {
    const s = v[f.key].trim();
    if (f.required && !s) out.push(`${f.label}을(를) 입력하세요`);
    else if (s.length > (f.required ? 200 : 500)) out.push(`${f.label}이(가) 너무 깁니다`);
    else if (FORMULA.test(s)) out.push(`${f.label}은(는) =, +, -, @로 시작할 수 없습니다`);
  }
  const bn = v.business_no.trim();
  if (bn && (!BUSINESS_NO.test(bn) || bn === "000-00-00000")) out.push("사업자등록번호는 123-45-67890 형식으로 입력하세요");
  const d = Number(v.validity_days);
  if (v.validity_days.trim() && !(Number.isInteger(d) && d >= 1 && d <= 365)) out.push("견적 유효기간은 1~365일입니다");
  return out;
}

export function supplierBody(v: Record<keyof Supplier, string>): Supplier {
  return {
    company: v.company.trim(),
    business_no: v.business_no.trim(),
    ceo: v.ceo.trim(),
    address: v.address.trim(),
    phone: v.phone.trim(),
    email: v.email.trim(),
    validity_days: Number(v.validity_days),
    delivery: v.delivery.trim(),
    payment: v.payment.trim(),
    note: v.note.trim(),
  };
}
