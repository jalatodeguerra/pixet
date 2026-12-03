// Live symmetry (header Mirror X / Y / Z): finds the counterpart of each vertex on the mirrored
// side of a plane through the node pivot, so Edit Mode transforms can move both halves together.
// Pure and React / three free.
import type { Vec3 } from "./types.ts";

export interface SymmetryAxes {
  x: boolean;
  y: boolean;
  z: boolean;
}

export interface SymmetryMap {
  /** Which axes this map reflects across (1 = reflected). More than one axis = a combined reflection. */
  mask: [boolean, boolean, boolean];
  /** counterpart[i] = index of the vertex mirrored from i, or -1 when none exists. Self-mapped (on the plane) vertices are -1 too. */
  counterpart: Int32Array;
}

export function anySymmetry(a: SymmetryAxes): boolean {
  return a.x || a.y || a.z;
}

/** Reflects `p` across the planes in `mask` through `center`. */
export function reflectPoint(p: Vec3, mask: readonly [boolean, boolean, boolean], center: Vec3): Vec3 {
  return [
    mask[0] ? 2 * center[0] - p[0] : p[0],
    mask[1] ? 2 * center[1] - p[1] : p[1],
    mask[2] ? 2 * center[2] - p[2] : p[2],
  ];
}

/** Every non-empty combination of the enabled axes (X, Y, XY ... ). */
export function symmetryMasks(axes: SymmetryAxes): Array<[boolean, boolean, boolean]> {
  const on: number[] = [];
  if (axes.x) on.push(0);
  if (axes.y) on.push(1);
  if (axes.z) on.push(2);
  const out: Array<[boolean, boolean, boolean]> = [];
  for (let bits = 1; bits < 1 << on.length; bits++) {
    const m: [boolean, boolean, boolean] = [false, false, false];
    on.forEach((axis, i) => {
      if (bits & (1 << i)) m[axis] = true;
    });
    out.push(m);
  }
  return out;
}

/**
 * Matches each vertex to the vertex at its mirrored position (within `epsilon`). Vertices that sit
 * on the plane (their own mirror image) and vertices without a partner map to -1.
 */
export function buildSymmetryMap(
  vertices: ReadonlyArray<Vec3>,
  mask: readonly [boolean, boolean, boolean],
  center: Vec3,
  epsilon = 0.01
): SymmetryMap {
  const cell = Math.max(epsilon * 2, 1e-4);
  const key = (x: number, y: number, z: number): string =>
    `${Math.round(x / cell)},${Math.round(y / cell)},${Math.round(z / cell)}`;
  const grid = new Map<string, number[]>();
  vertices.forEach((v, i) => {
    const k = key(v[0], v[1], v[2]);
    const l = grid.get(k);
    if (l) l.push(i);
    else grid.set(k, [i]);
  });
  const counterpart = new Int32Array(vertices.length).fill(-1);
  vertices.forEach((v, i) => {
    const m = reflectPoint(v, mask, center);
    const cx = Math.round(m[0] / cell);
    const cy = Math.round(m[1] / cell);
    const cz = Math.round(m[2] / cell);
    let best = -1;
    let bestD = epsilon;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          for (const j of grid.get(`${cx + dx},${cy + dy},${cz + dz}`) ?? []) {
            if (j === i) continue;
            const w = vertices[j];
            const d = Math.hypot(w[0] - m[0], w[1] - m[1], w[2] - m[2]);
            if (d <= bestD) {
              bestD = d;
              best = j;
            }
          }
        }
      }
    }
    counterpart[i] = best;
  });
  return { mask: [mask[0], mask[1], mask[2]], counterpart };
}

/** Builds the maps for every combination of the enabled axes. */
export function buildSymmetryMaps(
  vertices: ReadonlyArray<Vec3>,
  axes: SymmetryAxes,
  center: Vec3,
  epsilon = 0.01
): SymmetryMap[] {
  return symmetryMasks(axes).map((m) => buildSymmetryMap(vertices, m, center, epsilon));
}

/**
 * Mirrors a transform onto the counterparts: every vertex of `next` that differs from `base`
 * drags its partner to the reflected position (unless the partner moved on its own, e.g. both
 * halves were selected). Mutates and returns `next`.
 */
export function applySymmetry(
  base: ReadonlyArray<Vec3>,
  next: Vec3[],
  maps: ReadonlyArray<SymmetryMap>,
  center: Vec3
): Vec3[] {
  const moved = (i: number): boolean =>
    base[i][0] !== next[i][0] || base[i][1] !== next[i][1] || base[i][2] !== next[i][2];
  const sources: number[] = [];
  for (let i = 0; i < next.length; i++) if (base[i] && moved(i)) sources.push(i);
  const sourceSet = new Set(sources);
  for (const map of maps) {
    for (const i of sources) {
      const j = map.counterpart[i];
      if (j < 0 || j === i) continue;
      if (sourceSet.has(j)) continue; // the partner moved on its own (both halves selected)
      next[j] = reflectPoint(next[i], map.mask, center);
    }
  }
  return next;
}
