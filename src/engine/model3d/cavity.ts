import { edgeKey } from "./boxSelect.ts";
import type { PolyMeshData, Vec3 } from "./types.ts";

/**
 * Solid-mode cavity / ridge shading: which edges of a mesh are convex (a ridge, drawn lighter)
 * or concave (a crease, drawn darker), judged from the two faces that share them. Pure so the
 * viewport only has to draw the result.
 */

export interface CavityEdge {
  a: number;
  b: number;
  convex: boolean;
  /** Angle between the two face normals in degrees (0 = flat). */
  angleDeg: number;
}

/** Edges flatter than this are not highlighted (coplanar quad splits, gentle curves). */
export const CAVITY_MIN_ANGLE_DEG = 18;

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}


/** Newell normal (unit) and centroid of a polygon; null for a degenerate face. */
function faceFrame(mesh: PolyMeshData, verts: readonly number[]): { n: Vec3; c: Vec3 } | null {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  const count = verts.length;
  for (let i = 0; i < count; i++) {
    const p = mesh.vertices[verts[i]];
    const q = mesh.vertices[verts[(i + 1) % count]];
    if (!p || !q) return null;
    nx += (p[1] - q[1]) * (p[2] + q[2]);
    ny += (p[2] - q[2]) * (p[0] + q[0]);
    nz += (p[0] - q[0]) * (p[1] + q[1]);
    cx += p[0];
    cy += p[1];
    cz += p[2];
  }
  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-12 || count === 0) return null;
  return { n: [nx / len, ny / len, nz / len], c: [cx / count, cy / count, cz / count] };
}

/**
 * Convex and concave edges shared by exactly two faces whose normals differ by at least
 * `minAngleDeg`. An edge is convex when the other face's centroid lies behind this face's plane.
 */
export function cavityEdges(mesh: PolyMeshData, minAngleDeg = CAVITY_MIN_ANGLE_DEG): CavityEdge[] {
  const frames = mesh.faces.map((f) => faceFrame(mesh, f.verts));
  const byEdge = new Map<string, { a: number; b: number; faces: number[] }>();
  mesh.faces.forEach((f, fi) => {
    const n = f.verts.length;
    for (let i = 0; i < n; i++) {
      const a = f.verts[i];
      const b = f.verts[(i + 1) % n];
      if (a === b) continue;
      const k = edgeKey(a, b);
      const e = byEdge.get(k);
      if (e) e.faces.push(fi);
      else byEdge.set(k, { a: Math.min(a, b), b: Math.max(a, b), faces: [fi] });
    }
  });
  const out: CavityEdge[] = [];
  for (const e of byEdge.values()) {
    if (e.faces.length !== 2) continue;
    const f0 = frames[e.faces[0]];
    const f1 = frames[e.faces[1]];
    if (!f0 || !f1) continue;
    const cosA = Math.max(-1, Math.min(1, dot(f0.n, f1.n)));
    const angleDeg = (Math.acos(cosA) * 180) / Math.PI;
    if (angleDeg < minAngleDeg) continue;
    const pa = mesh.vertices[e.a];
    const side = dot(sub(f1.c, pa), f0.n);
    // Nearly folded-back faces can read zero on one test: fall back to the mirrored test.
    const side2 = dot(sub(f0.c, pa), f1.n);
    const convex = side + side2 < 0;
    out.push({ a: e.a, b: e.b, convex, angleDeg });
  }
  return out;
}

