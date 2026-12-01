import { clonePolyMeshData } from "./Model3DEngine.ts";
import { edgeKey } from "./boxSelect.ts";
import { lerpColor } from "./meshOps.ts";
import type { PolyFace, PolyMeshData, Vec2, Vec3 } from "./types.ts";

/**
 * Loop cut (Blender Ctrl+R): an edge ring is the chain of quads crossed by an
 * edge; the cut adds N new loops across it.
 *
 * - `findEdgeRing` walks the quads on both sides of the seed edge. The walk
 *   stops cleanly at boundaries, triangles and n-gons and at already visited
 *   quads (closed rings). It also orients every crossed edge A -> B
 *   consistently along the ring, so a slide factor moves the whole loop in one
 *   direction.
 * - `applyEdgeRingCut` inserts the new vertices (optionally slid by `factor`)
 *   and splits every ring quad into N+1 strips. Triangles at the ring ends are
 *   split too, so no T-junctions are left behind.
 */

export const MAX_LOOP_CUTS = 32;

export interface RingQuad {
  faceId: string;
  /** Index of the entry edge (verts[i] -> verts[i+1]) within the quad. */
  entryIndex: number;
}

export interface EdgeRing {
  quads: RingQuad[];
  /** Every edge the loop crosses, keyed by `edgeKey`, oriented A -> B consistently along the ring. */
  orient: Map<string, [number, number]>;
  /** Triangles that touch a crossed edge (ring ends); they are split by the cut. */
  triangles: string[];
}

export interface RingCutResult {
  mesh: PolyMeshData;
  newEdges: Array<[number, number]>;
  cutFaceCount: number;
  /** Ring-end triangles that were split to avoid T-junctions. */
  splitTriangles: number;
}

function rotateArray<T>(arr: ReadonlyArray<T>, k: number): T[] {
  const n = arr.length;
  return arr.map((_, i) => arr[(i + k) % n]);
}

function buildEdgeFaces(mesh: PolyMeshData): Map<string, PolyFace[]> {
  const edgeFaces = new Map<string, PolyFace[]>();
  for (const face of mesh.faces) {
    const n = face.verts.length;
    for (let i = 0; i < n; i++) {
      const k = edgeKey(face.verts[i], face.verts[(i + 1) % n]);
      const list = edgeFaces.get(k);
      if (list) list.push(face);
      else edgeFaces.set(k, [face]);
    }
  }
  return edgeFaces;
}

/** The ring crossed by the given seed edges (their rings are merged). */
export function findEdgeRing(
  mesh: PolyMeshData,
  seeds: ReadonlyArray<readonly [number, number]>
): EdgeRing {
  const edgeFaces = buildEdgeFaces(mesh);
  const orient = new Map<string, [number, number]>();
  const visited = new Set<string>();
  const quads: RingQuad[] = [];

  const entryIndexOf = (face: PolyFace, key: string): number => {
    for (let i = 0; i < 4; i++) {
      if (edgeKey(face.verts[i], face.verts[(i + 1) % 4]) === key) return i;
    }
    return -1;
  };

  for (const seed of seeds) {
    const startKey = edgeKey(seed[0], seed[1]);
    const startFaces = (edgeFaces.get(startKey) ?? []).filter((f) => f.verts.length === 4);
    if (startFaces.length === 0) continue;
    if (!orient.has(startKey)) orient.set(startKey, [seed[0], seed[1]]);
    for (const first of startFaces) {
      let current: PolyFace | undefined = first;
      let entryKey = startKey;
      while (current && !visited.has(current.id)) {
        const i = entryIndexOf(current, entryKey);
        if (i < 0) break;
        visited.add(current.id);
        quads.push({ faceId: current.id, entryIndex: i });
        const q = current.verts;
        const [ea] = orient.get(entryKey) as [number, number];
        const exitFirst = q[(i + 2) % 4];
        const exitSecond = q[(i + 3) % 4];
        const oppKey = edgeKey(exitFirst, exitSecond);
        // The exit vertex adjacent to the entry's A vertex is the exit's A vertex.
        if (!orient.has(oppKey)) {
          orient.set(oppKey, ea === q[i] ? [exitSecond, exitFirst] : [exitFirst, exitSecond]);
        }
        const cur: PolyFace = current;
        current = (edgeFaces.get(oppKey) ?? []).find(
          (f) => f.id !== cur.id && f.verts.length === 4
        );
        entryKey = oppKey;
      }
    }
  }

  const triangles = new Set<string>();
  for (const key of orient.keys()) {
    for (const f of edgeFaces.get(key) ?? []) {
      if (f.verts.length === 3) triangles.add(f.id);
    }
  }
  return { quads, orient, triangles: [...triangles] };
}

/** Quads of the ring crossed by `edge` (kept for callers that only need the walk). */
export function collectEdgeRing(mesh: PolyMeshData, edge: readonly [number, number]): RingQuad[] {
  return findEdgeRing(mesh, [edge]).quads;
}

/**
 * Positions (0..1 from A to B) of the `cuts` new loops on every crossed edge.
 * `factor` in [-1, 1] slides the loops toward B (positive) or A (negative);
 * 0 keeps them evenly spaced. The result is kept off the neighbouring loops.
 */
export function ringCutParams(cuts: number, factor: number): number[] {
  const n = Math.max(1, Math.min(MAX_LOOP_CUTS, Math.round(cuts)));
  const f = Math.max(-1, Math.min(1, factor));
  const out: number[] = [];
  for (let j = 1; j <= n; j++) {
    const base = j / (n + 1);
    const t = f >= 0 ? base + f * (1 - base) : base + f * base;
    out.push(Math.max(0.01, Math.min(0.99, t)));
  }
  return out;
}

function lerp3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function lerp2(a: Vec2, b: Vec2, t: number): Vec2 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function clean(n: number): number {
  const c = Math.round(n * 1e6) / 1e6;
  return Object.is(c, -0) ? 0 : c;
}

/** Preview geometry (mesh-local): one segment per ring quad and new loop. */
export function ringCutSegments(
  mesh: PolyMeshData,
  ring: EdgeRing,
  cuts: number,
  factor: number
): Array<[Vec3, Vec3]> {
  const ts = ringCutParams(cuts, factor);
  const faceById = new Map(mesh.faces.map((f) => [f.id, f]));
  const pointOn = (key: string, t: number): Vec3 | null => {
    const o = ring.orient.get(key);
    if (!o) return null;
    const a = mesh.vertices[o[0]];
    const b = mesh.vertices[o[1]];
    return a && b ? lerp3(a, b, t) : null;
  };
  const out: Array<[Vec3, Vec3]> = [];
  for (const q of ring.quads) {
    const f = faceById.get(q.faceId);
    if (!f) continue;
    const i = q.entryIndex;
    const entry = edgeKey(f.verts[i], f.verts[(i + 1) % 4]);
    const exit = edgeKey(f.verts[(i + 2) % 4], f.verts[(i + 3) % 4]);
    for (const t of ts) {
      const p = pointOn(entry, t);
      const r = pointOn(exit, t);
      if (p && r) out.push([p, r]);
    }
  }
  return out;
}

/** Cuts `cuts` loops (slid by `factor`) through `ring`. The input mesh is not mutated. */
export function applyEdgeRingCut(
  mesh: PolyMeshData,
  ring: EdgeRing,
  cuts: number,
  factor: number
): RingCutResult {
  const out = clonePolyMeshData(mesh);
  if (ring.quads.length === 0) {
    return { mesh: out, newEdges: [], cutFaceCount: 0, splitTriangles: 0 };
  }
  const ts = ringCutParams(cuts, factor);
  const n = ts.length;

  // New vertices on every crossed edge, indexed A -> B.
  const pointIds = new Map<string, number[]>();
  for (const [key, [a, b]] of ring.orient) {
    const ids: number[] = [];
    for (const t of ts) {
      ids.push(out.vertices.length);
      const p = lerp3(out.vertices[a], out.vertices[b], t);
      out.vertices.push([clean(p[0]), clean(p[1]), clean(p[2])]);
    }
    pointIds.set(key, ids);
  }

  /** Point ids and edge fractions along a -> b (inclusive of both ends). */
  const along = (a: number, b: number): { ids: number[]; fr: number[] } => {
    const key = edgeKey(a, b);
    const ids = pointIds.get(key) as number[];
    const forward = (ring.orient.get(key) as [number, number])[0] === a;
    return forward
      ? { ids: [a, ...ids, b], fr: [0, ...ts, 1] }
      : { ids: [a, ...[...ids].reverse(), b], fr: [0, ...[...ts].reverse().map((t) => 1 - t), 1] };
  };

  const used = new Set(out.faces.map((f) => f.id));
  const allocate = (base: string): string => {
    let seq = 1;
    let id = `${base}-sub-${seq}`;
    while (used.has(id)) id = `${base}-sub-${++seq}`;
    used.add(id);
    return id;
  };

  const entryOf = new Map(ring.quads.map((q) => [q.faceId, q.entryIndex]));
  const triSet = new Set(ring.triangles);
  const newEdgeKeys = new Map<string, [number, number]>();
  let splitTriangles = 0;

  const colorLerp = (cols: string[] | undefined, i: number, j: number, t: number) =>
    cols && cols[i] && cols[j] ? lerpColor(cols[i], cols[j], t) : undefined;

  const splitQuad = (face: PolyFace, k: number): PolyFace[] => {
    const verts = rotateArray(face.verts, k);
    const uvs = rotateArray(face.uvs, k);
    const cols = face.colors && face.colors.length === 4 ? rotateArray(face.colors, k) : undefined;
    // Rotating by an odd amount swaps which diagonal "02" refers to.
    const base = face.triSplit ?? "02";
    const triSplit = k % 2 === 1 ? (base === "02" ? "13" : "02") : base;
    const P = along(verts[0], verts[1]);
    const R = along(verts[3], verts[2]);
    const uv = (a: Vec2, b: Vec2, fr: number[], i: number): Vec2 => {
      const p = lerp2(a, b, fr[i]);
      return [clean(p[0]), clean(p[1])];
    };
    const pieces: PolyFace[] = [];
    for (let s = 0; s <= n; s++) {
      const corner = cols
        ? [
            colorLerp(cols, 0, 1, P.fr[s]),
            colorLerp(cols, 0, 1, P.fr[s + 1]),
            colorLerp(cols, 3, 2, R.fr[s + 1]),
            colorLerp(cols, 3, 2, R.fr[s]),
          ]
        : undefined;
      const colors = corner && corner.every((c) => c !== undefined) ? (corner as string[]) : undefined;
      pieces.push({
        id: s === 0 ? face.id : allocate(face.id),
        verts: [P.ids[s], P.ids[s + 1], R.ids[s + 1], R.ids[s]],
        uvs: [
          uv(uvs[0], uvs[1], P.fr, s),
          uv(uvs[0], uvs[1], P.fr, s + 1),
          uv(uvs[3], uvs[2], R.fr, s + 1),
          uv(uvs[3], uvs[2], R.fr, s),
        ],
        colors,
        triSplit,
        flatShading: face.flatShading ?? true,
        materialId: face.materialId,
        tileSource: face.tileSource ? { ...face.tileSource } : undefined,
      });
      if (s >= 1) {
        const a = P.ids[s];
        const b = R.ids[s];
        newEdgeKeys.set(edgeKey(a, b), a < b ? [a, b] : [b, a]);
      }
    }
    return pieces;
  };

  /** Splits a triangle along its first crossed edge (fan from the opposite vertex); recurses on the pieces. */
  const splitTriangle = (face: PolyFace): PolyFace[] => {
    const v = face.verts;
    let k = -1;
    for (let i = 0; i < 3; i++) {
      if (pointIds.has(edgeKey(v[i], v[(i + 1) % 3]))) {
        k = i;
        break;
      }
    }
    if (k < 0) return [face];
    const verts = rotateArray(v, k);
    const uvs = rotateArray(face.uvs, k);
    const cols = face.colors && face.colors.length === 3 ? rotateArray(face.colors, k) : undefined;
    const P = along(verts[0], verts[1]);
    const pieces: PolyFace[] = [];
    for (let s = 0; s <= n; s++) {
      const c0 = colorLerp(cols, 0, 1, P.fr[s]);
      const c1 = colorLerp(cols, 0, 1, P.fr[s + 1]);
      const p0 = lerp2(uvs[0], uvs[1], P.fr[s]);
      const p1 = lerp2(uvs[0], uvs[1], P.fr[s + 1]);
      pieces.push({
        id: s === 0 ? face.id : allocate(face.id),
        verts: [P.ids[s], P.ids[s + 1], verts[2]],
        uvs: [[clean(p0[0]), clean(p0[1])], [clean(p1[0]), clean(p1[1])], uvs[2]],
        colors: cols && c0 && c1 ? [c0, c1, cols[2]] : undefined,
        triSplit: face.triSplit,
        flatShading: face.flatShading ?? true,
        materialId: face.materialId,
        tileSource: face.tileSource ? { ...face.tileSource } : undefined,
      });
    }
    return pieces.flatMap((p) => splitTriangle(p));
  };

  const nextFaces: PolyFace[] = [];
  for (const face of out.faces) {
    const k = entryOf.get(face.id);
    if (k !== undefined && face.verts.length === 4) {
      nextFaces.push(...splitQuad(face, k));
    } else if (triSet.has(face.id) && face.verts.length === 3) {
      const pieces = splitTriangle(face);
      if (pieces.length > 1) splitTriangles++;
      nextFaces.push(...pieces);
    } else {
      nextFaces.push(face);
    }
  }
  out.faces = nextFaces;
  return {
    mesh: out,
    newEdges: [...newEdgeKeys.values()],
    cutFaceCount: ring.quads.length,
    splitTriangles,
  };
}

/** One centered loop through the ring of each given edge (non-modal Ctrl+R on selected edges). */
export function loopCutEdges(
  mesh: PolyMeshData,
  edges: ReadonlyArray<readonly [number, number]>
): { mesh: PolyMeshData; newEdges: Array<[number, number]>; cutFaceCount: number; splitTriangles: number } {
  const ring = findEdgeRing(mesh, edges);
  const res = applyEdgeRingCut(mesh, ring, 1, 0);
  return { mesh: res.mesh, newEdges: res.newEdges, cutFaceCount: res.cutFaceCount, splitTriangles: res.splitTriangles };
}
