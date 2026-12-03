import type { ModelModifier } from "./modifierTypes.ts";
import type { Vec3 } from "./types.ts";

/**
 * Mirror modifier clipping: while editing, vertices that sit on a clipping mirror's plane stay
 * on it, and vertices dragged across it are clamped to it, so the seam never tears open.
 */

export interface ClipPlane {
  axis: 0 | 1 | 2;
  /** Plane position along `axis` (the node pivot, in mesh pixels). */
  at: number;
  /** Distance within which a vertex counts as lying on the plane. */
  epsilon: number;
}

/** Planes of the enabled Mirror modifiers that have clipping on. */
export function mirrorClipPlanes(
  modifiers: ReadonlyArray<ModelModifier> | undefined,
  pivot: Vec3
): ClipPlane[] {
  const planes: ClipPlane[] = [];
  for (const m of modifiers ?? []) {
    if (m.type !== "mirror" || !m.enabled || !m.clipping) continue;
    const epsilon = Math.max(1e-3, m.mergeThresholdPx);
    if (m.axes.x) planes.push({ axis: 0, at: pivot[0], epsilon });
    if (m.axes.y) planes.push({ axis: 1, at: pivot[1], epsilon });
    if (m.axes.z) planes.push({ axis: 2, at: pivot[2], epsilon });
  }
  return planes;
}

/**
 * Clamps each moved vertex of `next` to the clip planes: a vertex that started on a plane (within
 * epsilon) stays on it, and one that crossed it lands on it. Mutates and returns `next`.
 */
export function clipVerticesToPlanes(
  base: ReadonlyArray<Vec3>,
  next: Vec3[],
  planes: ReadonlyArray<ClipPlane>
): Vec3[] {
  if (planes.length === 0) return next;
  for (let i = 0; i < next.length; i++) {
    const b = base[i];
    const n = next[i];
    if (!b || !n) continue;
    if (b[0] === n[0] && b[1] === n[1] && b[2] === n[2]) continue;
    for (const p of planes) {
      const db = b[p.axis] - p.at;
      const dn = n[p.axis] - p.at;
      if (Math.abs(db) <= p.epsilon || db * dn < 0) n[p.axis] = p.at;
    }
  }
  return next;
}
