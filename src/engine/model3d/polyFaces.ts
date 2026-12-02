import type { PolyFace, Vec2, Vec3 } from "./types.ts";

/**
 * Turns an arbitrary planar-ish polygon (corner list with per-corner UV / color) into tri / quad
 * PolyFaces. Used wherever an operator inserts vertices into existing faces (knife cuts, bevel
 * corners, partial smooth subdivision): a quad with an extra vertex on one edge becomes a
 * triangle + quad pair instead of a pentagon, and collinear corners never end up inside one
 * triangle (those would be zero-area slivers).
 */

export interface PolyCorner {
  v: number;
  uv: Vec2;
  color?: string;
}

export interface PolyFaceStyle {
  materialId: string;
  flatShading?: boolean;
  triSplit?: "02" | "13";
  tileSource?: PolyFace["tileSource"];
}

type P3 = Vec3;

function sub(a: P3, b: P3): P3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function cross(a: P3, b: P3): P3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function dot(a: P3, b: P3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function len(a: P3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

/** Newell normal (unnormalised, length = 2 * area). */
export function polygonNormal(pts: ReadonlyArray<P3>): P3 {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    x += (a[1] - b[1]) * (a[2] + b[2]);
    y += (a[2] - b[2]) * (a[0] + b[0]);
    z += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return [x, y, z];
}

/** Polygon area (half the Newell vector length). */
export function polygonArea(pts: ReadonlyArray<P3>): number {
  return len(polygonNormal(pts)) / 2;
}

/** Signed "turn" of b: cross(b - a, c - b) projected on the polygon normal. */
function turn(a: P3, b: P3, c: P3, n: P3): number {
  return dot(cross(sub(b, a), sub(c, b)), n);
}

function isCollinear(a: P3, b: P3, c: P3): boolean {
  const ab = sub(b, a);
  const bc = sub(c, b);
  return len(cross(ab, bc)) <= 1e-4 * len(ab) * len(bc) + 1e-12;
}

function pointInTriangle(p: P3, a: P3, b: P3, c: P3, n: P3): boolean {
  const s0 = dot(cross(sub(b, a), sub(p, a)), n);
  const s1 = dot(cross(sub(c, b), sub(p, b)), n);
  const s2 = dot(cross(sub(a, c), sub(p, c)), n);
  return s0 > 0 && s1 > 0 && s2 > 0;
}

/** Ear-clipping triangulation of indices 0..n-1 (polygon given by `pts`). */
function triangulate(pts: ReadonlyArray<P3>): Array<[number, number, number]> {
  const n = pts.length;
  const normal = polygonNormal(pts);
  const idx = pts.map((_, i) => i);
  const tris: Array<[number, number, number]> = [];
  const nn = len(normal);
  if (nn < 1e-12) {
    for (let i = 1; i < n - 1; i++) tris.push([0, i, i + 1]);
    return tris;
  }
  let guard = n * n + 8;
  while (idx.length > 3 && guard-- > 0) {
    let best = -1;
    let bestScore = -Infinity;
    for (let k = 0; k < idx.length; k++) {
      const ia = idx[(k + idx.length - 1) % idx.length];
      const ib = idx[k];
      const ic = idx[(k + 1) % idx.length];
      const a = pts[ia];
      const b = pts[ib];
      const c = pts[ic];
      const t = turn(a, b, c, normal);
      const scale = len(sub(b, a)) * len(sub(c, b)) * nn;
      if (t <= 1e-6 * scale) continue; // reflex or collinear
      let inside = false;
      for (const other of idx) {
        if (other === ia || other === ib || other === ic) continue;
        if (pointInTriangle(pts[other], a, b, c, normal)) {
          inside = true;
          break;
        }
      }
      if (inside) continue;
      // Prefer fat ears (large area relative to the longest side).
      const longest = Math.max(len(sub(b, a)), len(sub(c, b)), len(sub(a, c)));
      const score = t / (scale + 1e-12) - longest * 1e-9;
      if (score > bestScore) {
        bestScore = score;
        best = k;
      }
    }
    if (best < 0) {
      // Degenerate leftovers (collinear runs): fan the rest.
      for (let i = 1; i < idx.length - 1; i++) tris.push([idx[0], idx[i], idx[i + 1]]);
      return tris;
    }
    const ia = idx[(best + idx.length - 1) % idx.length];
    const ib = idx[best];
    const ic = idx[(best + 1) % idx.length];
    tris.push([ia, ib, ic]);
    idx.splice(best, 1);
  }
  if (idx.length === 3) tris.push([idx[0], idx[1], idx[2]]);
  return tris;
}

function mergeTrianglesToQuads(
  tris: Array<[number, number, number]>,
  pts: ReadonlyArray<P3>
): number[][] {
  const used = new Array<boolean>(tris.length).fill(false);
  const out: number[][] = [];
  for (let i = 0; i < tris.length; i++) {
    if (used[i]) continue;
    let merged: number[] | null = null;
    let partner = -1;
    for (let j = i + 1; j < tris.length && !merged; j++) {
      if (used[j]) continue;
      const t1 = tris[i];
      const t2 = tris[j];
      for (let a = 0; a < 3 && !merged; a++) {
        const p = t1[a];
        const q = t1[(a + 1) % 3];
        const c = t1[(a + 2) % 3];
        for (let b = 0; b < 3; b++) {
          if (t2[b] === q && t2[(b + 1) % 3] === p) {
            const d = t2[(b + 2) % 3];
            const quad = [p, d, q, c];
            const qp = quad.map((k) => pts[k]);
            const nrm = polygonNormal(qp);
            const nl = len(nrm);
            if (nl < 1e-12) break;
            let ok = true;
            for (let k = 0; k < 4 && ok; k++) {
              const t = turn(qp[(k + 3) % 4], qp[k], qp[(k + 1) % 4], nrm);
              const scale =
                len(sub(qp[k], qp[(k + 3) % 4])) * len(sub(qp[(k + 1) % 4], qp[k])) * nl;
              if (t <= 1e-3 * scale) ok = false;
            }
            if (ok) {
              // Planarity: both triangles must agree with the quad normal.
              for (const tri of [t1, t2]) {
                const tn = polygonNormal(tri.map((k) => pts[k]));
                if (dot(tn, nrm) < 0.98 * len(tn) * nl) ok = false;
              }
            }
            if (ok) {
              merged = quad;
              partner = j;
            }
            break;
          }
        }
      }
    }
    if (merged) {
      used[i] = true;
      used[partner] = true;
      out.push(merged);
    } else {
      used[i] = true;
      out.push([...tris[i]]);
    }
  }
  return out;
}

function dedupeCorners(corners: ReadonlyArray<PolyCorner>): PolyCorner[] {
  const out: PolyCorner[] = [];
  for (const c of corners) {
    if (out.length === 0 || out[out.length - 1].v !== c.v) out.push(c);
  }
  while (out.length > 1 && out[0].v === out[out.length - 1].v) out.pop();
  return out;
}

/**
 * Splits the polygon into tri / quad faces. The first returned face reuses `firstId`; the others
 * call `allocId()`. Returns [] for polygons with fewer than 3 distinct corners.
 */
export function polygonToFaces(
  rawCorners: ReadonlyArray<PolyCorner>,
  vertices: ReadonlyArray<Vec3>,
  style: PolyFaceStyle,
  firstId: string,
  allocId: () => string
): PolyFace[] {
  const corners = dedupeCorners(rawCorners);
  const n = corners.length;
  if (n < 3) return [];
  const pts = corners.map((c) => vertices[c.v]);
  let polys: number[][];
  if (n === 3) polys = [[0, 1, 2]];
  else if (n === 4) {
    const bad = [0, 1, 2, 3].some((i) => isCollinear(pts[i], pts[(i + 1) % 4], pts[(i + 2) % 4]));
    polys = bad ? mergeTrianglesToQuads(triangulate(pts), pts) : [[0, 1, 2, 3]];
  } else {
    polys = mergeTrianglesToQuads(triangulate(pts), pts);
  }
  const faces: PolyFace[] = [];
  for (const poly of polys) {
    const cs = poly.map((i) => corners[i]);
    const colors = cs.every((c) => c.color !== undefined) ? cs.map((c) => c.color as string) : undefined;
    const f: PolyFace = {
      id: faces.length === 0 ? firstId : allocId(),
      verts: cs.map((c) => c.v),
      uvs: cs.map((c) => [c.uv[0], c.uv[1]] as Vec2),
      materialId: style.materialId,
      flatShading: style.flatShading ?? true,
    };
    if (colors) f.colors = colors;
    if (poly.length === 4) f.triSplit = style.triSplit ?? "02";
    if (style.tileSource) f.tileSource = { ...style.tileSource };
    faces.push(f);
  }
  return faces;
}

/** Style fields to copy from an existing face. */
export function faceStyleOf(f: PolyFace): PolyFaceStyle {
  return {
    materialId: f.materialId,
    flatShading: f.flatShading,
    triSplit: f.triSplit,
    tileSource: f.tileSource,
  };
}

/** Allocates unique face ids derived from a base. */
export function makeIdAllocator(used: Set<string>, base: string): () => string {
  let seq = 0;
  return () => {
    let id: string;
    do {
      id = `${base}-${++seq}`;
    } while (used.has(id));
    used.add(id);
    return id;
  };
}
