import { clonePolyFace, clonePolyMeshData } from "./Model3DEngine.ts";
import { computeFaceNormal } from "./meshOps.ts";
import { makeIdAllocator } from "./polyFaces.ts";
import { vec3Add, vec3Length, vec3Normalize, vec3Scale, vec3Sub } from "./quatMath.ts";
import type { PolyFace, PolyMeshData, Vec2, Vec3 } from "./types.ts";

/**
 * Vertex-normal based edits: Shrink / Fatten (Alt+S), Extrude Faces Along Normals and Extrude
 * Individual Faces (Alt+E), plus Shade Smooth / Flat.
 */

function clean(n: number): number {
  const r = Math.round(n * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
}

/**
 * Averaged unit vertex normals (the sum of the unit normals of the incident faces).
 * `onlyFaces` restricts which faces contribute. Vertices with no usable normal are absent.
 */
export function averagedVertexNormals(
  mesh: PolyMeshData,
  onlyFaces?: ReadonlySet<string>
): Map<number, Vec3> {
  const sums = new Map<number, Vec3>();
  for (const f of mesh.faces) {
    if (onlyFaces && !onlyFaces.has(f.id)) continue;
    const n = computeFaceNormal(mesh.vertices, f);
    if (vec3Length(n) < 1e-9) continue;
    for (const v of f.verts) sums.set(v, vec3Add(sums.get(v) ?? [0, 0, 0], n));
  }
  const out = new Map<number, Vec3>();
  for (const [v, s] of sums) if (vec3Length(s) > 1e-9) out.set(v, vec3Normalize(s));
  return out;
}

/** Shrink / Fatten: moves `vertices` along their averaged normals by `distancePx` (negative shrinks). */
export function shrinkFatten(
  mesh: PolyMeshData,
  vertices: ReadonlyArray<number>,
  distancePx: number,
  normalFaces?: ReadonlySet<string>
): PolyMeshData {
  const out = clonePolyMeshData(mesh);
  if (!Number.isFinite(distancePx) || Math.abs(distancePx) < 1e-9) return out;
  const normals = averagedVertexNormals(mesh, normalFaces);
  for (const v of new Set(vertices)) {
    const n = normals.get(v);
    const p = out.vertices[v];
    if (!n || !p) continue;
    const q = vec3Add(p, vec3Scale(n, distancePx));
    out.vertices[v] = [clean(q[0]), clean(q[1]), clean(q[2])];
  }
  return out;
}

/**
 * Extrude Individual Faces: every selected face is lifted off on its own (new vertices, side
 * walls on all its edges) by `distancePx` along its own normal.
 */
export function extrudeIndividualFaces(
  mesh: PolyMeshData,
  faceIds: ReadonlyArray<string>,
  distancePx: number
): { mesh: PolyMeshData; extrudedFaceIds: string[]; sideFaceIds: string[] } {
  const out = clonePolyMeshData(mesh);
  const picked = new Set(faceIds);
  const dist = Number.isFinite(distancePx) ? distancePx : 0;
  const alloc = makeIdAllocator(new Set(out.faces.map((f) => f.id)), "extrude-ind");
  const extrudedFaceIds: string[] = [];
  const sideFaceIds: string[] = [];
  const sides: PolyFace[] = [];
  const baseVerts = mesh.vertices;
  for (const face of out.faces) {
    if (!picked.has(face.id)) continue;
    const normal = computeFaceNormal(baseVerts, face);
    const oldVerts = [...face.verts];
    const newVerts = oldVerts.map((v) => {
      const p = baseVerts[v];
      const q = vec3Add(p, vec3Scale(normal, dist));
      out.vertices.push([clean(q[0]), clean(q[1]), clean(q[2])]);
      return out.vertices.length - 1;
    });
    face.verts = newVerts;
    extrudedFaceIds.push(face.id);
    const n = oldVerts.length;
    const absDist = clean(Math.abs(dist));
    for (let i = 0; i < n; i++) {
      const a = oldVerts[i];
      const b = oldVerts[(i + 1) % n];
      const len = clean(Math.max(1e-6, vec3Length(vec3Sub(baseVerts[b], baseVerts[a]))));
      const cols =
        face.colors && face.colors.length === n
          ? [face.colors[i], face.colors[(i + 1) % n], face.colors[(i + 1) % n], face.colors[i]]
          : undefined;
      const uvs: Vec2[] = [
        [0, absDist],
        [len, absDist],
        [len, 0],
        [0, 0],
      ];
      const side: PolyFace = {
        id: alloc(),
        verts: [a, b, newVerts[(i + 1) % n], newVerts[i]],
        uvs,
        triSplit: "02",
        flatShading: face.flatShading ?? true,
        materialId: face.materialId,
      };
      if (cols) side.colors = cols;
      sides.push(side);
      sideFaceIds.push(side.id);
    }
  }
  out.faces.push(...sides.map(clonePolyFace));
  return { mesh: out, extrudedFaceIds, sideFaceIds };
}

/** Shade Smooth / Shade Flat on the given faces (all faces when `faceIds` is null). */
export function setFacesSmooth(
  mesh: PolyMeshData,
  faceIds: ReadonlyArray<string> | null,
  smooth: boolean
): PolyMeshData {
  const out = clonePolyMeshData(mesh);
  const picked = faceIds ? new Set(faceIds) : null;
  for (const f of out.faces) {
    if (!picked || picked.has(f.id)) f.flatShading = !smooth;
  }
  return out;
}
