import type { Vec2, Vec3 } from "./types.ts";

/**
 * Blender-style snapping for modal grab: which element the pointer is on
 * (vertex, edge, edge center, face) and how that turns into a translation.
 * Pure, React-free and three-free; the viewport supplies candidates + projection.
 */

export type SnapTargetKind = "increment" | "vertex" | "edge" | "face" | "edgeCenter";
export type SnapWithKind = "closest" | "center" | "active";

export const SNAP_TARGET_ENTRIES: ReadonlyArray<{ id: SnapTargetKind; label: string; hint: string }> = [
  { id: "increment", label: "Increment", hint: "Snap to the Snap px grid" },
  { id: "vertex", label: "Vertex", hint: "Snap to the nearest vertex" },
  { id: "edge", label: "Edge", hint: "Snap to the closest point on an edge" },
  { id: "face", label: "Face", hint: "Project onto the face under the cursor" },
  { id: "edgeCenter", label: "Edge Center", hint: "Snap to the midpoint of an edge" },
];

export const SNAP_WITH_ENTRIES: ReadonlyArray<{ id: SnapWithKind; label: string; hint: string }> = [
  { id: "closest", label: "Closest", hint: "The selected point nearest the cursor lands on the target" },
  { id: "center", label: "Center", hint: "The selection's pivot lands on the target" },
  { id: "active", label: "Active", hint: "The active vertex (or object origin) lands on the target" },
];

export function snapTargetLabel(kind: SnapTargetKind): string {
  return SNAP_TARGET_ENTRIES.find((e) => e.id === kind)?.label ?? "Increment";
}

export function snapWithLabel(kind: SnapWithKind): string {
  return SNAP_WITH_ENTRIES.find((e) => e.id === kind)?.label ?? "Closest";
}

/** Snapping is on when the header toggle XOR Ctrl is held (Ctrl inverts, as in Blender). */
export function snapActive(enabled: boolean, ctrlHeld: boolean): boolean {
  return enabled !== ctrlHeld;
}

export interface SnapCandidates {
  vertices: ReadonlyArray<Vec3>;
  edges: ReadonlyArray<readonly [Vec3, Vec3]>;
  /** Convex-ish polygons (fan triangulated). */
  faces: ReadonlyArray<ReadonlyArray<Vec3>>;
}

export interface SnapRay {
  origin: Vec3;
  /** Need not be normalised. */
  dir: Vec3;
}

export interface SnapQuery {
  target: SnapTargetKind;
  /** Pointer in viewport pixels. */
  pointer: Vec2;
  /** World -> viewport pixels (null behind the camera). */
  project: (p: Vec3) => Vec2 | null;
  /** Pointer ray, needed for the Face target. */
  ray?: SnapRay;
  /** Max screen distance (px) from the pointer to a vertex / edge / edge center. */
  thresholdPx: number;
}

export interface SnapHit {
  point: Vec3;
  kind: Exclude<SnapTargetKind, "increment">;
}

function lerp3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function dist2(a: Vec2, b: Vec2): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/** Closest parameter (0..1) of `p` on segment a-b in 2D plus the distance. */
export function closestOnSegment2D(a: Vec2, b: Vec2, p: Vec2): { t: number; dist: number } {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const len2 = abx * abx + aby * aby;
  const t = len2 < 1e-12 ? 0 : Math.min(1, Math.max(0, ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby) / len2));
  return { t, dist: Math.hypot(a[0] + abx * t - p[0], a[1] + aby * t - p[1]) };
}

/** Moller-Trumbore ray / triangle test (double sided); returns the ray parameter or null. */
export function rayTriangle(ray: SnapRay, a: Vec3, b: Vec3, c: Vec3): number | null {
  const e1: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const e2: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const d = ray.dir;
  const p: Vec3 = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
  const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
  if (Math.abs(det) < 1e-12) return null;
  const inv = 1 / det;
  const s: Vec3 = [ray.origin[0] - a[0], ray.origin[1] - a[1], ray.origin[2] - a[2]];
  const u = (s[0] * p[0] + s[1] * p[1] + s[2] * p[2]) * inv;
  if (u < 0 || u > 1) return null;
  const q: Vec3 = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
  const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) * inv;
  if (v < 0 || u + v > 1) return null;
  const t = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) * inv;
  return t > 1e-9 ? t : null;
}

/** The snap point under the pointer for the query's target kind, or null when none is in reach. */
export function findSnapPoint(cands: SnapCandidates, q: SnapQuery): SnapHit | null {
  if (q.target === "increment") return null;

  if (q.target === "face") {
    if (!q.ray) return null;
    let bestT = Infinity;
    for (const poly of cands.faces) {
      for (let i = 1; i + 1 < poly.length; i++) {
        const t = rayTriangle(q.ray, poly[0], poly[i], poly[i + 1]);
        if (t !== null && t < bestT) bestT = t;
      }
    }
    if (!Number.isFinite(bestT)) return null;
    const o = q.ray.origin;
    const d = q.ray.dir;
    return { point: [o[0] + d[0] * bestT, o[1] + d[1] * bestT, o[2] + d[2] * bestT], kind: "face" };
  }

  let best: SnapHit | null = null;
  let bestDist = q.thresholdPx;

  if (q.target === "vertex") {
    for (const v of cands.vertices) {
      const s = q.project(v);
      if (!s) continue;
      const d = dist2(s, q.pointer);
      if (d <= bestDist) {
        bestDist = d;
        best = { point: v, kind: "vertex" };
      }
    }
    return best;
  }

  for (const [a, b] of cands.edges) {
    const sa = q.project(a);
    const sb = q.project(b);
    if (!sa || !sb) continue;
    if (q.target === "edgeCenter") {
      const mid: Vec2 = [(sa[0] + sb[0]) / 2, (sa[1] + sb[1]) / 2];
      const d = dist2(mid, q.pointer);
      if (d <= bestDist) {
        bestDist = d;
        best = { point: lerp3(a, b, 0.5), kind: "edgeCenter" };
      }
    } else {
      const { t, dist } = closestOnSegment2D(sa, sb, q.pointer);
      if (dist <= bestDist) {
        bestDist = dist;
        best = { point: lerp3(a, b, t), kind: "edge" };
      }
    }
  }
  return best;
}

export interface SnapSourceInput {
  snapWith: SnapWithKind;
  /** World positions of everything that moves. */
  moving: ReadonlyArray<Vec3>;
  pivot: Vec3;
  /** Active vertex / object origin (world), if any. */
  active: Vec3 | null;
  startPointer: Vec2;
  project: (p: Vec3) => Vec2 | null;
}

/**
 * The point of the moving selection that is carried onto the snap target:
 * the pivot (Center), the active element (Active), or the moving point whose
 * screen position was nearest the pointer when the grab started (Closest).
 */
export function snapSourcePoint(input: SnapSourceInput): Vec3 {
  if (input.snapWith === "center") return input.pivot;
  if (input.snapWith === "active") return input.active ?? input.pivot;
  let best: Vec3 | null = null;
  let bestD = Infinity;
  for (const p of input.moving) {
    const s = input.project(p);
    if (!s) continue;
    const d = dist2(s, input.startPointer);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best ?? input.pivot;
}

/** Translation that carries `source` onto `target`. */
export function snapTranslation(source: Vec3, target: Vec3): Vec3 {
  return [target[0] - source[0], target[1] - source[1], target[2] - source[2]];
}
