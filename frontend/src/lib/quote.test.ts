import { describe, expect, it } from "vitest";
import { categoryLabel, lineStatus, parseSelect, recalcBody, scoreText, sourceLink, totalLabel, unitPriceText, won, type Quote, type QuoteLine, type Trace } from "./quote";

const line = (over: Partial<QuoteLine> = {}): QuoteLine => ({
  quote_line_id: 1,
  line_no: 1,
  cost_category: "LABOR",
  item_code: "L",
  item_name: "레이저",
  unit: "h",
  calculated_qty: "0.36",
  calculated_unit_price: "35000.00",
  calculated_amount: "12630.00",
  excluded: false,
  override_qty: null,
  override_unit_price: null,
  override_amount: null,
  override_reason: null,
  overridden_by: null,
  effective_amount: "12630.00",
  traces: [],
  ...over,
});
const trace = (over: Partial<Trace> = {}): Trace => ({ source_kind: "ENTITY", sources: ["1A", "2B"], source_count: 2, revision_id: "a".repeat(32), rule_code: "LASER", price_item_code: "L", unit_price: "35000", inputs: {}, formula_text: "x", ...over });

describe("lineStatus", () => {
  it("AUTO / MANUAL / ERR", () => {
    expect(lineStatus(line())).toBe("AUTO");
    expect(lineStatus(line({ override_amount: "1", effective_amount: "1" }))).toBe("MANUAL");
    expect(lineStatus(line({ excluded: true, calculated_amount: null, effective_amount: null }))).toBe("ERR");
  });
});

describe("won", () => {
  it("formats decimal strings", () => {
    expect(won("1234567.80")).toBe("1,234,568");
    expect(won("0.36", 6)).toBe("0.36");
    expect(won(null)).toBe("-");
  });
});

describe("sourceLink / parseSelect (trace highlight)", () => {
  it("2D entities open the viewer with the handles selected", () => {
    expect(sourceLink(trace(), 7)).toBe(`/viewer/${"a".repeat(32)}?doc=7&select=1A%2C2B`);
    expect(sourceLink(trace({ source_kind: "REVISION", sources: ["x"] }), 7)).toBe(`/viewer/${"a".repeat(32)}?doc=7`);
  });
  it("3D features open the model workbench", () => {
    expect(sourceLink(trace({ source_kind: "FEATURE", sources: ["12"], revision_id: null }), 7)).toBe("/model/7?select=12");
    expect(sourceLink(trace({ source_kind: "EXTERNAL", sources: ["331245"] }), 7)).toBeNull();
  });
  it("only well-formed ids survive the URL", () => {
    expect(parseSelect("1A,zz,<x>,2B", "handle")).toEqual(["1A", "2B"]);
    expect(parseSelect("12,0,-3,abc", "feature")).toEqual(["12"]);
    expect(parseSelect(null, "handle")).toEqual([]);
  });
});

describe("sourceLink rejects malformed ids", () => {
  it("returns null instead of building a path", () => {
    expect(sourceLink(trace({ revision_id: "../../admin" }), 7)).toBeNull();
    expect(sourceLink(trace(), Number.NaN)).toBeNull();
  });
});

describe("construction labels (Track 6)", () => {
  it("names the cost statement columns of a construction quote", () => {
    const c = { source_kind: "CONSTRUCTION" as const };
    const p = { source_kind: "REVISION" as const };
    expect(totalLabel(c, "manufacturing_cost")).toBe("순공사원가");
    expect(totalLabel(c, "overhead_cost")).toBe("경비");
    expect(totalLabel(c, "profit")).toBe("이윤");
    expect(totalLabel(p, "manufacturing_cost")).toBe("순제조원가");
    expect(categoryLabel(c, "OVERHEAD")).toBe("경비");
    expect(categoryLabel(p, "OVERHEAD")).toBe("제조간접비");
  });
});

describe("unitPriceText", () => {
  const line = (o: Partial<QuoteLine>) => ({ unit: "m2", override_unit_price: null, calculated_unit_price: "3150.00", traces: [], ...o }) as unknown as QuoteLine;
  it("shows a ratio line's exact rate as percent", () => {
    expect(unitPriceText(line({ unit: "식", calculated_unit_price: "0.09", traces: [{ unit_price: "0.089" } as Trace] }))).toBe("8.9%");
    expect(unitPriceText(line({}))).toBe("3,150");
    expect(unitPriceText(line({ unit: "식", override_unit_price: "1000", traces: [{ unit_price: "0.089" } as Trace] }))).toBe("1,000");
  });
});

describe("recalcBody", () => {
  const quote = (over: Partial<Quote>) => ({ quote_id: 7, source_kind: "REVISION", revision_id: "old", document_id: 3, inputs: {}, ...over }) as Quote;
  it("uses the current revision and carries over only typed values", () => {
    const inputs = { qty: 3, material_code: "SS400", thickness_mm: "2", input_source: { qty: "USER", material_code: "TITLE_BLOCK", thickness_mm: null } };
    expect(JSON.parse(JSON.stringify(recalcBody(quote({ inputs }), "new")))).toEqual({ revision_id: "new", parent_quote_id: 7, qty: 3, thickness_mm: "2" });
  });
  it("a model quote stays on the document, a construction quote keeps its base", () => {
    expect(recalcBody(quote({ source_kind: "DOCUMENT_3D", revision_id: null }), "new")).toMatchObject({ document_id: 3, parts: [], parent_quote_id: 7 });
    expect(recalcBody(quote({ source_kind: "CONSTRUCTION", inputs: { base_revision_id: "b" } }), "new")).toMatchObject({ kind: "CONSTRUCTION", revision_id: "new", base_revision_id: "b" });
  });
});

describe("scoreText", () => {
  it("shows a similarity score as a whole percent", () => {
    expect(scoreText(0.8734)).toBe("87%");
    expect(scoreText(1)).toBe("100%");
    expect(scoreText(0)).toBe("0%");
  });
  it("hides values outside 0..1", () => {
    expect(scoreText(Number.NaN)).toBe("-");
    expect(scoreText(1.2)).toBe("-");
    expect(scoreText(-0.1)).toBe("-");
  });
});
