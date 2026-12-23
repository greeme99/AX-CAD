// 12/23 Playbook-03 follow-up: a spur gear pair - centre distance, mesh frequency, Lewis bending
// stress and base tangent length (걸치기 이두께). Standard (unshifted) 20° full-depth gears, the same
// rules as core/geometry/gear.py. A first check for design; ISO 6336 / KS B ISO 6336 rates gears fully.

const ALPHA = (20 * Math.PI) / 180;
const inv = (a: number) => Math.tan(a) - a;

/** Lewis form factor Y, 20° full depth (Shigley, Mechanical Engineering Design, Table 14-2). */
const LEWIS_Y: [number, number][] = [
  [12, 0.245], [13, 0.261], [14, 0.277], [15, 0.29], [16, 0.296], [17, 0.303], [18, 0.309], [19, 0.314],
  [20, 0.322], [21, 0.328], [22, 0.331], [24, 0.337], [26, 0.346], [28, 0.353], [30, 0.359], [34, 0.371],
  [38, 0.384], [43, 0.397], [50, 0.409], [60, 0.422], [75, 0.435], [100, 0.447], [150, 0.46], [300, 0.472], [400, 0.48],
];

/** Y for z teeth, interpolated in the table; null outside it (fewer than 12 teeth). */
export function lewisY(z: number): number | null {
  if (!Number.isFinite(z) || z < 12) return null;
  if (z >= 400) return 0.48;
  for (let i = 1; i < LEWIS_Y.length; i++) {
    const [z1, y1] = LEWIS_Y[i];
    if (z <= z1) {
      const [z0, y0] = LEWIS_Y[i - 1];
      return y0 + ((y1 - y0) * (z - z0)) / (z1 - z0);
    }
  }
  return 0.48;
}

/** Base tangent length over k teeth: k and W (mm). */
export function span(m: number, z: number): { k: number; w: number } {
  const k = Math.max(2, Math.round((z * 20) / 180 + 0.5));
  return { k, w: m * Math.cos(ALPHA) * (Math.PI * (k - 0.5) + z * inv(ALPHA)) };
}

/** Where the mating gear goes and how far to turn it so its teeth fall in this gear's gaps: gear 1
 * has a tooth on +X; gear 2 sits at +X and needs a gap facing -X (a tooth there when z2 is even). */
export function pair(m: number, z1: number, z2: number) {
  return { center: (m * (z1 + z2)) / 2, ratio: z2 / z1, angleDeg: z2 % 2 === 0 ? 180 / z2 : 0 };
}

export type Load = { m: number; z: number; faceWidth: number; powerKw: number; rpm: number; allowMpa: number };

/** Lewis bending stress of the driving gear with Barth's velocity factor for cut teeth. */
export function lewis(q: Load) {
  const y = lewisY(q.z);
  const d = q.m * q.z; // pitch diameter, mm
  const torqueNm = (9549 * q.powerKw) / q.rpm;
  const ft = (2000 * torqueNm) / d; // tangential force, N
  const v = (Math.PI * d * q.rpm) / 60000; // pitch line velocity, m/s
  const kv = (6.1 + v) / 6.1;
  const stress = y ? (kv * ft) / (q.faceWidth * q.m * y) : null;
  return { torqueNm, ft, v, kv, y, stress, safety: stress ? q.allowMpa / stress : null, meshHz: (q.z * q.rpm) / 60 };
}

/** What is wrong with the load inputs, in words, or null. */
export function loadProblem(q: Load): string | null {
  if (!(q.powerKw > 0 && q.powerKw <= 10000)) return "동력은 0보다 크고 10,000 kW 이하입니다";
  if (!(q.rpm > 0 && q.rpm <= 100000)) return "회전수는 0보다 크고 100,000 rpm 이하입니다";
  if (!(q.allowMpa > 0 && q.allowMpa <= 3000)) return "허용 굽힘응력은 0보다 크고 3,000 MPa 이하입니다";
  if (!(q.faceWidth > 0)) return "이폭을 먼저 넣으세요";
  if (lewisY(q.z) === null) return "잇수 12 미만은 Lewis 치형계수 표 밖입니다";
  return null;
}
