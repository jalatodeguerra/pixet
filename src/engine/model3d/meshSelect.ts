import { edgeKey } from "./boxSelect.ts";
import { setLooseEdges } from "./looseEdges.ts";
import { clonePolyFace } from "./Model3DEngine.ts";
import type { PolyMeshData, SelectionGranularity, Vec3 } from "./types.ts";

/**
 * Pure Edit Mode selection helpers: shortest path (Ctrl+click), select linked
 * (L / Ctrl+L), grow / shrink (Ctrl+Numpad +/-), hide filtering (H) and
 * duplicate (Shift+D). No engine or three.js state.
 */

type Edge = [number, number];
type EditGranularity = Exclude<SelectionGranularity, "object">;

export interface ElementSelection {
  vertices: number[];
  edges: Edge[];
  faces: string[];
}

function canon(a: number, b: number): Edge {
  return a < b ? [a, b] : [b, a];
}

function dist(mesh: PolyMeshData, a: number, b: number): number {
  const va = mesh.vertices[a];
  const vb = mesh.vertices[b];
  if (!va || !vb) return Infinity;
  return Math.hypot(va[0] - vb[0], va[1] - vb[1], va[2] - vb[2]);
}

/** Vertex -> neighbour vertices along mesh edges. */
function buildVertexAdjacency(mesh: PolyMeshData): Map<number, Set<number>> {
  const adj = new Map<number, Set<number>>();
  const link = (a: number, b: number) => {
    let s = adj.get(a);
    if (!s) adj.set(a, (s = new Set()));
    s.add(b);
  };
  for (const f of mesh.faces) {
    const n = f.verts.length;
    for (let i = 0; i < n; i++) {
      const a = f.verts[i];
      const b = f.verts[(i + 1) % n];
      if (a === b) continue;
      link(a, b);
      link(b, a);
    }
  }
  for (const [a, b] of mesh.edges ?? []) {
    link(a, b);
    link(b, a);
  }
  return adj;
}

/** Tiny binary heap keyed by cost; enough for low-poly meshes. */
class MinHeap {
  private items: Array<{ k: number; v: number }> = [];
  get size(): number {
    return this.items.length;
  }
  push(v: number, k: number): void {
    const a = this.items;
    a.push({ k, v });
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].k <= a[i].k) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop(): { k: number; v: number } | undefined {
    const a = this.items;
    if (a.length === 0) return undefined;
    const top = a[0];
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l].k < a[m].k) m = l;
        if (r < a.length && a[r].k < a[m].k) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

/**
 * Dijkstra over the edge graph, weighted by edge length, returning the path
 * `from .. to` inclusive, or null when the two are not connected. When
 * `from === to` the path is just that vertex.
 */
export function shortestVertexPath(
  mesh: PolyMeshData,
  from: number,
  to: number
): number[] | null {
  if (from === to) return [from];
  const adj = buildVertexAdjacency(mesh);
  if (!adj.has(from) || !adj.has(to)) return null;
  const best = new Map<number, number>([[from, 0]]);
  const prev = new Map<number, number>();
  const heap = new MinHeap();
  heap.push(from, 0);
  while (heap.size > 0) {
    const cur = heap.pop()!;
    if (cur.k > (best.get(cur.v) ?? Infinity)) continue;
    if (cur.v === to) break;
    for (const nb of adj.get(cur.v) ?? []) {
      const nk = cur.k + dist(mesh, cur.v, nb);
      if (nk < (best.get(nb) ?? Infinity)) {
        best.set(nb, nk);
        prev.set(nb, cur.v);
        heap.push(nb, nk);
      }
    }
  }
  if (!best.has(to)) return null;
  const path = [to];
  while (path[0] !== from) {
    const p = prev.get(path[0]);
    if (p === undefined) return null;
    path.unshift(p);
  }
  return path;
}

/**
 * Shortest path between two edges: the cheapest vertex path between any
 * endpoint of `from` and any endpoint of `to`, plus both edges themselves.
 */
export function shortestEdgePath(
  mesh: PolyMeshData,
  from: Edge,
  to: Edge
): Edge[] | null {
  const out = new Map<string, Edge>();
  const add = (a: number, b: number) => out.set(edgeKey(a, b), canon(a, b));
  add(from[0], from[1]);
  add(to[0], to[1]);
  if (edgeKey(from[0], from[1]) === edgeKey(to[0], to[1])) return [...out.values()];
  let bestPath: number[] | null = null;
  let bestLen = Infinity;
  for (const a of from) {
    for (const b of to) {
      const p = shortestVertexPath(mesh, a, b);
      if (!p) continue;
      let len = 0;
      for (let i = 0; i + 1 < p.length; i++) len += dist(mesh, p[i], p[i + 1]);
      if (len < bestLen) {
        bestLen = len;
        bestPath = p;
      }
    }
  }
  if (!bestPath) return null;
  for (let i = 0; i + 1 < bestPath.length; i++) add(bestPath[i], bestPath[i + 1]);
  return [...out.values()];
}

function faceCentroid(mesh: PolyMeshData, verts: readonly number[]): Vec3 {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const vi of verts) {
    const v = mesh.vertices[vi] ?? [0, 0, 0];
    x += v[0];
    y += v[1];
    z += v[2];
  }
  const n = Math.max(1, verts.length);
  return [x / n, y / n, z / n];
}

/** Face id -> faces sharing an edge with it. */
function buildFaceAdjacency(mesh: PolyMeshData): Map<string, string[]> {
  const byEdge = new Map<string, string[]>();
  for (const f of mesh.faces) {
    const n = f.verts.length;
    for (let i = 0; i < n; i++) {
      const k = edgeKey(f.verts[i], f.verts[(i + 1) % n]);
      const list = byEdge.get(k);
      if (list) list.push(f.id);
      else byEdge.set(k, [f.id]);
    }
  }
  const adj = new Map<string, string[]>();
  for (const ids of byEdge.values()) {
    for (const a of ids) {
      for (const b of ids) {
        if (a === b) continue;
        const l = adj.get(a);
        if (l) l.push(b);
        else adj.set(a, [b]);
      }
    }
  }
  return adj;
}

/** Shortest face path across shared edges, weighted by centroid distance. */
export function shortestFacePath(
  mesh: PolyMeshData,
  from: string,
  to: string
): string[] | null {
  if (from === to) return [from];
  const faces = new Map(mesh.faces.map((f) => [f.id, f]));
  const index = new Map(mesh.faces.map((f, i) => [f.id, i]));
  const ids = mesh.faces.map((f) => f.id);
  const a = index.get(from);
  const b = index.get(to);
  if (a === undefined || b === undefined) return null;
  const adj = buildFaceAdjacency(mesh);
  const cent = new Map<string, Vec3>();
  const c = (id: string): Vec3 => {
    let v = cent.get(id);
    if (!v) cent.set(id, (v = faceCentroid(mesh, faces.get(id)!.verts)));
    return v;
  };
  const best = new Map<number, number>([[a, 0]]);
  const prev = new Map<number, number>();
  const heap = new MinHeap();
  heap.push(a, 0);
  while (heap.size > 0) {
    const cur = heap.pop()!;
    if (cur.k > (best.get(cur.v) ?? Infinity)) continue;
    if (cur.v === b) break;
    for (const nbId of adj.get(ids[cur.v]) ?? []) {
      const nb = index.get(nbId)!;
      const p = c(ids[cur.v]);
      const q = c(nbId);
      const nk = cur.k + Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      if (nk < (best.get(nb) ?? Infinity)) {
        best.set(nb, nk);
        prev.set(nb, cur.v);
        heap.push(nb, nk);
      }
    }
  }
  if (!best.has(b)) return null;
  const path = [b];
  while (path[0] !== a) {
    const p = prev.get(path[0]);
    if (p === undefined) return null;
    path.unshift(p);
  }
  return path.map((i) => ids[i]);
}

/**
 * Everything connected (through shared vertices) to the seed elements.
 * Seeds are expressed in the active granularity; the result carries the linked
 * elements for all three granularities.
 */
export function selectLinked(
  mesh: PolyMeshData,
  granularity: EditGranularity,
  seed: ElementSelection
): ElementSelection {
  const seedVerts = new Set<number>();
  if (granularity === "vertex") for (const v of seed.vertices) seedVerts.add(v);
  else if (granularity === "edge") for (const [a, b] of seed.edges) (seedVerts.add(a), seedVerts.add(b));
  else {
    const ids = new Set(seed.faces);
    for (const f of mesh.faces) if (ids.has(f.id)) for (const v of f.verts) seedVerts.add(v);
  }
  const adj = buildVertexAdjacency(mesh);
  const seen = new Set<number>();
  const stack = [...seedVerts];
  for (const v of stack) seen.add(v);
  while (stack.length > 0) {
    const v = stack.pop()!;
    for (const nb of adj.get(v) ?? []) {
      if (!seen.has(nb)) {
        seen.add(nb);
        stack.push(nb);
      }
    }
  }
  const edges = new Map<string, Edge>();
  const faces: string[] = [];
  for (const f of mesh.faces) {
    if (!f.verts.some((v) => seen.has(v))) continue;
    faces.push(f.id);
    const n = f.verts.length;
    for (let i = 0; i < n; i++) {
      const a = f.verts[i];
      const b = f.verts[(i + 1) % n];
      if (a !== b) edges.set(edgeKey(a, b), canon(a, b));
    }
  }
  for (const [a, b] of mesh.edges ?? []) {
    if (seen.has(a) || seen.has(b)) edges.set(edgeKey(a, b), canon(a, b));
  }
  return { vertices: [...seen].sort((a, b) => a - b), edges: [...edges.values()], faces };
}

/** Ctrl+Numpad+ : adds the elements touching the selection. */
export function growSelection(
  mesh: PolyMeshData,
  granularity: EditGranularity,
  sel: ElementSelection
): ElementSelection {
  const out: ElementSelection = {
    vertices: [...sel.vertices],
    edges: sel.edges.map((e) => canon(e[0], e[1])),
    faces: [...sel.faces],
  };
  if (granularity === "vertex") {
    const adj = buildVertexAdjacency(mesh);
    const set = new Set(sel.vertices);
    for (const v of sel.vertices) for (const nb of adj.get(v) ?? []) set.add(nb);
    out.vertices = [...set].sort((a, b) => a - b);
  } else if (granularity === "edge") {
    const verts = new Set<number>();
    for (const [a, b] of sel.edges) (verts.add(a), verts.add(b));
    const set = new Map(out.edges.map((e) => [edgeKey(e[0], e[1]), e] as const));
    for (const e of collectEdges(mesh)) {
      if (verts.has(e[0]) || verts.has(e[1])) set.set(edgeKey(e[0], e[1]), e);
    }
    out.edges = [...set.values()];
  } else {
    const verts = new Set<number>();
    const ids = new Set(sel.faces);
    for (const f of mesh.faces) if (ids.has(f.id)) for (const v of f.verts) verts.add(v);
    for (const f of mesh.faces) {
      if (f.verts.some((v) => verts.has(v))) ids.add(f.id);
    }
    out.faces = mesh.faces.filter((f) => ids.has(f.id)).map((f) => f.id);
  }
  return out;
}

/** Ctrl+Numpad- : removes the elements on the boundary of the selection. */
export function shrinkSelection(
  mesh: PolyMeshData,
  granularity: EditGranularity,
  sel: ElementSelection
): ElementSelection {
  const out: ElementSelection = {
    vertices: [...sel.vertices],
    edges: sel.edges.map((e) => canon(e[0], e[1])),
    faces: [...sel.faces],
  };
  if (granularity === "vertex") {
    const adj = buildVertexAdjacency(mesh);
    const set = new Set(sel.vertices);
    out.vertices = sel.vertices.filter((v) => {
      for (const nb of adj.get(v) ?? []) if (!set.has(nb)) return false;
      return true;
    });
  } else if (granularity === "edge") {
    const set = new Set(sel.edges.map(([a, b]) => edgeKey(a, b)));
    const touching = collectEdges(mesh);
    const bad = new Set<number>();
    for (const e of touching) {
      if (!set.has(edgeKey(e[0], e[1]))) (bad.add(e[0]), bad.add(e[1]));
    }
    out.edges = out.edges.filter(([a, b]) => !bad.has(a) && !bad.has(b));
  } else {
    const ids = new Set(sel.faces);
    const bad = new Set<number>();
    for (const f of mesh.faces) if (!ids.has(f.id)) for (const v of f.verts) bad.add(v);
    out.faces = sel.faces.filter((id) => {
      const f = mesh.faces.find((x) => x.id === id);
      return !!f && !f.verts.some((v) => bad.has(v));
    });
  }
  return out;
}

function collectEdges(mesh: PolyMeshData): Edge[] {
  const seen = new Map<string, Edge>();
  for (const f of mesh.faces) {
    const n = f.verts.length;
    for (let i = 0; i < n; i++) {
      const a = f.verts[i];
      const b = f.verts[(i + 1) % n];
      if (a !== b) seen.set(edgeKey(a, b), canon(a, b));
    }
  }
  for (const [a, b] of mesh.edges ?? []) seen.set(edgeKey(a, b), canon(a, b));
  return [...seen.values()];
}

/**
 * Faces H / Shift+H hide. H hides every face touching a selected element;
 * Shift+H hides every face not fully made of selected elements.
 */
export function facesToHide(
  mesh: PolyMeshData,
  granularity: EditGranularity,
  sel: ElementSelection,
  unselected: boolean
): string[] {
  const selVerts = new Set<number>();
  let selEdgeKeys: Set<string> | null = null;
  let selFaces: Set<string> | null = null;
  if (granularity === "vertex") for (const v of sel.vertices) selVerts.add(v);
  else if (granularity === "edge") {
    selEdgeKeys = new Set(sel.edges.map(([a, b]) => edgeKey(a, b)));
    for (const [a, b] of sel.edges) (selVerts.add(a), selVerts.add(b));
  } else selFaces = new Set(sel.faces);

  const out: string[] = [];
  for (const f of mesh.faces) {
    const n = f.verts.length;
    let touches: boolean;
    let fully: boolean;
    if (selFaces) {
      touches = fully = selFaces.has(f.id);
    } else if (selEdgeKeys) {
      let any = false;
      let all = true;
      for (let i = 0; i < n; i++) {
        const has = selEdgeKeys.has(edgeKey(f.verts[i], f.verts[(i + 1) % n]));
        any ||= has;
        all &&= has;
      }
      touches = any;
      fully = all;
    } else {
      touches = f.verts.some((v) => selVerts.has(v));
      fully = f.verts.every((v) => selVerts.has(v));
    }
    if (unselected ? !fully : touches) out.push(f.id);
  }
  return out;
}

/** The mesh minus hidden faces (vertices are shared, so indices stay valid). */
export function withoutHiddenFaces(
  mesh: PolyMeshData,
  hidden: ReadonlySet<string> | ReadonlyArray<string> | undefined
): PolyMeshData {
  if (!hidden) return mesh;
  const set = hidden instanceof Set ? hidden : new Set(hidden);
  if (set.size === 0) return mesh;
  return {
    vertices: mesh.vertices,
    faces: mesh.faces.filter((f) => !set.has(f.id)),
    ...(mesh.edges ? { edges: mesh.edges } : {}),
  };
}

/** Vertex indices referenced by at least one face or loose edge. */
export function usedVertexSet(mesh: PolyMeshData): Set<number> {
  const s = new Set<number>();
  for (const f of mesh.faces) for (const v of f.verts) s.add(v);
  for (const [a, b] of mesh.edges ?? []) (s.add(a), s.add(b));
  return s;
}

/**
 * Vertices that are shown / pickable / selectable: those used by a visible face or loose edge,
 * plus isolated vertices no face or edge (hidden or not) uses, like a Single Vertex object.
 * `full` is the whole mesh, `vis` the same mesh minus Edit Mode hidden faces.
 */
export function visibleVertexSet(full: PolyMeshData, vis: PolyMeshData): Set<number> {
  const out = usedVertexSet(vis);
  const all = vis === full ? out : usedVertexSet(full);
  for (let i = 0; i < full.vertices.length; i++) if (!all.has(i)) out.add(i);
  return out;
}

/**
 * Shift+D: copies the faces made of the selected elements (vertex mode: all
 * corners selected; edge mode: all edges selected; face mode: selected) onto
 * new vertices and returns the copies as the new selection.
 */
export function duplicateSelectedGeometry(
  mesh: PolyMeshData,
  granularity: EditGranularity,
  sel: ElementSelection
): { mesh: PolyMeshData; selection: ElementSelection; faceCount: number } {
  const vertSel = new Set(sel.vertices);
  const edgeSel = new Set(sel.edges.map(([a, b]) => edgeKey(a, b)));
  const faceSel = new Set(sel.faces);
  const targets = mesh.faces.filter((f) => {
    const n = f.verts.length;
    if (granularity === "face") return faceSel.has(f.id);
    if (granularity === "vertex") return f.verts.every((v) => vertSel.has(v));
    for (let i = 0; i < n; i++) {
      if (!edgeSel.has(edgeKey(f.verts[i], f.verts[(i + 1) % n]))) return false;
    }
    return true;
  });
  const looseTargets = (mesh.edges ?? []).filter(([a, b]) =>
    granularity === "vertex"
      ? vertSel.has(a) && vertSel.has(b)
      : granularity === "edge" && edgeSel.has(edgeKey(a, b))
  );
  // Isolated selected vertices (a lone Single Vertex) copy too.
  const usedVerts = usedVertexSet(mesh);
  const lonelyTargets =
    granularity === "vertex"
      ? sel.vertices.filter((v) => v >= 0 && v < mesh.vertices.length && !usedVerts.has(v))
      : [];
  if (targets.length === 0 && looseTargets.length === 0 && lonelyTargets.length === 0) {
    return { mesh, selection: { vertices: [], edges: [], faces: [] }, faceCount: 0 };
  }
  const vertices = mesh.vertices.map((v): Vec3 => [v[0], v[1], v[2]]);
  const faces = mesh.faces.map(clonePolyFace);
  const used = new Set(faces.map((f) => f.id));
  const vmap = new Map<number, number>();
  const newFaceIds: string[] = [];
  const newEdges = new Map<string, Edge>();
  let counter = 0;
  for (const f of targets) {
    const nf = clonePolyFace(f);
    nf.verts = f.verts.map((v) => {
      let m = vmap.get(v);
      if (m === undefined) {
        m = vertices.length;
        const src = mesh.vertices[v] ?? [0, 0, 0];
        vertices.push([src[0], src[1], src[2]]);
        vmap.set(v, m);
      }
      return m;
    });
    let id = `${f.id}-dup`;
    while (used.has(id)) id = `${f.id}-dup${++counter}`;
    used.add(id);
    nf.id = id;
    faces.push(nf);
    newFaceIds.push(id);
    const n = nf.verts.length;
    for (let i = 0; i < n; i++) {
      const a = nf.verts[i];
      const b = nf.verts[(i + 1) % n];
      newEdges.set(edgeKey(a, b), canon(a, b));
    }
  }
  const copyVert = (v: number): number => {
    let m = vmap.get(v);
    if (m === undefined) {
      m = vertices.length;
      const src = mesh.vertices[v] ?? [0, 0, 0];
      vertices.push([src[0], src[1], src[2]]);
      vmap.set(v, m);
    }
    return m;
  };
  const edges: Array<[number, number]> = (mesh.edges ?? []).map((e): [number, number] => [e[0], e[1]]);
  for (const [a, b] of looseTargets) {
    const na = copyVert(a);
    const nb = copyVert(b);
    edges.push([na, nb]);
    newEdges.set(edgeKey(na, nb), canon(na, nb));
  }
  for (const v of lonelyTargets) copyVert(v);
  const outMesh: PolyMeshData = { vertices, faces };
  setLooseEdges(outMesh, edges);
  return {
    mesh: outMesh,
    faceCount: targets.length,
    selection: {
      vertices: [...vmap.values()].sort((a, b) => a - b),
      edges: [...newEdges.values()],
      faces: newFaceIds,
    },
  };
}

// ---------------------------------------------------------------------------
// Select Boundary Loop / Select Non-Manifold
// ---------------------------------------------------------------------------

/** Faces using each (canonical) edge, keyed by `edgeKey`. */
function edgeFaceCounts(faces: ReadonlyArray<{ verts: readonly number[] }>): Map<string, { edge: Edge; count: number }> {
  const counts = new Map<string, { edge: Edge; count: number }>();
  for (const f of faces) {
    const n = f.verts.length;
    for (let i = 0; i < n; i++) {
      const a = f.verts[i];
      const b = f.verts[(i + 1) % n];
      if (a === b) continue;
      const k = edgeKey(a, b);
      const cur = counts.get(k);
      if (cur) cur.count += 1;
      else counts.set(k, { edge: canon(a, b), count: 1 });
    }
  }
  return counts;
}

/**
 * Select Boundary Loop: the outer boundary of a face region. An edge is on the boundary when
 * exactly one of the region's faces uses it (its other side is an unselected face or open space).
 * With no faces given the region is the whole mesh, which finds the open holes of a mesh.
 */
export function boundaryLoopEdges(
  mesh: PolyMeshData,
  faceIds: ReadonlyArray<string> = []
): Edge[] {
  const ids = new Set(faceIds);
  const region = ids.size > 0 ? mesh.faces.filter((f) => ids.has(f.id)) : mesh.faces;
  const out: Edge[] = [];
  for (const { edge, count } of edgeFaceCounts(region).values()) {
    if (count === 1) out.push(edge);
  }
  return out;
}

export interface NonManifoldSelection {
  /** Edges used by one face (boundary), three or more faces, or by no face (loose wire edges). */
  edges: Edge[];
  /** Endpoints of those edges plus vertices no face or edge uses. */
  vertices: number[];
}

/**
 * Select Non-Manifold: edges whose face count is not exactly two (open boundaries, T-junctions,
 * internal faces) plus loose wire edges, and isolated vertices for vertex mode.
 */
export function nonManifoldElements(mesh: PolyMeshData): NonManifoldSelection {
  const counts = edgeFaceCounts(mesh.faces);
  const edges: Edge[] = [];
  const verts = new Set<number>();
  for (const { edge, count } of counts.values()) {
    if (count !== 2) {
      edges.push(edge);
      verts.add(edge[0]);
      verts.add(edge[1]);
    }
  }
  for (const [a, b] of mesh.edges ?? []) {
    if (a === b || counts.has(edgeKey(a, b))) continue; // face edges were judged by their face count
    edges.push(canon(a, b));
    verts.add(a);
    verts.add(b);
  }
  const used = usedVertexSet(mesh);
  for (let i = 0; i < mesh.vertices.length; i++) if (!used.has(i)) verts.add(i);
  // Wire edges can repeat (a loose edge listed twice); keep one of each.
  const seen = new Set<string>();
  const unique = edges.filter((e) => {
    const k = edgeKey(e[0], e[1]);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { edges: unique, vertices: [...verts].sort((a, b) => a - b) };
}
