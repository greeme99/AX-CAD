// 12/23 Playbook-04 (tracing a plan image): walls by their centre line and rooms with their name and
// area. Units: mm on the drawing, m² for the area text.
import type { Geom } from "./geom";
import type { Pt } from "./view";

export const WALL_DEFAULT = 200; // mm: a common Korean house wall (concrete + insulation finish varies)
export const WALL_LIMITS = { min: 10, max: 5000 };
export const ROOM_TEXT_DEFAULT = 250; // mm on the drawing: 2.5 mm on paper at 1:100
const EPS = 1e-9;
const MITER_LIMIT = 10; // a corner sharper than this times the half thickness gets a square end

const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
const add = (a: Pt, b: Pt): Pt => [a[0] + b[0], a[1] + b[1]];
const mul = (a: Pt, k: number): Pt => [a[0] * k, a[1] * k];
const cross = (a: Pt, b: Pt) => a[0] * b[1] - a[1] * b[0];
const len = (a: Pt) => Math.hypot(a[0], a[1]);

/** Drop repeated points (and the closing repeat of a closed run). */
function clean(pts: Pt[], closed: boolean): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) if (!out.length || len(sub(p, out[out.length - 1])) > EPS) out.push(p);
  if (closed && out.length > 1 && len(sub(out[0], out[out.length - 1])) < EPS) out.pop();
  return out;
}

/** One face of the wall: the centre line moved by d to its left (d < 0: right), mitred at the corners. */
function side(v: Pt[], d: number, closed: boolean): Pt[] {
  const m = closed ? v.length : v.length - 1;
  const segs: [Pt, Pt][] = [];
  for (let i = 0; i < m; i++) {
    const [a, b] = [v[i], v[(i + 1) % v.length]];
    const dir = sub(b, a);
    const nrm = mul([-dir[1], dir[0]], d / len(dir));
    segs.push([add(a, nrm), add(b, nrm)]);
  }
  const meet = (p: [Pt, Pt], q: [Pt, Pt], at: Pt): Pt => {
    const [r, s] = [sub(p[1], p[0]), sub(q[1], q[0])];
    const den = cross(r, s);
    if (Math.abs(den) < 1e-12 * len(r) * len(s)) return p[1]; // straight on: the shared end
    const x = add(p[0], mul(r, cross(sub(q[0], p[0]), s) / den));
    return len(sub(x, at)) > MITER_LIMIT * Math.abs(d) ? p[1] : x;
  };
  return v.map((at, i) => {
    if (!closed && i === 0) return segs[0][0];
    if (!closed && i === v.length - 1) return segs[m - 1][1];
    return meet(segs[(i - 1 + m) % m], segs[i % m], at);
  });
}

const poly = (pts: Pt[], closed: boolean): Geom => ({ type: "LWPOLYLINE", points: pts.map(([x, y]) => [x, y, 0]), closed });

/** The wall drawn round its centre line: one closed outline for an open run (both faces and the
 * end caps, so it can be hatched), and the outer and inner face for a closed run. */
export function wallGeoms(pts: Pt[], thickness: number, closed: boolean): Geom[] | string {
  if (!(thickness >= WALL_LIMITS.min && thickness <= WALL_LIMITS.max)) return `벽 두께는 ${WALL_LIMITS.min}~${WALL_LIMITS.max.toLocaleString("ko-KR")} mm입니다`;
  const v = clean(pts, closed);
  if (v.length < (closed ? 3 : 2)) return closed ? "닫으려면 점이 3개 이상 필요합니다" : "점이 2개 이상 필요합니다";
  const h = thickness / 2;
  const [left, right] = [side(v, h, closed), side(v, -h, closed)];
  if (closed) return [poly(left, true), poly(right, true)];
  return [poly([...left, ...right.reverse()], true)];
}

/** Area (m²) of a closed outline in mm. */
export const areaM2 = (pts: Pt[]) => Math.abs(pts.reduce((s, p, i) => s + cross(p, pts[(i + 1) % pts.length]), 0)) / 2 / 1e6;

function centroid(pts: Pt[]): Pt {
  let [a, cx, cy] = [0, 0, 0];
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length];
    const c = cross(p, q);
    [a, cx, cy] = [a + c, cx + (p[0] + q[0]) * c, cy + (p[1] + q[1]) * c];
  });
  if (Math.abs(a) < EPS) return mul(pts.reduce((s, p) => add(s, p), [0, 0] as Pt), 1 / pts.length);
  return [cx / (3 * a), cy / (3 * a)];
}

/** "A = 10.40 m²": longer than a room name, so the quantity take-off names the room by its name
 * (it takes the shortest text inside a room outline). */
export const areaText = (m2: number) => `A = ${m2.toFixed(2)} m²`;

/** A room: its closed outline (inner faces of the walls), its name and its area under it. */
export function roomGeoms(pts: Pt[], name: string, height: number = ROOM_TEXT_DEFAULT): Geom[] | string {
  const v = clean(pts, true);
  if (v.length < 3) return "실 윤곽은 점이 3개 이상 필요합니다";
  const value = name.trim();
  if (!value) return "실 이름을 입력하세요";
  const m2 = areaM2(v);
  if (m2 < 1e-6) return "윤곽의 면적이 0입니다";
  const [cx, cy] = centroid(v);
  return [
    poly(v, true),
    { type: "TEXT", insert: [cx - (value.length * height) / 2, cy + height * 0.2], height, value, rotation: 0 },
    { type: "TEXT", insert: [cx - (areaText(m2).length * height * 0.7) / 2, cy - height * 1.4], height: height * 0.7, value: areaText(m2), rotation: 0 },
  ];
}
