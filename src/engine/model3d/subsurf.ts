import { clonePolyFace } from "./Model3DEngine.ts";
import { edgeKey } from "./boxSelect.ts";
import { lerpColor } from "./meshOps.ts";
import { faceStyleOf, makeIdAllocator, polygonToFaces, type PolyCorner } from "./polyFaces.ts";
import type { PolyFace, PolyMeshData, Vec2, Vec3 } from "./types.ts";

/**
 * Catmull-Clark subdivision for tri / quad meshes. Every subdivided n-gon becomes n quads; UVs and
 * vertex colors are interpolated linearly (UV seams are not smoothed).
 *
 * `faces` limits the subdivision to those face indices (Edit Mode "Subdivide Smooth" on a face
 * selection): vertices on the border of the region stay put and border edges get plain midpoints
 * (a crease), neighbouring faces receive the new edge vertices so the mesh stays watertight.
 */

function avg3(pts: ReadonlyArray<Vec3>): Vec3 {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const p of pts) {
    x += p[0];
    y += p[1];
    z += p[2];
  }
  const n = Math.max(1, pts.length);
  return [x / n, y / n, z / n];
}

function avg2(pts: ReadonlyArray<Vec2>): Vec2 {
  let x = 0;
  let y = 0;
  for (const p of pts) {
    x += p[0];
    y += p[1];
  }
  const n = Math.max(1, pts.length);
  return [x / n, y / n];
}

function avgColor(cols: ReadonlyArray<string>): string {
  let acc = cols[0];
  for (let i = 1; i < cols.length; i++) acc = lerpColor(acc, cols[i], 1 / (i + 1));
  return acc;
}

export function catmullClark(
  mesh: PolyMeshData,
  faces?: ReadonlySet<number> | null
): PolyMeshData {
  const nF = mesh.faces.length;
  const inS = (fi: number): boolean => {
    const f = mesh.faces[fi];
    if (f.verts.length !== 3 && f.verts.length !== 4) return false;
    return !faces || faces.has(fi);
  };

  const edgeFaces = new Map<string, number[]>();
  const vertFaces: number[][] = mesh.vertices.map(() => []);
  for (let fi = 0; fi < nF; fi++) {
    const f = mesh.faces[fi];
    const n = f.verts.length;
    for (let i = 0; i < n; i++) {
      const k = edgeKey(f.verts[i], f.verts[(i + 1) % n]);
      const l = edgeFaces.get(k);
      if (l) l.push(fi);
      else edgeFaces.set(k, [fi]);
      vertFaces[f.verts[i]].push(fi);
    }
  }

  const vertices: Vec3[] = mesh.vertices.map((v): Vec3 => [v[0], v[1], v[2]]);
  const facePoint = new Map<number, number>();
  for (let fi = 0; fi < nF; fi++) {
    if (!inS(fi)) continue;
    facePoint.set(fi, -1); // index assigned below, after edge points, to keep vertex order stable
  }
  const fpPos = new Map<number, Vec3>();
  for (const fi of facePoint.keys()) fpPos.set(fi, avg3(mesh.faces[fi].verts.map((v) => mesh.vertices[v])));

  // Edge points.
  const edgePoint = new Map<string, number>();
  const edgeList: Array<{ key: string; a: number; b: number }> = [];
  for (const [key, fl] of edgeFaces) {
    if (!fl.some((fi) => facePoint.has(fi))) continue;
    const [a, b] = key.split(":").map(Number);
    edgeList.push({ key, a, b });
  }
  for (const e of edgeList) {
    const fl = edgeFaces.get(e.key) as number[];
    const pa = mesh.vertices[e.a];
    const pb = mesh.vertices[e.b];
    let p: Vec3;
    if (fl.length === 2 && fl.every((fi) => facePoint.has(fi))) {
      const f1 = fpPos.get(fl[0]) as Vec3;
      const f2 = fpPos.get(fl[1]) as Vec3;
      p = [
        (pa[0] + pb[0] + f1[0] + f2[0]) / 4,
        (pa[1] + pb[1] + f1[1] + f2[1]) / 4,
        (pa[2] + pb[2] + f1[2] + f2[2]) / 4,
      ];
    } else {
      p = [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2];
    }
    edgePoint.set(e.key, vertices.length);
    vertices.push(p);
  }
  for (const [fi, pos] of fpPos) {
    facePoint.set(fi, vertices.length);
    vertices.push(pos);
  }

  // Original vertex positions.
  for (let v = 0; v < mesh.vertices.length; v++) {
    const fl = vertFaces[v];
    if (fl.length === 0 || !fl.every((fi) => facePoint.has(fi))) continue;
    const P = mesh.vertices[v];
    const nbrEdges = new Map<string, number>(); // edgeKey -> other vertex
    for (const fi of fl) {
      const f = mesh.faces[fi];
      const n = f.verts.length;
      const i = f.verts.indexOf(v);
      for (const j of [(i + 1) % n, (i + n - 1) % n]) nbrEdges.set(edgeKey(v, f.verts[j]), f.verts[j]);
    }
    const boundary = [...nbrEdges.keys()].filter((k) => (edgeFaces.get(k) as number[]).length === 1);
    if (boundary.length === 0) {
      if (![...nbrEdges.keys()].every((k) => (edgeFaces.get(k) as number[]).length === 2)) continue;
      const n = fl.length;
      if (nbrEdges.size !== n || n < 3) continue; // non-manifold fan
      const Q = avg3(fl.map((fi) => fpPos.get(fi) as Vec3));
      const R = avg3([...nbrEdges.values()].map((u) => avg3([P, mesh.vertices[u]])));
      vertices[v] = [
        (Q[0] + 2 * R[0] + (n - 3) * P[0]) / n,
        (Q[1] + 2 * R[1] + (n - 3) * P[1]) / n,
        (Q[2] + 2 * R[2] + (n - 3) * P[2]) / n,
      ];
    } else if (boundary.length === 2) {
      const [e1, e2] = boundary.map((k) => mesh.vertices[nbrEdges.get(k) as number]);
      vertices[v] = [
        (6 * P[0] + e1[0] + e2[0]) / 8,
        (6 * P[1] + e1[1] + e2[1]) / 8,
        (6 * P[2] + e1[2] + e2[2]) / 8,
      ];
    }
  }

  // Faces.
  const used = new Set(mesh.faces.map((f) => f.id));
  const out: PolyFace[] = [];
  for (let fi = 0; fi < nF; fi++) {
    const f = mesh.faces[fi];
    const n = f.verts.length;
    const uvs: Vec2[] = f.verts.map((_, i) => f.uvs[i] ?? [0, 0]);
    const cols = f.colors && f.colors.length === n ? f.colors : undefined;
    if (inS(fi)) {
      const fc = facePoint.get(fi) as number;
      const cu = avg2(uvs);
      const cc = cols ? avgColor(cols) : undefined;
      const eIdx = (i: number) => edgePoint.get(edgeKey(f.verts[i], f.verts[(i + 1) % n])) as number;
      const eUv = (i: number) => avg2([uvs[i], uvs[(i + 1) % n]]);
      const eCol = (i: number) => (cols ? lerpColor(cols[i], cols[(i + 1) % n], 0.5) : undefined);
      for (let i = 0; i < n; i++) {
        const prev = (i + n - 1) % n;
        const quad: PolyFace = clonePolyFace(f);
        quad.id = i === 0 ? f.id : `${f.id}-s${i}`;
        if (i !== 0) {
          let k = i;
          while (used.has(quad.id)) quad.id = `${f.id}-s${++k}-c`;
          used.add(quad.id);
        }
        quad.verts = [f.verts[i], eIdx(i), fc, eIdx(prev)];
        quad.uvs = [uvs[i], eUv(i), cu, eUv(prev)];
        if (cols && cc) quad.colors = [cols[i], eCol(i) as string, cc, eCol(prev) as string];
        else delete quad.colors;
        quad.triSplit = "02";
        out.push(quad);
      }
      continue;
    }
    // Neighbour of a subdivided face: take the new edge vertices.
    const ring: PolyCorner[] = [];
    let inserted = false;
    for (let i = 0; i < n; i++) {
      ring.push({ v: f.verts[i], uv: uvs[i], color: cols?.[i] });
      const ep = edgePoint.get(edgeKey(f.verts[i], f.verts[(i + 1) % n]));
      if (ep !== undefined) {
        inserted = true;
        ring.push({ v: ep, uv: avg2([uvs[i], uvs[(i + 1) % n]]), color: cols ? lerpColor(cols[i], cols[(i + 1) % n], 0.5) : undefined });
      }
    }
    if (!inserted) {
      out.push(clonePolyFace(f));
      continue;
    }
    const alloc = makeIdAllocator(used, `${f.id}-e`);
    out.push(...polygonToFaces(ring, vertices, faceStyleOf(f), f.id, alloc));
  }
  return { vertices, faces: out };
}
