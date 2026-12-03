import { edgeKey } from "./boxSelect.ts";
import { clonePolyMeshData } from "./Model3DEngine.ts";
import { polygonNormal } from "./polyFaces.ts";
import type { ElementSelection } from "./meshSelect.ts";
import type { PolyFace, PolyMeshData, SelectionGranularity, Vec2, Vec3 } from "./types.ts";

/**
 * Quad workflow helpers (pure): Tris to Quads (Blender Alt+J), Triangulate Faces (Ctrl+T in
 * Blender), select faces by number of sides, and true edge-loop / face-loop walks.
 * Faces are only ever tris or quads here, there are no n-gons.
 */

type Edge = [number, number];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function len(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}
function canon(a: number, b: number): Edge {
  return a < b ? [a, b] : [b, a];
}

function faceEdges(f: PolyFace): Edge[] {
  const out: Edge[] = [];
  const n = f.verts.length;
  for (let i = 0; i < n; i++) out.push(canon(f.verts[i], f.verts[(i + 1) % n]));
  return out;
}

function buildEdgeFaces(mesh: PolyMeshData): Map<string, PolyFace[]> {
  const map = new Map<string, PolyFace[]>();
  for (const f of mesh.faces) {
    for (const [a, b] of faceEdges(f)) {
      const k = edgeKey(a, b);
      const list = map.get(k);
      if (list) list.push(f);
      else map.set(k, [f]);
    }
  }
  return map;
}

/**
 * Faces implied by a selection: face mode uses the faces; vertex / edge mode use the faces
 * whose every vertex / edge is selected. Returns null when nothing is selected at all.
 */
export function facesFromSelection(
  mesh: PolyMeshData,
  granularity: SelectionGranularity,
  sel: ElementSelection
): string[] | null {
  if (granularity === "face") {
    return sel.faces.length === 0 ? null : [...sel.faces];
  }
  if (granularity === "vertex") {
    if (sel.vertices.length === 0) return null;
    const set = new Set(sel.vertices);
    return mesh.faces.filter((f) => f.verts.every((v) => set.has(v))).map((f) => f.id);
  }
  if (granularity === "edge") {
    if (sel.edges.length === 0) return null;
    const set = new Set(sel.edges.map(([a, b]) => edgeKey(a, b)));
    return mesh.faces
      .filter((f) => faceEdges(f).every(([a, b]) => set.has(edgeKey(a, b))))
      .map((f) => f.id);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------

export interface MeshStats {
  verts: number;
  edges: number;
  faces: number;
  /** Render triangles: 1 per tri face, 2 per quad. */
  tris: number;
  /** Faces with 3 sides. */
  triFaces: number;
  /** Faces with 4 sides. */
  quads: number;
}

/** Blender-style scene statistics for one mesh (only vertices that faces use are counted). */
export function computeMeshStats(mesh: PolyMeshData): MeshStats {
  const usedVerts = new Set<number>();
  const edges = new Set<string>();
  let triFaces = 0;
  let quads = 0;
  for (const f of mesh.faces) {
    if (f.verts.length === 3) triFaces++;
    else if (f.verts.length === 4) quads++;
    const n = f.verts.length;
    for (let i = 0; i < n; i++) {
      usedVerts.add(f.verts[i]);
      edges.add(edgeKey(f.verts[i], f.verts[(i + 1) % n]));
    }
  }
  // Loose (wire) edges and isolated vertices count too, like Blender's statistics.
  for (const [a, b] of mesh.edges ?? []) edges.add(edgeKey(a, b));
  return {
    verts: Math.max(usedVerts.size, mesh.vertices.length),
    edges: edges.size,
    faces: mesh.faces.length,
    tris: triFaces + quads * 2,
    triFaces,
    quads,
  };
}

// ---------------------------------------------------------------------------
// Tris to Quads
// ---------------------------------------------------------------------------

export interface TrisToQuadsOptions {
  /** Max angle (degrees) between the two triangle normals. Blender default 40. */
  faceAngle: number;
  /** Max deviation (degrees) of any quad corner from 90. Blender default 40. */
  shapeAngle: number;
  /** Refuse pairs whose UVs differ along the shared edge (a UV seam). */
  compareUvs: boolean;
  /** Only merge triangles that use the same material. */
  compareMaterials: boolean;
}

export const TRIS_TO_QUADS_DEFAULTS: TrisToQuadsOptions = {
  faceAngle: 40,
  shapeAngle: 40,
  compareUvs: true,
  compareMaterials: true,
};

export interface TrisToQuadsResult {
  mesh: PolyMeshData;
  /** Ids of the merged quads (they reuse the first triangle's id). */
  quadFaceIds: string[];
  mergedCount: number;
}

const UV_EPS = 1e-4;

function sameUv(a: Vec2 | undefined, b: Vec2 | undefined): boolean {
  if (!a || !b) return a === b;
  return Math.abs(a[0] - b[0]) <= UV_EPS && Math.abs(a[1] - b[1]) <= UV_EPS;
}

interface QuadCandidate {
  a: PolyFace;
  b: PolyFace;
  /** Quad corners as [face, corner index] pairs in winding order. */
  corners: Array<[PolyFace, number]>;
  score: number;
}

/**
 * Scores merging `t1` (p, q, c) with `t2` (q, p, d) along the shared edge p-q. Returns null when
 * the merge is not allowed. Lower score is better.
 */
function scorePair(
  mesh: PolyMeshData,
  t1: PolyFace,
  t2: PolyFace,
  i1: number,
  opts: TrisToQuadsOptions
): QuadCandidate | null {
  const p = t1.verts[i1];
  const q = t1.verts[(i1 + 1) % 3];
  const c = t1.verts[(i1 + 2) % 3];
  const j2 = t2.verts.findIndex((v, k) => v === q && t2.verts[(k + 1) % 3] === p);
  if (j2 < 0) return null; // opposite winding or not the same edge
  const d = t2.verts[(j2 + 2) % 3];
  if (d === c || d === p || d === q) return null;

  if (opts.compareMaterials && t1.materialId !== t2.materialId) return null;
  if ((t1.flatShading ?? true) !== (t2.flatShading ?? true)) return null;
  if (opts.compareUvs) {
    // t1 edge p -> q (corners i1, i1+1) must match t2's corners for p (j2+1) and q (j2)
    const uvP1 = t1.uvs[i1];
    const uvQ1 = t1.uvs[(i1 + 1) % 3];
    const uvQ2 = t2.uvs[j2];
    const uvP2 = t2.uvs[(j2 + 1) % 3];
    if (!sameUv(uvP1, uvP2) || !sameUv(uvQ1, uvQ2)) return null;
  }
  if (!!t1.colors !== !!t2.colors) return null;
  if (t1.colors && t2.colors) {
    if (t1.colors[i1] !== t2.colors[(j2 + 1) % 3] || t1.colors[(i1 + 1) % 3] !== t2.colors[j2]) return null;
  }

  const V = mesh.vertices;
  const quad = [p, d, q, c];
  const pts = quad.map((v) => V[v]);
  const nrm = polygonNormal(pts);
  const nl = len(nrm);
  if (nl < 1e-12) return null;

  // Face angle: between the triangle normals.
  const n1 = cross(sub(V[q], V[p]), sub(V[c], V[p]));
  const n2 = cross(sub(V[p], V[q]), sub(V[d], V[q]));
  const l1 = len(n1);
  const l2 = len(n2);
  if (l1 < 1e-12 || l2 < 1e-12) return null;
  const faceAngle = (Math.acos(Math.max(-1, Math.min(1, dot(n1, n2) / (l1 * l2)))) * 180) / Math.PI;
  if (faceAngle > opts.faceAngle) return null;

  // Convex with corner angles near 90.
  let worstDev = 0;
  let devSq = 0;
  for (let k = 0; k < 4; k++) {
    const prev = pts[(k + 3) % 4];
    const cur = pts[k];
    const next = pts[(k + 1) % 4];
    const e0 = sub(prev, cur);
    const e1 = sub(next, cur);
    const lenProd = len(e0) * len(e1);
    if (lenProd < 1e-12) return null;
    // Convex: interior turn at `cur` must agree with the quad normal.
    if (dot(cross(sub(cur, prev), sub(next, cur)), nrm) <= 1e-6 * lenProd * nl) return null;
    const ang = (Math.acos(Math.max(-1, Math.min(1, dot(e0, e1) / lenProd))) * 180) / Math.PI;
    const dev = Math.abs(ang - 90);
    worstDev = Math.max(worstDev, dev);
    devSq += dev * dev;
  }
  if (worstDev > opts.shapeAngle) return null;

  return {
    a: t1,
    b: t2,
    corners: [
      [t1, i1],
      [t2, (j2 + 2) % 3],
      [t1, (i1 + 1) % 3],
      [t1, (i1 + 2) % 3],
    ],
    score: devSq + faceAngle * faceAngle * 0.5,
  };
}

/**
 * Blender-style Join Triangles: pairs adjacent triangles into quads. `faceIds` limits the
 * candidates (both triangles of a pair must be in it); null means the whole mesh. Pairs are
 * ranked by shape score (corner angles close to 90, near-coplanar) and taken greedily.
 */
export function trisToQuads(
  mesh: PolyMeshData,
  faceIds: ReadonlyArray<string> | null,
  options: Partial<TrisToQuadsOptions> = {}
): TrisToQuadsResult {
  const opts = { ...TRIS_TO_QUADS_DEFAULTS, ...options };
  const allowed = faceIds ? new Set(faceIds) : null;
  const tris = mesh.faces.filter((f) => f.verts.length === 3 && (!allowed || allowed.has(f.id)));
  const triIds = new Set(tris.map((f) => f.id));
  const edgeFaces = buildEdgeFaces(mesh);

  const candidates: QuadCandidate[] = [];
  const seenPair = new Set<string>();
  for (const t1 of tris) {
    for (let i = 0; i < 3; i++) {
      const p = t1.verts[i];
      const q = t1.verts[(i + 1) % 3];
      const sharing = edgeFaces.get(edgeKey(p, q)) ?? [];
      if (sharing.length !== 2) continue; // boundary or non-manifold edge
      const t2 = sharing.find((f) => f.id !== t1.id);
      if (!t2 || t2.verts.length !== 3 || !triIds.has(t2.id)) continue;
      const key = t1.id < t2.id ? `${t1.id}|${t2.id}` : `${t2.id}|${t1.id}`;
      if (seenPair.has(key)) continue;
      const cand = scorePair(mesh, t1, t2, i, opts);
      if (cand) {
        seenPair.add(key);
        candidates.push(cand);
      }
    }
  }
  candidates.sort((x, y) => x.score - y.score);

  const used = new Set<string>();
  const merged = new Map<string, PolyFace>(); // keyed by the first triangle id
  const removed = new Set<string>();
  for (const cand of candidates) {
    if (used.has(cand.a.id) || used.has(cand.b.id)) continue;
    used.add(cand.a.id);
    used.add(cand.b.id);
    const verts = cand.corners.map(([f, i]) => f.verts[i]);
    const uvs = cand.corners.map(([f, i]) => [f.uvs[i][0], f.uvs[i][1]] as Vec2);
    const quad: PolyFace = {
      id: cand.a.id,
      verts,
      uvs,
      triSplit: "02", // the old shared edge p-q stays the diagonal, so shading does not change
      flatShading: cand.a.flatShading ?? true,
      materialId: cand.a.materialId,
    };
    if (cand.a.colors && cand.b.colors) {
      quad.colors = cand.corners.map(([f, i]) => (f.colors as string[])[i]);
    }
    if (cand.a.tileSource) quad.tileSource = { ...cand.a.tileSource };
    merged.set(cand.a.id, quad);
    removed.add(cand.b.id);
  }

  if (merged.size === 0) return { mesh, quadFaceIds: [], mergedCount: 0 };
  const out = clonePolyMeshData(mesh);
  const faces: PolyFace[] = [];
  out.faces.forEach((f) => {
    if (removed.has(f.id)) return;
    faces.push(merged.get(f.id) ?? f);
  });
  out.faces = faces;
  return { mesh: out, quadFaceIds: [...merged.keys()], mergedCount: merged.size };
}

// ---------------------------------------------------------------------------
// Triangulate Faces
// ---------------------------------------------------------------------------

export interface TriangulateResult {
  mesh: PolyMeshData;
  /** Every triangle that came from a split quad (both halves). */
  newFaceIds: string[];
  splitCount: number;
}

function allocId(base: string, used: Set<string>): string {
  let seq = 1;
  let id = `${base}-t${seq}`;
  while (used.has(id)) id = `${base}-t${++seq}`;
  used.add(id);
  return id;
}

/** Quad diagonal in effect for rendering: the stored split, else the shorter diagonal. */
export function quadDiagonal(mesh: PolyMeshData, f: PolyFace): "02" | "13" {
  if (f.triSplit === "02" || f.triSplit === "13") return f.triSplit;
  const v = f.verts.map((i) => mesh.vertices[i]);
  const d02 = len(sub(v[0], v[2]));
  const d13 = len(sub(v[1], v[3]));
  return d02 <= d13 ? "02" : "13";
}

/**
 * Splits quads into two triangles along their current diagonal (triSplit), keeping per-corner
 * UVs and colors. `faceIds` null = every quad. The first triangle keeps the quad's id.
 */
export function triangulateFaces(
  mesh: PolyMeshData,
  faceIds: ReadonlyArray<string> | null
): TriangulateResult {
  const targets = faceIds ? new Set(faceIds) : null;
  const used = new Set(mesh.faces.map((f) => f.id));
  const out = clonePolyMeshData(mesh);
  const faces: PolyFace[] = [];
  const newFaceIds: string[] = [];
  let splitCount = 0;
  out.faces.forEach((f, idx) => {
    if (f.verts.length !== 4 || (targets && !targets.has(f.id))) {
      faces.push(f);
      return;
    }
    const split = quadDiagonal(mesh, mesh.faces[idx]);
    const tri = (ids: [number, number, number], id: string): PolyFace => {
      const t: PolyFace = {
        id,
        verts: ids.map((i) => f.verts[i]),
        uvs: ids.map((i) => [f.uvs[i][0], f.uvs[i][1]] as Vec2),
        flatShading: f.flatShading,
        materialId: f.materialId,
      };
      if (f.colors) t.colors = ids.map((i) => (f.colors as string[])[i]);
      if (f.tileSource) t.tileSource = { ...f.tileSource };
      return t;
    };
    const [a, b]: Array<[number, number, number]> =
      split === "02"
        ? [[0, 1, 2], [0, 2, 3]]
        : [[0, 1, 3], [1, 2, 3]];
    const second = allocId(f.id, used);
    faces.push(tri(a, f.id), tri(b, second));
    newFaceIds.push(f.id, second);
    splitCount++;
  });
  if (splitCount === 0) return { mesh, newFaceIds: [], splitCount: 0 };
  out.faces = faces;
  return { mesh: out, newFaceIds, splitCount };
}

// ---------------------------------------------------------------------------
// Select by sides
// ---------------------------------------------------------------------------

/** Face ids with exactly `sides` corners (3 = triangles, 4 = quads). */
export function selectFacesBySides(
  mesh: PolyMeshData,
  sides: 3 | 4,
  hidden?: ReadonlySet<string>
): string[] {
  return mesh.faces.filter((f) => f.verts.length === sides && !hidden?.has(f.id)).map((f) => f.id);
}

// ---------------------------------------------------------------------------
// Loops and rings
// ---------------------------------------------------------------------------

/**
 * Edge loop (Alt+click in Edge mode): continues straight through every vertex of valence 4 whose
 * edges are all quad edges, in both directions. Stops at boundaries, poles (valence != 4) and
 * triangles. The seed is always included.
 */
export function edgeLoop(mesh: PolyMeshData, seedEdge: readonly [number, number]): Edge[] {
  const edgeFaces = buildEdgeFaces(mesh);
  const vertEdges = new Map<number, Map<string, Edge>>();
  for (const f of mesh.faces) {
    for (const e of faceEdges(f)) {
      for (const v of e) {
        let m = vertEdges.get(v);
        if (!m) vertEdges.set(v, (m = new Map()));
        m.set(edgeKey(e[0], e[1]), e);
      }
    }
  }
  const seed = canon(seedEdge[0], seedEdge[1]);
  const result = new Map<string, Edge>([[edgeKey(seed[0], seed[1]), seed]]);

  /** The edge continuing `edge` through `v`: the one sharing no quad face with it. */
  const next = (edge: Edge, v: number): Edge | null => {
    const around = vertEdges.get(v);
    if (!around || around.size !== 4) return null;
    const faces = edgeFaces.get(edgeKey(edge[0], edge[1])) ?? [];
    for (const f of faces) if (f.verts.length !== 4) return null;
    const touching = new Set<string>();
    for (const f of faces) for (const e of faceEdges(f)) touching.add(edgeKey(e[0], e[1]));
    let found: Edge | null = null;
    for (const [k, e] of around) {
      if (touching.has(k)) continue;
      // every face on that edge must also be a quad
      if ((edgeFaces.get(k) ?? []).some((f) => f.verts.length !== 4)) return null;
      if (found) return null;
      found = e;
    }
    return found;
  };

  for (const startVert of seed) {
    let cur: Edge = seed;
    let v = startVert;
    for (let guard = mesh.faces.length * 4 + 4; guard > 0; guard--) {
      const nxt = next(cur, v);
      if (!nxt) break;
      const k = edgeKey(nxt[0], nxt[1]);
      if (result.has(k)) break;
      result.set(k, nxt);
      v = nxt[0] === v ? nxt[1] : nxt[0];
      cur = nxt;
    }
  }
  return [...result.values()];
}

/**
 * Face loop (Alt+click in Face mode): the strip of quads crossed by `crossEdge` of the seed face.
 * Starting at the seed face, it leaves through the edge opposite to the entry edge, in both
 * directions. Stops at boundaries and triangles. Returns face ids (seed first).
 */
export function faceLoop(
  mesh: PolyMeshData,
  seedFaceId: string,
  crossEdge: readonly [number, number]
): string[] {
  const edgeFaces = buildEdgeFaces(mesh);
  const seed = mesh.faces.find((f) => f.id === seedFaceId);
  if (!seed) return [];
  if (seed.verts.length !== 4) return [seed.id];
  const result: string[] = [seed.id];
  const seen = new Set(result);

  const oppositeOf = (f: PolyFace, key: string): Edge | null => {
    for (let i = 0; i < 4; i++) {
      const a = f.verts[i];
      const b = f.verts[(i + 1) % 4];
      if (edgeKey(a, b) === key) return canon(f.verts[(i + 2) % 4], f.verts[(i + 3) % 4]);
    }
    return null;
  };

  // The loop runs ACROSS crossEdge (the clicked edge) along its two neighbours: leave the seed
  // through the edge opposite to crossEdge, and also through crossEdge itself.
  const startKey = edgeKey(crossEdge[0], crossEdge[1]);
  const walk = (face: PolyFace, enterKey: string) => {
    let cur: PolyFace = face;
    let key = enterKey;
    for (let guard = mesh.faces.length + 2; guard > 0; guard--) {
      const out = oppositeOf(cur, key);
      if (!out) return;
      const outKey = edgeKey(out[0], out[1]);
      const neighbour = (edgeFaces.get(outKey) ?? []).find((f) => f.id !== cur.id);
      if (!neighbour || neighbour.verts.length !== 4 || seen.has(neighbour.id)) return;
      seen.add(neighbour.id);
      result.push(neighbour.id);
      cur = neighbour;
      key = outKey;
    }
  };
  // Through the opposite edge...
  const opp = oppositeOf(seed, startKey);
  if (!opp) return result;
  walk(seed, startKey);
  // ...and through the clicked edge: entering from the opposite edge makes `startKey` the exit.
  walk(seed, edgeKey(opp[0], opp[1]));
  return result;
}

/** Edge ring (Ctrl+Alt+click in Edge mode): the parallel edges across a quad strip. */
export { selectEdgeLoop as edgeRing } from "./meshOps.ts";
