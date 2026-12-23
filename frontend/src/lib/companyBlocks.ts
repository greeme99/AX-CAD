/** 12/22 점검 S2 후속: the company's own parametric block templates (GET/PUT /api/param-blocks,
 * routes_blocks.py, core/dxf/param_blocks.py), edited as JSON by an administrator. The server
 * validates every template; these helpers only shape the text and catch what JSON itself breaks. */
export type TemplateJson = { name: string; builtin?: boolean; category?: string; [k: string]: unknown };

const NAME_RE = /^[A-Z][A-Z0-9_]{0,31}$/;

const withoutFlag = (t: TemplateJson): TemplateJson => {
  const c = { ...t };
  delete c.builtin;
  return c;
};

/** The company templates as the editor shows them (the server's builtin flag left out). */
export function companyText(items: TemplateJson[]): string {
  return JSON.stringify(items.filter((t) => !t.builtin).map(withoutFlag), null, 2);
}

/** The editor's text as the PUT body, or the reason it can't be sent. */
export function parseCompany(text: string, builtinNames: Set<string>): { templates: TemplateJson[] } | { error: string } {
  let data: unknown;
  try {
    data = JSON.parse(text.trim() || "[]");
  } catch (e) {
    return { error: `JSON 형식 오류: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (!Array.isArray(data)) return { error: "맨 바깥은 [ ... ] 목록이어야 합니다" };
  const seen = new Set<string>();
  for (const [i, t] of data.entries()) {
    if (typeof t !== "object" || t === null || Array.isArray(t)) return { error: `${i + 1}번째 항목이 { ... } 템플릿이 아닙니다` };
    const name = (t as { name?: unknown }).name;
    if (typeof name !== "string" || !NAME_RE.test(name)) return { error: `${i + 1}번째 템플릿 이름은 영문 대문자로 시작하는 32자 이내(A-Z, 0-9, _)여야 합니다` };
    if (builtinNames.has(name)) return { error: `${name}은(는) 내장 템플릿 이름입니다. 다른 이름을 쓰세요` };
    if (seen.has(name)) return { error: `템플릿 이름 ${name}이(가) 겹칩니다` };
    seen.add(name);
  }
  return { templates: data as TemplateJson[] };
}

/** A built-in template copied as a starting point: a free name (CO_…) and the 회사 category. */
export function copyBuiltin(t: TemplateJson, taken: Set<string>): TemplateJson {
  const rest = withoutFlag(t);
  const base = `CO_${t.name}`.slice(0, 32);
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base.slice(0, 32 - String(n).length - 1)}_${n}`;
  return { ...rest, name, category: "회사" };
}
