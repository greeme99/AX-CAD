import type { Prim } from "./curves";
import { extendAt, filletLines, mirrorGeom, offsetGeom, polygonGeom, rectGeom, rotateGeom, scaleGeom, trimAt } from "./edit";
import { arcFrom3Points, toPaths, translate, type Geom } from "./geom";
import { fmt, measureGeom, pathLength, polyArea } from "./measure";
import { breakAt, chamferLines, explodeGeom, extendPolyline, filletCurves, joinGeoms, stretchGeom, trimPolyline } from "./modify";
import type { Pt } from "./view";
import { ROOM_TEXT_DEFAULT, WALL_DEFAULT, WALL_LIMITS, roomGeoms, wallGeoms } from "./wall";

export type Tool =
  | "SELECT" | "LINE" | "CIRCLE" | "ARC" | "PLINE" | "TEXT" | "MOVE" | "COPY"
  | "DIMLINEAR" | "DIMALIGNED" | "DIMANGULAR" | "DIMRADIUS"
  // FreeCAD Draft modify set
  | "RECT" | "POLYGON" | "ROTATE" | "SCALE" | "MIRROR" | "ARRAY" | "ARRAYPOLAR" | "OFFSET" | "FILLET" | "TRIM" | "EXTEND"
  // Track 8 P1-2
  | "CHAMFER" | "EXPLODE" | "JOIN" | "BREAK" | "STRETCH"
  // Track 8 P1-3
  | "DIMDIAMETER" | "DIMBASELINE" | "DIMCONTINUE" | "HATCH" | "BLOCK" | "INSERT"
  | "POINT" | "ELLIPSE" | "SPLINE" | "LEADER" | "SPLIT"
  // P1-4 measuring
  | "DIST" | "AREA" | "LIST"
  // 12/23 Playbook-04: walls by centre line, rooms with name and area
  | "WALL" | "ROOM";
export type Sel = { handle: string; layer: string; geom: Geom }; // editable, unlocked selection
// pts = picks of the in-progress command; n = its number (sides, count, distance, radius);
// target = an entity picked earlier in the command, with where it was picked;
// n2 = a second number (chamfer's second distance); h = text height carried between texts;
// pat = hatch pattern carried between hatches, or the block name of BLOCK / INSERT
export type ToolState = { tool: Tool; pts: Pt[]; n?: number; n2?: number; h?: number; pat?: string; target?: Sel & { at: Pt } };
/** Tools that work on the selection (start refuses without one). */
export const SEL_TOOLS: Tool[] = ["MOVE", "COPY", "ROTATE", "SCALE", "MIRROR", "ARRAY", "ARRAYPOLAR", "EXPLODE", "JOIN", "BLOCK", "LIST"];
/** Selection tools that run as soon as they start (no picks): see runNow. */
export const NOW_TOOLS: Tool[] = ["EXPLODE", "JOIN", "LIST"];
/** Tools whose point picks name an entity: the caller passes the editable entity under the pick as sel[0]. */
export const PICK_TOOLS: Tool[] = ["DIMRADIUS", "DIMDIAMETER", "HATCH", "SPLIT", "FILLET", "TRIM", "EXTEND", "CHAMFER", "BREAK"];
/** Curves of the other entities (for trim/extend), how far an extension may look, and the
 * editable unlocked entities (stretch picks its own set with a crossing window). */
// blocks: names INSERT may use. nextHandle/layer (A4 script replay): the handle the page gives the
// next new entity ("new-N", in order) and its layer, so later picks of a run can name what it made
export type Ctx = { bounds: Prim[]; reach: number; editable?: Sel[]; blocks?: string[]; nextHandle?: number; layer?: string };
export type ToolEvent =
  | { kind: "point"; p: Pt }
  | { kind: "number"; n: number }
  | { kind: "text"; s: string }
  | { kind: "close" }
  | { kind: "option"; s: string } // a command option letter, e.g. ARC [C]enter
  | { kind: "enter" }
  | { kind: "esc" };
// block: a new block definition made of the named entities (the page adds their properties)
export type Result = {
  created?: { geom: Geom; layer?: string }[];
  updated?: { handle: string; geom: Geom }[];
  deleted?: string[];
  block?: { name: string; base: Pt; handles: string[] };
};
export type StepOut = { state: ToolState; prompt: string; results: Result[] };

const EPS = 1e-9;
export const TEXT_HEIGHT = 2.5;
/** Hatch patterns offered by name (all exist in the server's ISO pattern library). */
export const HATCH_PATTERNS = ["SOLID", "ANSI31", "ANSI32", "ANSI37", "AR-CONC", "AR-SAND", "BRICK", "CROSS", "DOTS", "EARTH", "GRAVEL", "HONEY", "NET", "STEEL"];
export const DIM_STEP = 7; // mm between baseline dimension lines (2.5 mm text + gaps)
const dist = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);

const DIM_PROMPTS: Partial<Record<Tool, string[]>> = {
  DIMLINEAR: ["첫 번째 치수 원점 지정", "두 번째 치수 원점 지정", "치수선 위치 지정"],
  DIMALIGNED: ["첫 번째 치수 원점 지정", "두 번째 치수 원점 지정", "치수선 위치 지정"],
  DIMANGULAR: ["각도 중심점 지정", "첫 번째 각도 점 지정", "두 번째 각도 점 지정", "치수 호 위치 지정"],
  DIMRADIUS: ["원 또는 호를 클릭"],
  DIMDIAMETER: ["원 또는 호를 클릭"],
};

/** Error message for the pick just added (pts includes it), null if fine. */
function dimCheck(tool: Tool, pts: Pt[]): string | null {
  const n = pts.length;
  if ((tool === "DIMLINEAR" || tool === "DIMALIGNED") && n === 2 && dist(pts[0], pts[1]) < EPS) return "두 점이 같습니다. 다른 점을 지정하세요";
  if (tool !== "DIMANGULAR" || n < 2) return null;
  if (dist(pts[0], pts[n - 1]) < EPS) return "중심점과 같은 점입니다. 다른 점을 지정하세요";
  if (n === 3) {
    const [u, v] = [[pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]], [pts[2][0] - pts[0][0], pts[2][1] - pts[0][1]]];
    if (Math.abs(u[0] * v[1] - u[1] * v[0]) <= 1e-9 * Math.hypot(...u) * Math.hypot(...v) && u[0] * v[0] + u[1] * v[1] > 0)
      return "두 점이 같은 방향입니다. 다른 점을 지정하세요";
  }
  return null;
}

/** Dimension geom from the confirmed picks + location, or an error message. */
function dimGeom(tool: Tool, pts: Pt[], loc: Pt): Geom | string {
  const [a, b] = pts;
  if (tool === "DIMLINEAR") {
    const m: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    // AutoCAD-like: dimension line placed above/below -> horizontal measurement
    const angle = Math.abs(loc[1] - m[1]) >= Math.abs(loc[0] - m[0]) ? 0 : 90;
    return { type: "DIM_LINEAR", p1: a, p2: b, base: loc, angle };
  }
  if (tool === "DIMALIGNED") {
    const d = dist(a, b);
    const distance = ((loc[0] - a[0]) * -(b[1] - a[1]) + (loc[1] - a[1]) * (b[0] - a[0])) / d; // + = left of p1->p2
    return Math.abs(distance) < EPS ? "치수선 위치가 두 점을 잇는 선 위에 있습니다" : { type: "DIM_ALIGNED", p1: a, p2: b, distance };
  }
  return dist(a, loc) < EPS ? "치수 호 위치가 중심점과 같습니다" : { type: "DIM_ANGULAR", center: a, p1: pts[1], p2: pts[2], base: loc };
}

function promptFor(s: ToolState): string {
  const { tool, pts, n: num, target } = s;
  const n = pts.length;
  switch (tool) {
    case "SELECT":
      return "SELECT  클릭/드래그로 선택 (Shift: 추가, 오른쪽→왼쪽 드래그: 걸침) · 명령 L C A PL REC POL T M CO RO SC MI AR ARP O F CHA TR EX BR J X S DLI DAL DAN DRA DDI DBA DCO H B I PO EL SPL LE SP DI AA LI";
    case "POINT":
      return "POINT  점 위치 지정 · [Esc] 종료";
    case "DIST":
      return n ? "DIST  두 번째 점 지정" : "DIST  첫 번째 점 지정 · [Esc] 종료";
    case "AREA":
      return n < 3 ? `AREA  ${n + 1}번째 꼭짓점 지정` : "AREA  다음 꼭짓점 지정 · [Enter] 계산";
    case "ELLIPSE":
      return ["ELLIPSE  중심점 지정", "ELLIPSE  장축 끝점 지정", "ELLIPSE  단축 반지름 지정 (점 클릭 또는 값 입력)"][n];
    case "SPLINE":
      return n ? "SPLINE  다음 통과점 지정 · [Enter] 완료 · [Esc] 취소" : "SPLINE  첫 통과점 지정";
    case "LEADER":
      return num === 1 ? "LEADER  문자열 입력 (Enter = 문자 없이)" : n ? "LEADER  다음 점 지정 · [Enter] 문자 입력으로" : "LEADER  화살표 끝점 지정";
    case "SPLIT":
      return "SPLIT  나눌 위치를 객체 위에서 클릭 · [Esc] 종료";
    case "BLOCK":
      return s.pat === undefined ? "BLOCK  새 블록 이름 입력" : `BLOCK  '${s.pat}' 기준점 지정 (선택한 객체가 블록으로 바뀝니다)`;
    case "INSERT":
      return s.pat === undefined ? "INSERT  삽입할 블록 이름 입력" : `INSERT  '${s.pat}' 삽입점 지정 · 축척 숫자 (현재 ${num ?? 1}) · [Esc] 종료`;
    case "HATCH":
      return `HATCH  경계(닫힌 폴리라인·원) 클릭 · 패턴 이름 입력 (현재 ${s.pat ?? "ANSI31"}: ${HATCH_PATTERNS.join(" ")}) · 축척 숫자 (현재 ${num ?? 1})`;
    case "DIMBASELINE":
    case "DIMCONTINUE":
      return n < 3 ? `${tool}  ${DIM_PROMPTS.DIMLINEAR![n]}` : `${tool}  다음 치수 원점 지정 · [Enter/Esc] 종료`;
    case "RECT":
      return n ? "RECT  반대쪽 구석점 지정" : "RECT  첫 번째 구석점 지정";
    case "POLYGON":
      return n ? "POLYGON  꼭짓점 지정" : `POLYGON  중심점 지정 · 변의 수 입력 (현재 ${num ?? 6})`;
    case "ROTATE":
      return n ? "ROTATE  회전 각도 입력(도, 반시계 +) 또는 점 지정" : "ROTATE  기준점 지정";
    case "SCALE":
      return n ? "SCALE  배율 입력 (예: 2, 0.5)" : "SCALE  기준점 지정";
    case "MIRROR":
      return n ? "MIRROR  대칭선 두 번째 점 지정 (원본 유지)" : "MIRROR  대칭선 첫 번째 점 지정";
    case "ARRAY":
      return num === undefined ? "ARRAY  개수 입력 (원본 포함 2~500)" : n ? "ARRAY  다음 복사 위치 지정 (간격)" : "ARRAY  기준점 지정";
    case "ARRAYPOLAR":
      return num === undefined ? "ARRAYPOLAR  개수 입력 (원본 포함 2~360)" : "ARRAYPOLAR  회전 중심점 지정";
    case "OFFSET":
      return num === undefined ? "OFFSET  간격 입력 (mm)" : target ? "OFFSET  간격띄울 쪽 클릭" : `OFFSET  객체 클릭 (간격 ${num} mm)`;
    case "FILLET":
      return target ? "FILLET  두 번째 선·호 클릭" : `FILLET  첫 번째 선·호 클릭 · 반지름 입력 (현재 ${num ?? 0} mm)`;
    case "CHAMFER": {
      const d1 = num ?? 0;
      const d2 = s.n2 ?? d1;
      return target ? "CHAMFER  두 번째 선 클릭" : `CHAMFER  첫 번째 선 클릭 · 거리 입력 (현재 ${d1}/${d2} mm, 숫자를 한 번 더 입력하면 두 번째 거리)`;
    }
    case "BREAK":
      return target ? "BREAK  두 번째 끊을 점 지정 · [Enter] 첫 점에서 둘로 나누기" : "BREAK  끊을 객체의 첫 점 클릭";
    case "STRETCH":
      return ["STRETCH  걸침 창 첫 구석 지정", "STRETCH  걸침 창 반대 구석 지정", "STRETCH  기준점 지정", "STRETCH  목표점 지정"][n];
    case "TRIM":
      return "TRIM  잘라낼 부분 클릭 (경계: 다른 모든 객체) · [Esc] 종료";
    case "EXTEND":
      return "EXTEND  연장할 끝 쪽 클릭 (경계: 다른 모든 객체) · [Esc] 종료";
    case "LINE":
      return n ? "LINE  다음 점 지정 또는 [Enter/Esc] 종료" : "LINE  시작점 지정";
    case "CIRCLE":
      return n ? "CIRCLE  반지름 지정 (점 클릭 또는 값 입력)" : "CIRCLE  중심점 지정";
    case "ARC":
      return num === 1
        ? ["ARC  중심점 지정", "ARC  시작점 지정", "ARC  끝점 지정 (반시계 방향)"][n]
        : ["ARC  첫 번째 점 지정 · [C] 중심점·시작점·끝점 방식", "ARC  두 번째 점 지정", "ARC  세 번째 점 지정"][n];
    case "PLINE":
      return n ? "PLINE  다음 점 지정 · [C] 닫기 · [Enter] 완료 · [Esc] 취소" : "PLINE  시작점 지정";
    case "WALL":
      return n
        ? `WALL  다음 중심선 점 지정 · [C] 닫기 · [Enter] 완료 · 두께 숫자 (현재 ${num ?? WALL_DEFAULT} mm)`
        : `WALL  벽 중심선 시작점 지정 · 두께 숫자 입력 (현재 ${num ?? WALL_DEFAULT} mm)`;
    case "ROOM":
      if (naming(s)) return "ROOM  실 이름 입력 후 Enter (예: 거실)";
      return n < 3
        ? `ROOM  실 윤곽 ${n + 1}번째 꼭짓점 지정 (벽 안쪽 면) · 문자 높이 숫자 (현재 ${num ?? ROOM_TEXT_DEFAULT} mm)`
        : "ROOM  다음 꼭짓점 지정 · [C]/[Enter] 닫고 이름 입력";
    case "TEXT":
      return !n ? "TEXT  삽입점 지정" : num === undefined ? `TEXT  문자 높이 입력 (Enter = ${s.h ?? TEXT_HEIGHT} mm)` : "TEXT  문자열 입력 후 Enter";
    case "MOVE":
    case "COPY":
      return n ? `${tool}  목표점 지정` : `${tool}  기준점 지정`;
    default:
      return `${tool}  ${DIM_PROMPTS[tool]![n]}`;
  }
}

/** ROOM after its outline is closed: the next input is the room's name. */
const naming = (s: ToolState) => s.tool === "ROOM" && s.n2 === 1 && s.pts.length >= 3;

export function start(tool: Tool, selCount: number): StepOut {
  if (SEL_TOOLS.includes(tool) && selCount === 0)
    return { state: { tool: "SELECT", pts: [] }, prompt: `${tool}  먼저 객체를 선택하세요`, results: [] };
  const state = { tool, pts: [] };
  return { state, prompt: promptFor(state), results: [] };
}

export function step(s: ToolState, ev: ToolEvent, sel: Sel[], ctx: Ctx = { bounds: [], reach: 0 }): StepOut {
  const go = (pts: Pt[], results: Result[] = [], tool: Tool = s.tool, extra: Partial<ToolState> = { n: s.n, n2: s.n2, h: s.h, pat: s.pat }): StepOut => {
    const state = { tool, pts, ...extra };
    return { state, prompt: promptFor(state), results };
  };
  const keepN = (results: Result[] = []) => go([], results, s.tool, { n: s.n, n2: s.n2, h: s.h, pat: s.pat }); // repeatable commands
  const others = (h: string) => ctx.bounds.filter((b) => b.h !== h);
  // replacement of one entity by 1..n geoms: same type updates in place, otherwise delete + create
  const replace = (t: Sel, geoms: Geom[]): Result[] =>
    geoms[0].type === t.geom.type
      ? [{ updated: [{ handle: t.handle, geom: geoms[0] }], created: geoms.slice(1).map((geom) => ({ geom, layer: t.layer })) }]
      : [{ deleted: [t.handle], created: geoms.map((geom) => ({ geom, layer: t.layer })) }];
  const reject = (msg: string): StepOut => ({ state: s, prompt: `${s.tool}  ${msg}`, results: [] });
  const end = () => go([], [], "SELECT");
  const make = (geom: Geom): Result[] => [{ created: [{ geom }] }];
  const last = s.pts[s.pts.length - 1];

  if (s.tool === "SELECT") return go([]);
  if (ev.kind === "esc" && s.tool === "LEADER" && s.n === 1) return go([], [], "LEADER", { h: s.h }); // drop the unfinished leader
  if (ev.kind === "esc") return s.tool === "LINE" || !last ? end() : go([]);
  if (ev.kind === "enter" && !last && !(s.tool === "BREAK" && s.target)) return end(); // BREAK: Enter = split at its first pick

  switch (s.tool) {
    case "LINE":
      if (ev.kind === "enter") return end();
      if (ev.kind !== "point") break;
      if (!last) return go([ev.p]);
      if (dist(last, ev.p) < EPS) return reject("길이 0인 선은 만들 수 없습니다. 다른 점을 지정하세요");
      return go([ev.p], make({ type: "LINE", start: last, end: ev.p }));
    case "CIRCLE": {
      if (ev.kind === "point" && !last) return go([ev.p]);
      if (ev.kind !== "point" && ev.kind !== "number") break;
      if (!last) return reject("중심점을 먼저 지정하세요");
      const r = ev.kind === "point" ? dist(last, ev.p) : ev.n;
      if (!(r > EPS)) return reject("반지름은 0보다 커야 합니다");
      return go([], make({ type: "CIRCLE", center: last, radius: r }));
    }
    case "ARC": {
      if (ev.kind === "option" && !last && ev.s === "C") return go([], [], "ARC", { n: 1 });
      if (ev.kind !== "point") break;
      if (s.pts.length < 2) {
        if (s.n === 1 && last && dist(last, ev.p) < EPS) return reject("중심과 다른 점을 지정하세요");
        return go([...s.pts, ev.p]);
      }
      if (s.n === 1) {
        const arc = arcFromCenter(s.pts[0], s.pts[1], ev.p);
        return arc ? go([], make(arc)) : reject("중심과 다른 끝점을 지정하세요");
      }
      const arc = arcFrom3Points(s.pts[0], s.pts[1], ev.p);
      return arc ? go([], make(arc)) : reject("세 점이 일직선입니다. 세 번째 점을 다시 지정하세요");
    }
    case "PLINE": {
      const commit = (closed: boolean) =>
        go([], make({ type: "LWPOLYLINE", points: s.pts.map(([x, y]) => [x, y, 0]), closed }));
      if (ev.kind === "point") {
        if (last && dist(last, ev.p) < EPS) return reject("직전 점과 같은 점입니다");
        return go([...s.pts, ev.p]);
      }
      if (ev.kind === "close") return s.pts.length >= 3 ? commit(true) : reject("닫으려면 점이 3개 이상 필요합니다");
      if (ev.kind === "enter") return s.pts.length >= 2 ? commit(false) : reject("점이 2개 이상 필요합니다");
      break;
    }
    case "WALL": {
      if (ev.kind === "number")
        return ev.n >= WALL_LIMITS.min && ev.n <= WALL_LIMITS.max ? go(s.pts, [], "WALL", { n: ev.n }) : reject(`벽 두께는 ${WALL_LIMITS.min}~${WALL_LIMITS.max.toLocaleString("ko-KR")} mm입니다`);
      if (ev.kind === "point") {
        if (last && dist(last, ev.p) < EPS) return reject("직전 점과 같은 점입니다");
        return go([...s.pts, ev.p]);
      }
      if (ev.kind !== "close" && ev.kind !== "enter") break;
      const g = wallGeoms(s.pts, s.n ?? WALL_DEFAULT, ev.kind === "close");
      return typeof g === "string" ? reject(g) : go([], [{ created: g.map((geom) => ({ geom })) }], "WALL", { n: s.n });
    }
    case "ROOM": {
      if (naming(s)) {
        if (ev.kind !== "text" && ev.kind !== "enter") return reject("실 이름을 입력하세요");
        const g = roomGeoms(s.pts, ev.kind === "text" ? ev.s : "", s.n ?? ROOM_TEXT_DEFAULT);
        return typeof g === "string" ? reject(g) : go([], [{ created: g.map((geom) => ({ geom })) }], "ROOM", { n: s.n });
      }
      if (ev.kind === "number") return ev.n > 0 && ev.n <= 1e4 ? go(s.pts, [], "ROOM", { n: ev.n }) : reject("문자 높이는 0보다 크고 10,000 mm 이하입니다");
      if (ev.kind === "point") {
        if (last && dist(last, ev.p) < EPS) return reject("직전 점과 같은 점입니다");
        return go([...s.pts, ev.p], [], "ROOM", { n: s.n });
      }
      if (ev.kind === "close" || ev.kind === "enter") return s.pts.length >= 3 ? go(s.pts, [], "ROOM", { n: s.n, n2: 1 }) : reject("닫으려면 점이 3개 이상 필요합니다");
      break;
    }
    case "TEXT":
      if (ev.kind === "point") return go([ev.p], [], "TEXT", { h: s.h });
      if (!last) return reject("삽입점을 먼저 지정하세요");
      if (s.n === undefined) {
        // height first (AutoCAD order), Enter keeps the last one
        const hgt = ev.kind === "number" ? ev.n : ev.kind === "enter" ? (s.h ?? TEXT_HEIGHT) : NaN;
        if (!(hgt > 0 && hgt <= 1e4)) return reject("문자 높이는 0보다 큰 숫자입니다");
        return go(s.pts, [], "TEXT", { n: hgt, h: hgt });
      }
      if (ev.kind === "enter" || ev.kind === "text") {
        const value = ev.kind === "text" ? ev.s.trim() : "";
        if (!value) return reject("문자열이 비어 있습니다");
        return go([], make({ type: "TEXT", insert: last, height: s.n, value, rotation: 0 }), "TEXT", { h: s.n });
      }
      break;
    case "MOVE":
    case "COPY": {
      if (ev.kind !== "point") break;
      if (!last) return go([ev.p]);
      const dx = ev.p[0] - last[0];
      const dy = ev.p[1] - last[1];
      if (Math.hypot(dx, dy) < EPS) return reject("이동 거리가 0입니다. 다른 목표점을 지정하세요");
      if (!sel.length) return reject("선택된 객체가 없습니다");
      const results: Result[] =
        s.tool === "MOVE"
          ? [{ updated: sel.map((e) => ({ handle: e.handle, geom: translate(e.geom, dx, dy) })) }]
          : [{ created: sel.map((e) => ({ geom: translate(e.geom, dx, dy), layer: e.layer })) }];
      return go([], results, "SELECT");
    }
    case "DIMLINEAR":
    case "DIMALIGNED":
    case "DIMANGULAR": {
      if (ev.kind !== "point") break;
      const pts = [...s.pts, ev.p];
      if (pts.length <= (s.tool === "DIMANGULAR" ? 3 : 2)) {
        const err = dimCheck(s.tool, pts);
        return err ? reject(err) : go(pts);
      }
      const g = dimGeom(s.tool, s.pts, ev.p);
      return typeof g === "string" ? reject(g) : go([], make(g));
    }
    case "RECT": {
      if (ev.kind !== "point") break;
      if (!last) return go([ev.p]);
      const g = rectGeom(last, ev.p);
      return g ? go([], make(g)) : reject("가로·세로가 0이 아닌 점을 지정하세요");
    }
    case "POLYGON": {
      if (ev.kind === "number" && !last)
        return Number.isInteger(ev.n) && ev.n >= 3 && ev.n <= 64 ? go([], [], "POLYGON", { n: ev.n }) : reject("변의 수는 3~64 정수입니다");
      if (ev.kind !== "point") break;
      if (!last) return go([ev.p]);
      const g = polygonGeom(last, ev.p, s.n ?? 6);
      return g ? go([], make(g)) : reject("중심과 다른 점을 지정하세요");
    }
    case "ROTATE":
    case "SCALE": {
      if (ev.kind === "point" && !last) return go([ev.p]);
      if (!last || !sel.length) return reject("기준점을 먼저 지정하세요");
      let v: number;
      if (s.tool === "ROTATE" && ev.kind === "point") {
        if (dist(last, ev.p) < EPS) return reject("기준점과 다른 점을 지정하세요");
        v = (Math.atan2(ev.p[1] - last[1], ev.p[0] - last[0]) * 180) / Math.PI;
      } else if (ev.kind === "number") v = ev.n;
      else break;
      if (s.tool === "SCALE" && !(v > 0 && v <= 1e4)) return reject("배율은 0보다 큰 값이어야 합니다");
      if (s.tool === "ROTATE" && Math.abs(v % 360) < EPS) return reject("회전 각도가 0입니다");
      const f = (g: Geom) => (s.tool === "ROTATE" ? rotateGeom(g, last, v) : scaleGeom(g, last, v));
      return go([], [{ updated: sel.map((e) => ({ handle: e.handle, geom: f(e.geom) })) }], "SELECT");
    }
    case "MIRROR": {
      if (ev.kind !== "point") break;
      if (!last) return go([ev.p]);
      if (dist(last, ev.p) < EPS) return reject("대칭선의 두 점이 같습니다");
      return go([], [{ created: sel.map((e) => ({ geom: mirrorGeom(e.geom, last, ev.p), layer: e.layer })) }], "SELECT");
    }
    case "ARRAY":
    case "ARRAYPOLAR": {
      const max = s.tool === "ARRAY" ? 500 : 360;
      if (s.n === undefined) {
        if (ev.kind !== "number") return reject("개수를 먼저 입력하세요");
        if (!Number.isInteger(ev.n) || ev.n < 2 || ev.n > max) return reject(`개수는 2~${max} 정수입니다`);
        if ((ev.n - 1) * sel.length > 10000) return reject("한 번에 만들 수 있는 객체는 10,000개까지입니다");
        return go([], [], s.tool, { n: ev.n });
      }
      if (ev.kind !== "point") break;
      const k = Array.from({ length: s.n - 1 }, (_, i) => i + 1);
      if (s.tool === "ARRAYPOLAR")
        return go([], [{ created: k.flatMap((i) => sel.map((e) => ({ geom: rotateGeom(e.geom, ev.p, (360 * i) / s.n!), layer: e.layer }))) }], "SELECT");
      if (!last) return go([ev.p]);
      const [dx, dy] = [ev.p[0] - last[0], ev.p[1] - last[1]];
      if (Math.hypot(dx, dy) < EPS) return reject("간격이 0입니다");
      return go([], [{ created: k.flatMap((i) => sel.map((e) => ({ geom: translate(e.geom, dx * i, dy * i), layer: e.layer }))) }], "SELECT");
    }
    case "OFFSET": {
      if (s.n === undefined || (ev.kind === "number" && !s.target)) {
        if (ev.kind !== "number") return reject("간격을 먼저 입력하세요");
        return ev.n > 0 && ev.n <= 1e6 ? go([], [], "OFFSET", { n: ev.n }) : reject("간격은 0보다 커야 합니다");
      }
      if (ev.kind !== "point") break;
      if (!s.target) {
        const t = sel[0];
        if (!t) return reject("간격띄울 객체를 클릭하세요");
        return go([], [], "OFFSET", { n: s.n, target: { ...t, at: ev.p } });
      }
      const g = offsetGeom(s.target.geom, s.n, ev.p);
      return typeof g === "string" ? reject(g) : keepN([{ created: [{ geom: g, layer: s.target.layer }] }]);
    }
    case "FILLET": {
      if (ev.kind === "number" && !s.target) return ev.n >= 0 && ev.n <= 1e6 ? go([], [], "FILLET", { n: ev.n }) : reject("반지름은 0 이상입니다");
      if (ev.kind !== "point") break;
      const t = sel[0];
      if (t?.geom.type !== "LINE" && t?.geom.type !== "ARC") return reject("선(LINE) 또는 호(ARC)를 클릭하세요");
      if (!s.target) return go([], [], "FILLET", { n: s.n, target: { ...t, at: ev.p } });
      if (t.handle === s.target.handle) return reject("다른 객체를 클릭하세요");
      const first = s.target.geom;
      if (first.type === "LINE" && t.geom.type === "LINE") {
        const r = filletLines(first, s.target.at, t.geom, ev.p, s.n ?? 0);
        if (typeof r === "string") return reject(r);
        const results: Result[] = [{ updated: [{ handle: s.target.handle, geom: r.l1 }, { handle: t.handle, geom: r.l2 }] }];
        if (r.arc) results.push({ created: [{ geom: r.arc, layer: s.target.layer }] });
        return keepN(results);
      }
      const r = filletCurves(first, s.target.at, t.geom, ev.p, s.n ?? 0);
      if (typeof r === "string") return reject(r);
      return keepN([{ updated: [{ handle: s.target.handle, geom: r.g1 }, { handle: t.handle, geom: r.g2 }], created: [{ geom: r.arc, layer: s.target.layer }] }]);
    }
    case "CHAMFER": {
      if (ev.kind === "number" && !s.target) {
        if (!(ev.n >= 0 && ev.n <= 1e6)) return reject("거리는 0 이상입니다");
        // the first number sets both distances, a second one right after sets the second distance
        return s.n !== undefined && s.n2 === undefined ? go([], [], "CHAMFER", { n: s.n, n2: ev.n }) : go([], [], "CHAMFER", { n: ev.n });
      }
      if (ev.kind !== "point") break;
      const t = sel[0];
      if (t?.geom.type !== "LINE") return reject("선(LINE)을 클릭하세요");
      if (!s.target) return go([], [], "CHAMFER", { n: s.n, n2: s.n2, target: { ...t, at: ev.p } });
      if (t.handle === s.target.handle) return reject("다른 선을 클릭하세요");
      const d1 = s.n ?? 0;
      const r = chamferLines(s.target.geom as Extract<Geom, { type: "LINE" }>, s.target.at, t.geom, ev.p, d1, s.n2 ?? d1);
      if (typeof r === "string") return reject(r);
      const results: Result[] = [{ updated: [{ handle: s.target.handle, geom: r.l1 }, { handle: t.handle, geom: r.l2 }] }];
      if (r.edge) results.push({ created: [{ geom: r.edge, layer: s.target.layer }] });
      return keepN(results);
    }
    case "BREAK": {
      if (ev.kind === "enter" && s.target) {
        const r = breakAt(s.target.geom, s.target.at, s.target.at);
        return typeof r === "string" ? reject(r) : keepN(replace(s.target, r));
      }
      if (ev.kind !== "point") break;
      if (!s.target) {
        const t = sel[0];
        if (!t || !["LINE", "ARC", "CIRCLE", "LWPOLYLINE"].includes(t.geom.type)) return reject("선·호·원·폴리라인을 클릭하세요");
        return go([], [], "BREAK", { target: { ...t, at: ev.p } });
      }
      const r = breakAt(s.target.geom, s.target.at, ev.p);
      return typeof r === "string" ? reject(r) : keepN(replace(s.target, r));
    }
    case "STRETCH": {
      if (ev.kind !== "point") break;
      if (s.pts.length < 3) {
        if (s.pts.length === 1 && (Math.abs(ev.p[0] - last[0]) < EPS || Math.abs(ev.p[1] - last[1]) < EPS)) return reject("가로·세로가 0이 아닌 창을 지정하세요");
        return go([...s.pts, ev.p]);
      }
      const [lo, hi] = box(s.pts[0], s.pts[1]);
      const [dx, dy] = [ev.p[0] - last[0], ev.p[1] - last[1]];
      if (Math.hypot(dx, dy) < EPS) return reject("이동 거리가 0입니다");
      const updated = (ctx.editable ?? []).flatMap((e) => {
        const g = stretchGeom(e.geom, lo, hi, dx, dy);
        return g ? [{ handle: e.handle, geom: g }] : [];
      });
      return updated.length ? go([], [{ updated }], "SELECT") : reject("창 안에 늘릴 객체가 없습니다");
    }
    case "TRIM":
    case "EXTEND": {
      if (ev.kind !== "point") break;
      const t = sel[0];
      if (!t) return reject(s.tool === "TRIM" ? "잘라낼 객체를 클릭하세요" : "연장할 객체를 클릭하세요");
      if (s.tool === "TRIM") {
        const r = t.geom.type === "LWPOLYLINE" ? trimPolyline(t.geom, ev.p, others(t.handle)) : trimAt(t.geom, ev.p, others(t.handle));
        if (typeof r === "string") return reject(r);
        return keepN(r.length ? replace(t, r) : [{ deleted: [t.handle] }]);
      }
      const g = t.geom.type === "LWPOLYLINE" ? extendPolyline(t.geom, ev.p, others(t.handle), ctx.reach) : extendAt(t.geom, ev.p, others(t.handle), ctx.reach);
      return typeof g === "string" ? reject(g) : keepN([{ updated: [{ handle: t.handle, geom: g }] }]);
    }
    case "POINT":
      if (ev.kind !== "point") break;
      return keepN(make({ type: "POINT", point: ev.p }));
    case "DIST": {
      if (ev.kind !== "point") break;
      if (!last) return go([ev.p]);
      const [dx, dy] = [ev.p[0] - last[0], ev.p[1] - last[1]];
      const ang = (((Math.atan2(dy, dx) * 180) / Math.PI) % 360 + 360) % 360;
      return { state: { tool: "DIST", pts: [] }, prompt: `DIST  거리 ${fmt(Math.hypot(dx, dy))} mm · ΔX ${fmt(dx)} · ΔY ${fmt(dy)} · 각도 ${fmt(ang)}° — 다음 첫 점 지정`, results: [] };
    }
    case "AREA": {
      if (ev.kind === "point") return last && dist(last, ev.p) < EPS ? reject("직전 점과 같은 점입니다") : go([...s.pts, ev.p]);
      if (ev.kind !== "enter") break;
      if (s.pts.length < 3) return reject("꼭짓점이 3개 이상 필요합니다");
      const per = pathLength([[...s.pts, s.pts[0]]]);
      return { state: { tool: "AREA", pts: [] }, prompt: `AREA  면적 ${fmt(polyArea(s.pts))} mm² · 둘레 ${fmt(per)} mm — 다음 첫 꼭짓점 지정`, results: [] };
    }
    case "ELLIPSE": {
      if (ev.kind === "point" && s.pts.length < 2) {
        if (last && dist(last, ev.p) < EPS) return reject("중심과 다른 점을 지정하세요");
        return go([...s.pts, ev.p]);
      }
      if (s.pts.length < 2 || (ev.kind !== "point" && ev.kind !== "number")) break;
      const g = ellipseGeom(s.pts[0], s.pts[1], ev.kind === "point" ? ev.p : ev.n);
      return typeof g === "string" ? reject(g) : go([], make(g));
    }
    case "SPLINE":
    case "LEADER": {
      if (s.tool === "LEADER" && s.n === 1) {
        if (ev.kind !== "text" && ev.kind !== "enter") break;
        const value = ev.kind === "text" ? ev.s.trim() : "";
        const h = s.h ?? TEXT_HEIGHT;
        // with a note: one MULTILEADER (leader and text move together); without: a plain LEADER
        const geom: Geom = value ? { type: "MULTILEADER", vertices: s.pts, value, height: h } : { type: "LEADER", vertices: s.pts };
        return go([], [{ created: [{ geom }] }], "LEADER", { h });
      }
      if (ev.kind === "point") return last && dist(last, ev.p) < EPS ? reject("직전 점과 같은 점입니다") : go([...s.pts, ev.p]);
      if (ev.kind !== "enter") break;
      if (s.pts.length < 2) return reject("점이 2개 이상 필요합니다");
      if (s.tool === "LEADER") return go(s.pts, [], "LEADER", { n: 1, h: s.h });
      return go([], make({ type: "SPLINE", fit: s.pts }));
    }
    case "SPLIT": {
      if (ev.kind !== "point") break;
      const t = sel[0];
      if (!t || !["LINE", "ARC", "LWPOLYLINE"].includes(t.geom.type)) return reject("선·호·폴리라인 위를 클릭하세요");
      const r = breakAt(t.geom, ev.p, ev.p);
      return typeof r === "string" ? reject(r) : keepN(replace(t, r));
    }
    case "BLOCK":
    case "INSERT": {
      if (s.pat === undefined) {
        if (ev.kind !== "text") return reject("블록 이름을 먼저 입력하세요");
        const name = ev.s.trim();
        const known = (ctx.blocks ?? []).some((b) => b.toUpperCase() === name.toUpperCase());
        if (!/^[^<>/\\":;?*|=`]{1,255}$/.test(name)) return reject("사용할 수 없는 블록 이름입니다");
        if (s.tool === "BLOCK" && known) return reject("같은 이름의 블록이 있습니다");
        if (s.tool === "INSERT" && !known) return reject("도면에 없는 블록입니다");
        return go([], [], s.tool, { pat: name });
      }
      if (s.tool === "INSERT" && ev.kind === "number")
        return ev.n !== 0 && Math.abs(ev.n) <= 1e6 ? go([], [], "INSERT", { pat: s.pat, n: ev.n }) : reject("축척은 0이 아닌 숫자입니다");
      if (ev.kind !== "point") break;
      if (s.tool === "INSERT") {
        const k = s.n ?? 1;
        return keepN([{ created: [{ geom: { type: "INSERT", name: s.pat, insert: ev.p, xscale: k, yscale: k, rotation: 0 } }] }]);
      }
      if (!sel.length) return reject("블록으로 만들 객체가 없습니다");
      // C-3: block references may go in too (the page carries their attribute values; the server
      // refuses a block that would contain itself)
      const insert: Geom = { type: "INSERT", name: s.pat, insert: ev.p, xscale: 1, yscale: 1, rotation: 0 };
      const handles = sel.map((e) => e.handle);
      return go([], [{ block: { name: s.pat, base: ev.p, handles }, deleted: handles, created: [{ geom: insert, layer: sel[0].layer }] }], "SELECT");
    }
    case "HATCH": {
      if (ev.kind === "option") return HATCH_PATTERNS.includes(ev.s) ? go([], [], "HATCH", { n: s.n, pat: ev.s }) : reject("알 수 없는 패턴입니다");
      if (ev.kind === "number") return ev.n >= 0.01 && ev.n <= 1000 ? go([], [], "HATCH", { n: ev.n, pat: s.pat }) : reject("축척은 0.01~1000입니다");
      if (ev.kind !== "point") break;
      const t = sel[0];
      const boundary = t ? hatchBoundary(t.geom) : null;
      if (!t || !boundary) return reject("닫힌 폴리라인 또는 원을 클릭하세요");
      return keepN([{ created: [{ geom: { type: "HATCH", boundary, pattern: s.pat ?? "ANSI31", scale: s.n ?? 1, angle: 0 }, layer: t.layer }] }]);
    }
    case "DIMBASELINE":
    case "DIMCONTINUE": {
      if (ev.kind === "enter") return end();
      if (ev.kind !== "point") break;
      if (s.pts.length < 3) {
        const pts = [...s.pts, ev.p];
        if (pts.length < 3) {
          const err = dimCheck("DIMLINEAR", pts);
          return err ? reject(err) : go(pts);
        }
        const g = dimGeom("DIMLINEAR", s.pts, ev.p) as Extract<Geom, { type: "DIM_LINEAR" }>;
        return go(pts, make(g), s.tool, { n: g.angle, n2: 0 }); // n = angle of the series, n2 = baseline count
      }
      const g = seriesDim(s, ev.p);
      if (typeof g === "string") return reject(g);
      // baseline keeps the first origin and steps outwards; continue chains from the last origin
      const pts = s.tool === "DIMBASELINE" ? s.pts : [s.pts[0], ev.p, s.pts[2]];
      return go(pts, make(g), s.tool, { n: s.n, n2: (s.n2 ?? 0) + 1 });
    }
    case "DIMRADIUS":
    case "DIMDIAMETER": {
      if (ev.kind !== "point") break;
      const c = sel[0]?.geom; // caller passes the entity under the pick
      if (c?.type !== "CIRCLE" && c?.type !== "ARC") return reject("원 또는 호만 선택할 수 있습니다");
      if (!(c.radius > EPS)) return reject("반지름은 0보다 커야 합니다");
      if (dist(c.center, ev.p) < EPS) return reject("중심이 아닌 위치를 클릭하세요");
      const angle = (Math.atan2(ev.p[1] - c.center[1], ev.p[0] - c.center[0]) * 180) / Math.PI;
      const type = s.tool === "DIMRADIUS" ? "DIM_RADIUS" : "DIM_DIAMETER";
      return go([], make({ type, center: c.center, radius: c.radius, angle }));
    }
  }
  return reject("지원하지 않는 입력입니다");
}

/** Rubber-band paths (world mm) for the in-progress command. */
export function preview(s: ToolState, cur: Pt, sel: Sel[]): Pt[][] {
  const last = s.pts[s.pts.length - 1];
  if (!last) return [];
  switch (s.tool) {
    case "LINE":
    case "PLINE":
      return [[...s.pts, cur]];
    case "CIRCLE":
      return dist(last, cur) > EPS ? toPaths({ type: "CIRCLE", center: last, radius: dist(last, cur) }) : [];
    case "ARC": {
      const arc = s.pts.length === 2 ? (s.n === 1 ? arcFromCenter(s.pts[0], s.pts[1], cur) : arcFrom3Points(s.pts[0], s.pts[1], cur)) : null;
      return arc ? toPaths(arc) : [[...s.pts, cur]];
    }
    case "ELLIPSE": {
      if (s.pts.length < 2) return [[last, cur]];
      const g = ellipseGeom(s.pts[0], s.pts[1], cur);
      return typeof g === "string" ? [] : toPaths(g);
    }
    case "SPLINE":
      return toPaths({ type: "SPLINE", fit: [...s.pts, cur] });
    case "LEADER":
      return s.n === 1 ? [s.pts] : [[...s.pts, cur]];
    case "DIST":
      return [[last, cur]];
    case "AREA":
      return [[...s.pts, cur, s.pts[0]]];
    case "ROOM":
      return naming(s) ? [[...s.pts, s.pts[0]]] : [[...s.pts, cur, s.pts[0]]];
    case "WALL": {
      const g = wallGeoms([...s.pts, cur], s.n ?? WALL_DEFAULT, false);
      return [[...s.pts, cur], ...(typeof g === "string" ? [] : g.flatMap(toPaths))];
    }
    case "STRETCH": {
      const [lo, hi] = box(s.pts[0], s.pts.length > 1 ? s.pts[1] : cur);
      const frame: Pt[] = [lo, [hi[0], lo[1]], hi, [lo[0], hi[1]], lo];
      if (s.pts.length < 3) return [frame];
      return [frame, [last, cur]];
    }
    case "MOVE":
    case "COPY":
      return [[last, cur], ...sel.flatMap((e) => toPaths(translate(e.geom, cur[0] - last[0], cur[1] - last[1])))];
    case "RECT": {
      const g = rectGeom(last, cur);
      return g ? toPaths(g) : [];
    }
    case "POLYGON": {
      const g = polygonGeom(last, cur, s.n ?? 6);
      return g ? toPaths(g) : [];
    }
    case "ROTATE": {
      if (dist(last, cur) < EPS) return [];
      const a = (Math.atan2(cur[1] - last[1], cur[0] - last[0]) * 180) / Math.PI;
      return [[last, cur], ...sel.flatMap((e) => toPaths(rotateGeom(e.geom, last, a)))];
    }
    case "MIRROR":
      return dist(last, cur) < EPS ? [] : [[last, cur], ...sel.flatMap((e) => toPaths(mirrorGeom(e.geom, last, cur)))];
    case "ARRAY": {
      const n = s.n ?? 2;
      const [dx, dy] = [cur[0] - last[0], cur[1] - last[1]];
      return [[last, cur], ...Array.from({ length: n - 1 }, (_, i) => sel.flatMap((e) => toPaths(translate(e.geom, dx * (i + 1), dy * (i + 1))))).flat()];
    }
    case "DIMBASELINE":
    case "DIMCONTINUE": {
      if (s.pts.length < 2) return [[last, cur]];
      const g = s.pts.length === 2 ? dimGeom("DIMLINEAR", s.pts, cur) : seriesDim(s, cur);
      return typeof g === "string" ? [] : toPaths(g);
    }
    case "DIMLINEAR":
    case "DIMALIGNED":
    case "DIMANGULAR": {
      if (s.pts.length < (s.tool === "DIMANGULAR" ? 3 : 2)) return [[last, cur]];
      const g = dimGeom(s.tool, s.pts, cur);
      return typeof g === "string" ? [] : toPaths(g);
    }
    default:
      return [];
  }
}

export type Parsed = { ev: ToolEvent } | { tool: Tool } | { error: string };
/** Aliases the user loaded from the PC library file acad.pgp (see aliases.ts); empty by default. */
export const USER_ALIAS = new Map<string, Tool>();
export const ALIAS: Record<string, Tool> = {
  V: "SELECT", SELECT: "SELECT", L: "LINE", LINE: "LINE", C: "CIRCLE", CIRCLE: "CIRCLE", A: "ARC", ARC: "ARC",
  PL: "PLINE", PLINE: "PLINE", T: "TEXT", TEXT: "TEXT", M: "MOVE", MOVE: "MOVE", CO: "COPY", COPY: "COPY",
  DLI: "DIMLINEAR", DAL: "DIMALIGNED", DAN: "DIMANGULAR", DRA: "DIMRADIUS",
  DDI: "DIMDIAMETER", DBA: "DIMBASELINE", DCO: "DIMCONTINUE",
  REC: "RECT", RECT: "RECT", POL: "POLYGON", POLYGON: "POLYGON", RO: "ROTATE", ROTATE: "ROTATE", SC: "SCALE", SCALE: "SCALE",
  MI: "MIRROR", MIRROR: "MIRROR", AR: "ARRAY", ARRAY: "ARRAY", ARP: "ARRAYPOLAR", ARRAYPOLAR: "ARRAYPOLAR",
  O: "OFFSET", OFFSET: "OFFSET", F: "FILLET", FILLET: "FILLET", TR: "TRIM", TRIM: "TRIM", EX: "EXTEND", EXTEND: "EXTEND",
  CHA: "CHAMFER", CHAMFER: "CHAMFER", X: "EXPLODE", EXPLODE: "EXPLODE", J: "JOIN", JOIN: "JOIN", BR: "BREAK", BREAK: "BREAK",
  S: "STRETCH", STRETCH: "STRETCH", H: "HATCH", HATCH: "HATCH", B: "BLOCK", BLOCK: "BLOCK", I: "INSERT", INSERT: "INSERT",
  PO: "POINT", POINT: "POINT", EL: "ELLIPSE", ELLIPSE: "ELLIPSE", SPL: "SPLINE", SPLINE: "SPLINE",
  LE: "LEADER", LEADER: "LEADER", SP: "SPLIT", SPLIT: "SPLIT",
  DI: "DIST", DIST: "DIST", AA: "AREA", AREA: "AREA", LI: "LIST", LIST: "LIST",
  WA: "WALL", WALL: "WALL", RM: "ROOM", ROOM: "ROOM",
};
const N = "[-+]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)"; // no nested quantifiers: linear on bad input
const COORD = new RegExp(`^(@)?(${N})\\s*,\\s*(${N})$`);
const POLAR = new RegExp(`^(@)?(${N})\\s*<\\s*(${N})$`); // distance<angle (deg CCW)
const NUM = new RegExp(`^${N}$`);

/** Command prompt text -> reducer event, tool switch, or error. */
export function parseInput(raw: string, s: ToolState): Parsed {
  const t = raw.trim();
  if (t === "^C") return { ev: { kind: "esc" } }; // cancel, as in AutoCAD menus and scripts (A4 journal)
  if (s.tool === "TEXT" && s.pts.length === 1) {
    if (s.n === undefined) return !t ? { ev: { kind: "enter" } } : NUM.test(t) ? { ev: { kind: "number", n: Number(t) } } : { error: "문자 높이는 숫자로 입력하세요" };
    return t ? { ev: { kind: "text", s: t } } : { ev: { kind: "enter" } };
  }
  if (!t) return { ev: { kind: "enter" } };
  const u = t.toUpperCase();
  if (s.tool === "PLINE" && u === "C") return { ev: { kind: "close" } };
  if (naming(s)) return { ev: { kind: "text", s: t } }; // the room's name, even "C" or a number
  if ((s.tool === "WALL" || s.tool === "ROOM") && u === "C") return { ev: { kind: "close" } };
  if (s.tool === "ARC" && !s.pts.length && u === "C") return { ev: { kind: "option", s: "C" } };
  if (s.tool === "HATCH" && HATCH_PATTERNS.includes(u)) return { ev: { kind: "option", s: u } };
  if ((s.tool === "BLOCK" || s.tool === "INSERT") && s.pat === undefined) return { ev: { kind: "text", s: t } }; // the block name
  if (s.tool === "LEADER" && s.n === 1) return { ev: { kind: "text", s: t } }; // the note
  const pm = POLAR.exec(t);
  if (pm) {
    const [d, a] = [Number(pm[2]), (Number(pm[3]) * Math.PI) / 180];
    const base = pm[1] ? s.pts[s.pts.length - 1] : ([0, 0] as Pt);
    if (!base) return { error: "상대 좌표의 기준점이 없습니다" };
    return { ev: { kind: "point", p: [base[0] + d * Math.cos(a), base[1] + d * Math.sin(a)] } };
  }
  const m = COORD.exec(t);
  if (m) {
    const [x, y] = [Number(m[2]), Number(m[3])];
    const last = s.pts[s.pts.length - 1];
    if (!m[1]) return { ev: { kind: "point", p: [x, y] } };
    return last ? { ev: { kind: "point", p: [last[0] + x, last[1] + y] } } : { error: "상대 좌표의 기준점이 없습니다" };
  }
  if (NUM.test(t)) return { ev: { kind: "number", n: Number(t) } };
  const tool = USER_ALIAS.get(u) ?? ALIAS[u]; // A5: a user alias (acad.pgp) wins over the built-in one
  return tool ? { tool } : { error: `알 수 없는 입력: ${t}` };
}

/** Next linear dimension of a baseline/continue series to origin q (pts = [first origin, last origin, first line location]). */
function seriesDim(s: ToolState, q: Pt): Geom | string {
  const [p0, pLast, loc] = s.pts;
  const from = s.tool === "DIMBASELINE" ? p0 : pLast;
  const a = ((s.n ?? 0) * Math.PI) / 180;
  const u: Pt = [Math.cos(a), Math.sin(a)];
  if (Math.abs((q[0] - from[0]) * u[0] + (q[1] - from[1]) * u[1]) < EPS) return "직전 원점과 같은 위치입니다. 다른 점을 지정하세요";
  let base = loc;
  if (s.tool === "DIMBASELINE") {
    const nrm: Pt = [-u[1], u[0]];
    const side = Math.sign((loc[0] - p0[0]) * nrm[0] + (loc[1] - p0[1]) * nrm[1]) || 1;
    const k = DIM_STEP * side * ((s.n2 ?? 0) + 1);
    base = [loc[0] + nrm[0] * k, loc[1] + nrm[1] * k];
  }
  return { type: "DIM_LINEAR", p1: from, p2: q, base, angle: s.n ?? 0 };
}

/** Closed boundary of a hatch from a picked closed polyline or circle (two half-circle bulges). */
function hatchBoundary(g: Geom): [number, number, number][] | null {
  if (g.type === "LWPOLYLINE") return g.closed && g.points.length >= 2 ? g.points.map(([x, y, b]) => [x, y, b]) : null;
  if (g.type === "CIRCLE") return [[g.center[0] - g.radius, g.center[1], 1], [g.center[0] + g.radius, g.center[1], 1]];
  return null;
}

/** Ellipse from its centre, a major axis end and the minor radius (a number, or a point whose
 * distance from the major axis is used); the longer axis always becomes the major one. */
function ellipseGeom(c: Pt, end: Pt, minor: Pt | number): Geom | string {
  const major: Pt = [end[0] - c[0], end[1] - c[1]];
  const a = Math.hypot(...major);
  const b = typeof minor === "number" ? minor : Math.abs((minor[0] - c[0]) * -major[1] + (minor[1] - c[1]) * major[0]) / a;
  if (!(b > EPS) || !(a > EPS)) return "단축 반지름은 0보다 커야 합니다";
  const full = 2 * Math.PI;
  if (b <= a) return { type: "ELLIPSE", center: c, major, ratio: b / a, start_param: 0, end_param: full };
  return { type: "ELLIPSE", center: c, major: [(-major[1] * b) / a, (major[0] * b) / a], ratio: a / b, start_param: 0, end_param: full };
}

/** Lower-left and upper-right corners of the box through a and b. */
function box(a: Pt, b: Pt): [Pt, Pt] {
  return [[Math.min(a[0], b[0]), Math.min(a[1], b[1])], [Math.max(a[0], b[0]), Math.max(a[1], b[1])]];
}

/** ARC from its centre, start point and end point (counter-clockwise), null when degenerate. */
function arcFromCenter(c: Pt, from: Pt, to: Pt): Geom | null {
  const r = dist(c, from);
  if (r < EPS || dist(c, to) < EPS) return null;
  const ang = (p: Pt) => ((((Math.atan2(p[1] - c[1], p[0] - c[0]) * 180) / Math.PI) % 360) + 360) % 360;
  const [a0, a1] = [ang(from), ang(to)];
  return Math.abs(a0 - a1) < 1e-9 ? null : { type: "ARC", center: c, radius: r, start_angle: a0, end_angle: a1 };
}

/** EXPLODE / JOIN: run on the selection at once. */
export function runNow(tool: Tool, sel: Sel[]): StepOut {
  const done = (prompt: string, results: Result[] = []): StepOut => ({ state: { tool: "SELECT", pts: [] }, prompt, results });
  if (tool === "LIST") {
    const ms = sel.map((e) => ({ e, m: measureGeom(e.geom) }));
    const len = ms.reduce((a, x) => a + (x.m?.length ?? 0), 0);
    const area = ms.reduce((a, x) => a + (x.m?.area ?? 0), 0);
    if (sel.length === 1) {
      const { e, m } = ms[0];
      const what = m ? `길이 ${fmt(m.length)} mm` + (m.area !== undefined ? ` · 면적 ${fmt(m.area)} mm²` : "") : "길이·면적 없음";
      return done(`LIST  ${e.geom.type} · 레이어 ${e.layer} · ${what}`);
    }
    return done(`LIST  ${sel.length}개 · 길이 합 ${fmt(len)} mm · 닫힌 도형 면적 합 ${fmt(area)} mm²`);
  }
  if (tool === "JOIN") {
    const g = joinGeoms(sel.map((e) => e.geom));
    if (typeof g === "string") return done(`JOIN  ${g}`);
    return done(`JOIN  ${sel.length}개를 하나로 결합했습니다`, [{ deleted: sel.map((e) => e.handle), created: [{ geom: g, layer: sel[0].layer }] }]);
  }
  const results: Result[] = [];
  for (const e of sel) {
    const parts = explodeGeom(e.geom);
    if (typeof parts !== "string") results.push({ deleted: [e.handle], created: parts.map((geom) => ({ geom, layer: e.layer })) });
  }
  return results.length ? done(`EXPLODE  ${results.length}개를 분해했습니다`, results) : done("EXPLODE  분해할 폴리라인이 없습니다");
}
