// FN-17..20 quote view logic, kept free of React for tests. Money arrives as decimal strings.
export type Trace = {
  source_kind: "ENTITY" | "FEATURE" | "REVISION" | "EXTERNAL";
  sources: string[];
  source_count: number;
  revision_id: string | null;
  rule_code: string;
  price_item_code: string | null;
  unit_price: string | null;
  inputs: Record<string, unknown>;
  formula_text: string;
};
export type QuoteLine = {
  quote_line_id: number;
  line_no: number;
  cost_category: "MATERIAL" | "LABOR" | "OVERHEAD" | "OUTSOURCE";
  item_code: string;
  item_name: string;
  unit: string;
  calculated_qty: string;
  calculated_unit_price: string | null;
  calculated_amount: string | null;
  excluded: boolean;
  override_qty: string | null;
  override_unit_price: string | null;
  override_amount: string | null;
  override_reason: string | null;
  overridden_by: number | null;
  effective_amount: string | null;
  traces: Trace[];
};
export const TOTAL_KEYS = ["material_cost", "labor_cost", "overhead_cost", "outsource_cost", "manufacturing_cost", "admin_cost", "total_cost", "profit", "supply_amount", "vat_amount", "total_amount"] as const;
export type Totals = Record<(typeof TOTAL_KEYS)[number], string>;
export type Log = { severity: "INFO" | "WARN" | "ERROR"; code: string; message: string; line_no?: number | null };
export type Quote = Totals & {
  quote_id: number;
  quote_no: string;
  project_id: number;
  source_kind: "REVISION" | "DOCUMENT_3D" | "CONSTRUCTION";
  revision_id: string | null;
  document_id: number;
  master_version_id: number;
  created_by: number;
  status: "DRAFT" | "IN_REVIEW" | "CONFIRMED" | "SUPERSEDED" | "ABANDONED";
  revision_no: number;
  parent_quote_id: number | null;
  latest_quote_id: number; // newest of the 재산출 chain (itself when there is none)
  change_note: string | null;
  has_errors: boolean;
  inputs: {
    qty?: number;
    material_code?: string | null;
    thickness_mm?: string | null;
    input_source?: Record<string, string | null>;
    parts?: { feature_id: number; material_code?: string | null; qty?: number | null }[]; // 3D: per-body material / qty (P4-3)
    // Track 6: construction quotes and the adjust factors / scenario of both kinds
    kind?: "CONSTRUCTION";
    height_mm?: string | null;
    base_revision_id?: string | null;
    region?: string | null;
    escalation?: string | null;
    scenario?: Scenario | null;
  };
  created_at: string;
  lines: QuoteLine[];
  effective: Totals | null;
  logs: Log[];
};

export type Scenario = { name: string; material: string; labor: string; overhead: string; outsource: string; qty: string };
export const CATEGORY: Record<QuoteLine["cost_category"], string> = { MATERIAL: "재료비", LABOR: "노무비", OVERHEAD: "제조간접비", OUTSOURCE: "외주가공비" };
// 공사원가계산서 names (construction quotes) for the same categories and header columns
export const categoryLabel = (q: Pick<Quote, "source_kind">, c: QuoteLine["cost_category"]) => (q.source_kind === "CONSTRUCTION" && c === "OVERHEAD" ? "경비" : CATEGORY[c]);
export const TOTAL_LABEL: Record<(typeof TOTAL_KEYS)[number], string> = {
  material_cost: "직접재료비",
  labor_cost: "직접노무비",
  overhead_cost: "제조간접비",
  outsource_cost: "외주가공비",
  manufacturing_cost: "순제조원가",
  admin_cost: "일반관리비",
  total_cost: "총원가",
  profit: "이윤",
  supply_amount: "공급가액",
  vat_amount: "세액(VAT)",
  total_amount: "합계",
};

const CONSTRUCTION_LABEL: Partial<typeof TOTAL_LABEL> = { material_cost: "재료비", labor_cost: "노무비", overhead_cost: "경비", manufacturing_cost: "순공사원가" };
export const totalLabel = (q: Pick<Quote, "source_kind">, k: (typeof TOTAL_KEYS)[number]) => (q.source_kind === "CONSTRUCTION" ? CONSTRUCTION_LABEL[k] : undefined) ?? TOTAL_LABEL[k];

/** Line status badge (SCR-09): manual beats error, error = no usable amount. */
export function lineStatus(l: QuoteLine): "MANUAL" | "ERR" | "AUTO" {
  if (l.override_amount != null) return "MANUAL";
  if (l.effective_amount == null) return "ERR";
  return "AUTO";
}

/** Unit price cell: a ratio line (unit 식: 간접비·제조간접비) shows its rate from the trace as %, since
 * the stored unit price is rounded to the cent (8.9 % would read 0.09). */
export function unitPriceText(l: QuoteLine): string {
  if (l.override_unit_price == null && l.unit === "식" && l.traces[0]?.unit_price != null) return `${Number((Number(l.traces[0].unit_price) * 100).toFixed(4))}%`;
  return won(l.override_unit_price ?? l.calculated_unit_price, 2);
}

/** "1234567.8" -> "1,234,568" (won), "-" for null. Decimal strings, no float math on the value itself. */
export function won(v: string | null | undefined, digits = 0): string {
  if (v == null || v === "") return "-";
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString("ko-KR", { maximumFractionDigits: digits, minimumFractionDigits: 0 }) : v;
}

/** FN-18 "도면에서 보기": the viewer (2D) or model workbench (3D) with the trace sources selected. */
export function sourceLink(t: Trace, documentId: number): string | null {
  if (!Number.isSafeInteger(documentId) || documentId < 1) return null;
  const sel = encodeURIComponent(t.sources.join(","));
  if (t.source_kind === "FEATURE") return `/model/${documentId}?select=${sel}`;
  if (t.source_kind === "EXTERNAL") return null; // Revit / IFC element ids: not in AX-CAD
  if (!t.revision_id || !/^[0-9a-f]{32}$/.test(t.revision_id)) return null;
  const base = `/viewer/${t.revision_id}?doc=${documentId}`;
  return t.source_kind === "ENTITY" ? `${base}&select=${sel}` : base;
}

/** ?select=a,b -> handles (hex) or feature ids; anything else is dropped (URL is user-editable). */
export function parseSelect(raw: string | null, kind: "handle" | "feature"): string[] {
  const re = kind === "handle" ? /^[0-9A-Fa-f]{1,16}$/ : /^[1-9][0-9]{0,17}$/;
  return (raw ?? "").split(",").filter((s) => re.test(s)).slice(0, 5000);
}

/** 재산출: the POST /quotes body that prices the document's current drawing (or model) again. Only
 * what a person typed is carried over; title-block values are read again from that drawing. */
export function recalcBody(q: Quote, currentRevisionId: string | null) {
  const p = q.inputs;
  const typed = (k: "qty" | "material_code" | "thickness_mm") => (p.input_source?.[k] === "TITLE_BLOCK" ? undefined : (p[k] ?? undefined));
  const revision_id = q.revision_id ? (currentRevisionId ?? q.revision_id) : undefined;
  const common = { parent_quote_id: q.quote_id, region: p.region ?? undefined, escalation: p.escalation ?? undefined, scenario: p.scenario ?? undefined };
  if (q.source_kind === "CONSTRUCTION") return { kind: "CONSTRUCTION", revision_id, base_revision_id: p.base_revision_id ?? undefined, height_mm: p.height_mm ?? undefined, ...common };
  return {
    ...(revision_id ? { revision_id } : { document_id: q.document_id, parts: p.parts ?? [] }),
    qty: typed("qty"),
    material_code: typed("material_code"),
    thickness_mm: typed("thickness_mm"),
    ...common,
  };
}

/** GET /quotes/{id}/similar row (core/quote_engine/similarity.py SimilarQuote.to_dict). */
export type SimilarQuote = { quote_id: number; quote_no: string; score: number; material_match: boolean; source_kind: Quote["source_kind"]; total_amount: number };

/** "87%" for a 0..1 cosine score; out-of-range or broken values read as "-". */
export const scoreText = (s: number) => (Number.isFinite(s) && s >= 0 && s <= 1 ? `${Math.round(s * 100)}%` : "-");
