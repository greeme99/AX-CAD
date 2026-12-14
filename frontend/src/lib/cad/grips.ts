import type { Geom } from "./geom";
import type { Pt } from "./view";

export type GripKind = "endpoint" | "midpoint" | "center" | "vertex" | "insert" | "quadrant";

export type GripPoint = {
  pos: Pt;
  kind: GripKind;
  index: number;
  handle: string;
};

export type GripMode = "STRETCH" | "MOVE" | "ROTATE" | "SCALE" | "MIRROR";

export const GRIP_MODES: GripMode[] = ["STRETCH", "MOVE", "ROTATE", "SCALE", "MIRROR"];

export const GRIP_MODE_LABEL: Record<GripMode, string> = {
  STRETCH: "신축",
  MOVE: "이동",
  ROTATE: "회전",
  SCALE: "축척",
  MIRROR: "대칭",
};

const RAD = Math.PI / 180;

function mid(a: Pt, b: Pt): Pt {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

export function gripPoints(handle: string, geom: Geom): GripPoint[] {
  const pts: GripPoint[] = [];
  let idx = 0;
  const push = (pos: Pt, kind: GripKind) => pts.push({ pos, kind, index: idx++, handle });

  switch (geom.type) {
    case "LINE":
      push(geom.start, "endpoint");
      push(geom.end, "endpoint");
      push(mid(geom.start, geom.end), "midpoint");
      break;

    case "CIRCLE":
      push(geom.center, "center");
      push([geom.center[0] + geom.radius, geom.center[1]], "quadrant");
      push([geom.center[0], geom.center[1] + geom.radius], "quadrant");
      push([geom.center[0] - geom.radius, geom.center[1]], "quadrant");
      push([geom.center[0], geom.center[1] - geom.radius], "quadrant");
      break;

    case "ARC": {
      const a0 = geom.start_angle * RAD;
      const a1 = geom.end_angle * RAD;
      const r = geom.radius;
      const [cx, cy] = geom.center;
      push([cx + r * Math.cos(a0), cy + r * Math.sin(a0)], "endpoint");
      push([cx + r * Math.cos(a1), cy + r * Math.sin(a1)], "endpoint");
      push(geom.center, "center");
      const aMid = (a0 + a1) / 2 + (a1 < a0 ? Math.PI : 0);
      push([cx + r * Math.cos(aMid), cy + r * Math.sin(aMid)], "midpoint");
      break;
    }

    case "LWPOLYLINE":
      for (const [x, y] of geom.points) push([x, y], "vertex");
      if (geom.points.length >= 2) {
        for (let i = 0; i < geom.points.length - (geom.closed ? 0 : 1); i++) {
          const j = (i + 1) % geom.points.length;
          push(mid([geom.points[i][0], geom.points[i][1]], [geom.points[j][0], geom.points[j][1]]), "midpoint");
        }
      }
      break;

    case "ELLIPSE":
      push(geom.center, "center");
      push([geom.center[0] + geom.major[0], geom.center[1] + geom.major[1]], "endpoint");
      push([geom.center[0] - geom.major[0], geom.center[1] - geom.major[1]], "endpoint");
      break;

    case "TEXT":
    case "MTEXT":
      push(geom.insert, "insert");
      break;

    case "INSERT":
      push(geom.insert, "insert");
      break;

    case "POINT":
      push(geom.point, "vertex");
      break;

    case "SPLINE":
      for (const p of geom.fit) push(p, "vertex");
      break;

    case "LEADER":
    case "MULTILEADER":
      for (const p of geom.vertices) push(p, "vertex");
      break;

    case "HATCH":
      break;

    default: {
      const g = geom as { type: string };
      if (g.type.startsWith("DIM_")) break;
    }
  }
  return pts;
}

export function applyGripStretch(
  geom: Geom,
  gripIndex: number,
  dx: number,
  dy: number,
): Geom | null {
  switch (geom.type) {
    case "LINE": {
      if (gripIndex === 0) return { ...geom, start: [geom.start[0] + dx, geom.start[1] + dy] };
      if (gripIndex === 1) return { ...geom, end: [geom.end[0] + dx, geom.end[1] + dy] };
      if (gripIndex === 2) return { ...geom, start: [geom.start[0] + dx, geom.start[1] + dy], end: [geom.end[0] + dx, geom.end[1] + dy] };
      return null;
    }
    case "CIRCLE": {
      if (gripIndex === 0) return { ...geom, center: [geom.center[0] + dx, geom.center[1] + dy] };
      if (gripIndex >= 1 && gripIndex <= 4) {
        const qx = geom.center[0] + (gripIndex === 1 ? geom.radius : gripIndex === 3 ? -geom.radius : 0);
        const qy = geom.center[1] + (gripIndex === 2 ? geom.radius : gripIndex === 4 ? -geom.radius : 0);
        const newR = Math.hypot(qx + dx - geom.center[0], qy + dy - geom.center[1]);
        return { ...geom, radius: Math.max(newR, 0.01) };
      }
      return null;
    }
    case "LWPOLYLINE": {
      const nVerts = geom.points.length;
      if (gripIndex < nVerts) {
        const pts = geom.points.map((p, i) =>
          i === gripIndex ? [p[0] + dx, p[1] + dy, p[2]] as [number, number, number] : p,
        );
        return { ...geom, points: pts };
      }
      return null;
    }
    case "TEXT":
    case "MTEXT":
      if (gripIndex === 0) return { ...geom, insert: [geom.insert[0] + dx, geom.insert[1] + dy] };
      return null;
    case "INSERT":
      if (gripIndex === 0) return { ...geom, insert: [geom.insert[0] + dx, geom.insert[1] + dy] };
      return null;
    case "POINT":
      if (gripIndex === 0) return { ...geom, point: [geom.point[0] + dx, geom.point[1] + dy] };
      return null;
    default:
      return null;
  }
}

export function applyGripMove(geom: Geom, dx: number, dy: number): Geom {
  switch (geom.type) {
    case "LINE":
      return { ...geom, start: [geom.start[0] + dx, geom.start[1] + dy], end: [geom.end[0] + dx, geom.end[1] + dy] };
    case "CIRCLE":
      return { ...geom, center: [geom.center[0] + dx, geom.center[1] + dy] };
    case "ARC":
      return { ...geom, center: [geom.center[0] + dx, geom.center[1] + dy] };
    case "LWPOLYLINE":
      return { ...geom, points: geom.points.map(([x, y, b]) => [x + dx, y + dy, b] as [number, number, number]) };
    case "ELLIPSE":
      return { ...geom, center: [geom.center[0] + dx, geom.center[1] + dy] };
    case "TEXT":
    case "MTEXT":
      return { ...geom, insert: [geom.insert[0] + dx, geom.insert[1] + dy] };
    case "INSERT":
      return { ...geom, insert: [geom.insert[0] + dx, geom.insert[1] + dy] };
    case "POINT":
      return { ...geom, point: [geom.point[0] + dx, geom.point[1] + dy] };
    case "SPLINE":
      return { ...geom, fit: geom.fit.map(([x, y]) => [x + dx, y + dy] as Pt) };
    case "LEADER":
      return { ...geom, vertices: geom.vertices.map(([x, y]) => [x + dx, y + dy] as Pt) };
    case "MULTILEADER":
      return { ...geom, vertices: geom.vertices.map(([x, y]) => [x + dx, y + dy] as Pt) };
    default:
      return geom;
  }
}
