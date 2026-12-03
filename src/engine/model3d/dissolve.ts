import { clonePolyMeshData } from "./Model3DEngine.ts";
import { edgeKey } from "./boxSelect.ts";
import { setLooseEdges } from "./looseEdges.ts";
import { compactUnusedVertices, isolatedVertexSet } from "./meshOps.ts";
import {
  faceStyleOf,
  makeIdAllocator,
  polygonToFaces,
  type PolyCorner,
  type PolyFaceStyle,
} from "./polyFaces.ts";
import type { PolyFace, PolyMeshData } from "./types.ts";

/**
 * Dissolve (Ctrl+X): removes vertices, edges or faces while merging the faces around them.
 *
 * Faces are triangles and quads only, so a merged polygon is split back into quads (preferred)
 * and triangles by `polygonToFaces`. Before that, corners the dissolve left with only two edges
 * (e.g. the ends of a dissolved edge loop between two quad strips) are removed from their
 * polygons, so each pair of quads across a dissolved loop edge becomes one quad again.
 */

export interface DissolveResult {
  mesh: PolyMeshData;
  /** Faces created by merging (the dissolved region), for selection. */
  faceIds: string[];
  /** Edges (dissolve edges / vertices) or faces (dissolve faces) that were actually merged. */
  dissolvedCount: number;
  /** Old vertex index -> new vertex index for surviving vertices. */
  vertexMap: Map<number, number>;
}

interface Entry {
  face: PolyFace;
  corners: PolyCorner[];
  style: PolyFaceStyle;
  changed: boolean;
  /** Result of merging a face group (selected afterwards), as opposed to a face that only lost corners. */
  merged: boolean;
}

function faceCorners(f: PolyFace): PolyCorner[] {
  const cols = f.colors && f.colors.length === f.verts.length ? f.colors : undefined;
  return f.verts.map((v, i) => ({ v, uv: f.uvs[i] ?? [0, 0], color: cols?.[i] }));
}

interface HalfEdge {
  from: number;
  to: number;
  corner: PolyCorner;
}

/** Boundary polygon of a face group, or null when it is pinched / has holes. */
function groupBoundary(faces: PolyFace[], merged: ReadonlySet<string>): PolyCorner[] | null {
  const halfEdges: HalfEdge[] = [];
  for (const f of faces) {
    const corners = faceCorners(f);
    const n = f.verts.length;
    for (let i = 0; i < n; i++) {
      const a = f.verts[i];
      const b = f.verts[(i + 1) % n];
      if (merged.has(edgeKey(a, b))) continue;
      halfEdges.push({ from: a, to: b, corner: corners[i] });
    }
  }
  if (halfEdges.length < 3) return null;
  const byFrom = new Map<number, HalfEdge>();
  for (const he of halfEdges) {
    if (byFrom.has(he.from)) return null; // pinch point
    byFrom.set(he.from, he);
  }
  const ring: PolyCorner[] = [];
  const start = halfEdges[0];
  let cur: HalfEdge | undefined = start;
  while (cur && ring.length <= halfEdges.length) {
    ring.push(cur.corner);
    cur = byFrom.get(cur.to);
    if (cur === start) break;
  }
  return cur === start && ring.length === halfEdges.length ? ring : null;
}

function dissolveCore(
  input: PolyMeshData,
  edgeKeys: ReadonlySet<string>,
  forcedVerts: ReadonlySet<number>,
  autoClean: boolean,
  dropLoose: ReadonlySet<string> = new Set()
): DissolveResult {
  const mesh = clonePolyMeshData(input);
  const faces = mesh.faces;
  const occ = new Map<string, Array<{ fi: number; i: number }>>();
  faces.forEach((f, fi) => {
    const n = f.verts.length;
    for (let i = 0; i < n; i++) {
      const k = edgeKey(f.verts[i], f.verts[(i + 1) % n]);
      const list = occ.get(k);
      if (list) list.push({ fi, i });
      else occ.set(k, [{ fi, i }]);
    }
  });

  const parent = faces.map((_, i) => i);
  const find = (x: number): number => {
    let cur = x;
    while (parent[cur] !== cur) {
      parent[cur] = parent[parent[cur]];
      cur = parent[cur];
    }
    return cur;
  };
  const valid = new Set<string>();
  for (const k of edgeKeys) {
    const o = occ.get(k);
    if (!o || o.length !== 2 || o[0].fi === o[1].fi) continue;
    const d0 = faces[o[0].fi].verts[o[0].i];
    const d1 = faces[o[1].fi].verts[o[1].i];
    if (d0 === d1) continue; // inconsistent winding: leave it
    valid.add(k);
    const ra = find(o[0].fi);
    const rb = find(o[1].fi);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  }

  const groups = new Map<number, number[]>();
  faces.forEach((_, fi) => {
    const r = find(fi);
    const list = groups.get(r);
    if (list) list.push(fi);
    else groups.set(r, [fi]);
  });

  const entries: Entry[] = [];
  const cleanCandidates = new Set<number>(forcedVerts);
  let dissolvedCount = 0;
  for (const members of groups.values()) {
    members.sort((a, b) => a - b);
    const first = faces[members[0]];
    if (members.length > 1) {
      const groupFaces = members.map((fi) => faces[fi]);
      const ring = groupBoundary(groupFaces, valid);
      if (ring) {
        const groupEdges = new Set<string>();
        for (const f of groupFaces) {
          const n = f.verts.length;
          for (let i = 0; i < n; i++) {
            const k = edgeKey(f.verts[i], f.verts[(i + 1) % n]);
            if (valid.has(k)) groupEdges.add(k);
          }
        }
        dissolvedCount += groupEdges.size;
        if (autoClean) {
          for (const k of groupEdges) {
            const [a, b] = k.split(":").map(Number);
            cleanCandidates.add(a);
            cleanCandidates.add(b);
          }
        }
        entries.push({ face: first, corners: ring, style: faceStyleOf(first), changed: true, merged: true });
        continue;
      }
    }
    for (const fi of members) {
      entries.push({ face: faces[fi], corners: faceCorners(faces[fi]), style: faceStyleOf(faces[fi]), changed: false, merged: false });
    }
  }

  // Corners left with two edges (or force-dissolved) leave their polygons.
  if (cleanCandidates.size > 0) {
    const neighbors = new Map<number, Set<number>>();
    const link = (a: number, b: number) => {
      let s = neighbors.get(a);
      if (!s) neighbors.set(a, (s = new Set()));
      s.add(b);
    };
    for (const e of entries) {
      const n = e.corners.length;
      for (let i = 0; i < n; i++) {
        const a = e.corners[i].v;
        const b = e.corners[(i + 1) % n].v;
        if (a === b) continue;
        link(a, b);
        link(b, a);
      }
    }
    for (const [a, b] of mesh.edges ?? []) {
      link(a, b);
      link(b, a);
    }
    const remove = new Set<number>();
    for (const c of cleanCandidates) {
      if (forcedVerts.has(c) || (neighbors.get(c)?.size ?? 0) <= 2) remove.add(c);
    }
    for (const e of entries) {
      if (!e.corners.some((c) => remove.has(c.v))) continue;
      e.corners = e.corners.filter((c) => !remove.has(c.v));
      e.changed = true;
    }
  }

  const used = new Set(faces.map((f) => f.id));
  const alloc = makeIdAllocator(used, "dissolve");
  const outFaces: PolyFace[] = [];
  const faceIds: string[] = [];
  for (const e of entries) {
    if (!e.changed) {
      outFaces.push(e.face);
      continue;
    }
    const made = polygonToFaces(e.corners, mesh.vertices, e.style, e.face.id, alloc);
    for (const f of made) {
      outFaces.push(f);
      if (e.merged) faceIds.push(f.id);
    }
  }
  mesh.faces = outFaces;
  if (mesh.edges && (dropLoose.size > 0 || forcedVerts.size > 0)) {
    setLooseEdges(
      mesh,
      mesh.edges.filter(
        ([a, b]) => !dropLoose.has(edgeKey(a, b)) && !forcedVerts.has(a) && !forcedVerts.has(b)
      )
    );
  }
  const keep = isolatedVertexSet(input);
  for (const v of forcedVerts) keep.delete(v);
  const vertexMap = new Map<number, number>();
  const compacted = compactUnusedVertices(mesh, keep, vertexMap);
  return { mesh: compacted, faceIds, dissolvedCount, vertexMap };
}

/** Dissolves the edges: the two faces on each manifold edge merge (wire edges are removed). */
export function dissolveEdges(
  mesh: PolyMeshData,
  edges: ReadonlyArray<readonly [number, number]>
): DissolveResult {
  const keys = new Set(edges.map(([a, b]) => edgeKey(a, b)));
  return dissolveCore(mesh, keys, new Set(), true, keys);
}

/** Dissolves vertices: the faces around each merge into one region and the vertex disappears. */
export function dissolveVertices(mesh: PolyMeshData, vertices: ReadonlyArray<number>): DissolveResult {
  const verts = new Set(vertices.filter((v) => v >= 0 && v < mesh.vertices.length));
  const keys = new Set<string>();
  for (const f of mesh.faces) {
    const n = f.verts.length;
    for (let i = 0; i < n; i++) {
      const a = f.verts[i];
      const b = f.verts[(i + 1) % n];
      if (verts.has(a) || verts.has(b)) keys.add(edgeKey(a, b));
    }
  }
  return dissolveCore(mesh, keys, verts, false);
}

/** Dissolves faces: selected faces that touch across an edge merge into one region. */
export function dissolveFaces(mesh: PolyMeshData, faceIds: ReadonlyArray<string>): DissolveResult {
  const picked = new Set(faceIds);
  const owners = new Map<string, string[]>();
  for (const f of mesh.faces) {
    if (!picked.has(f.id)) continue;
    const n = f.verts.length;
    for (let i = 0; i < n; i++) {
      const k = edgeKey(f.verts[i], f.verts[(i + 1) % n]);
      const list = owners.get(k);
      if (list) list.push(f.id);
      else owners.set(k, [f.id]);
    }
  }
  const keys = new Set<string>();
  for (const [k, ids] of owners) if (ids.length === 2) keys.add(k);
  const res = dissolveCore(mesh, keys, new Set(), true);
  // A selected face that touched no other selected face stays as it is (still part of the result).
  const survivors = new Set(res.mesh.faces.map((f) => f.id));
  const lone = faceIds.filter((id) => survivors.has(id) && !res.faceIds.includes(id));
  return { ...res, faceIds: [...res.faceIds, ...lone] };
}
