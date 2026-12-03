import { computeFaceNormal } from "./meshOps.ts";
import { vec3Add, vec3Length, vec3Normalize } from "./quatMath.ts";
import type { PolyFace, PolyMeshData, Vec3 } from "./types.ts";

/**
 * Smooth shading: faces with `flatShading === false` share an averaged normal at each vertex
 * (the sum of the unit normals of the smooth faces around it); flat faces keep their face
 * normal. Pure so the scene builder, the exporter and the tests share one definition.
 */

export function isSmoothFace(f: PolyFace): boolean {
  return f.flatShading === false;
}

/** True when any face asks for smooth shading. */
export function meshHasSmoothFaces(mesh: PolyMeshData): boolean {
  return mesh.faces.some(isSmoothFace);
}

/** Vertex -> smoothed unit normal over the smooth faces; absent when nothing is smooth there. */
export function smoothVertexNormals(mesh: PolyMeshData): Map<number, Vec3> {
  const sums = new Map<number, Vec3>();
  for (const f of mesh.faces) {
    if (!isSmoothFace(f)) continue;
    const n = computeFaceNormal(mesh.vertices, f);
    if (vec3Length(n) < 1e-9) continue;
    for (const v of f.verts) sums.set(v, vec3Add(sums.get(v) ?? [0, 0, 0], n));
  }
  const out = new Map<number, Vec3>();
  for (const [v, s] of sums) if (vec3Length(s) > 1e-9) out.set(v, vec3Normalize(s));
  return out;
}

/**
 * Per-corner normals for a smooth face (null for flat faces / when a vertex has no smooth normal),
 * falling back to the face normal per corner.
 */
export function faceCornerNormals(
  mesh: PolyMeshData,
  face: PolyFace,
  smooth: ReadonlyMap<number, Vec3>
): Vec3[] | null {
  if (!isSmoothFace(face)) return null;
  const fn = computeFaceNormal(mesh.vertices, face);
  return face.verts.map((v) => smooth.get(v) ?? fn);
}
