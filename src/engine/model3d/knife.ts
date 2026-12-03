import { clonePolyMeshData } from "./Model3DEngine.ts";
import { edgeKey } from "./boxSelect.ts";
import { lerpColor } from "./meshOps.ts";
import {
  faceStyleOf,
  makeIdAllocator,
  polygonToFaces,
  type PolyCorner,
} from "./polyFaces.ts";
import type { PolyFace, PolyMeshData, Vec2, Vec3 } from "./types.ts";

/**
 * Knife (Blender K): cuts faces along a path drawn on the mesh surface.
 *
 * Every path segment is a straight line on screen. In 3D it is a cutting plane through the camera
 * eye (for an orthographic camera: a plane containing the view direction) bounded by the segment's
 * screen extent. A face is split where that plane crosses it; the new vertices land on the crossed
 * edges and are shared by every face using the edge, so the mesh stays watertight. Path points that
 * fall inside a face become vertices of the cut (bends), a path that stops inside a face is extended
 * straight on to the face boundary (like Blender), so the face is still split; the end point stays a vertex.
 *
 * Pure geometry: the caller (modal controller) supplies the cut planes and the segment parametrisation.
 */

export interface KnifeSegment {
  /** Path point at the start / end (mesh-local, on the surface). Consecutive segments share points. */
  a: Vec3;
  b: Vec3;
  /** Cut plane (mesh-local): contains the camera eye (or the view direction) and the screen segment. */
  origin: Vec3;
  normal: Vec3;
  /** Position of a point on the plane along the screen segment: 0 at `a`, 1 at `b`. */
  param: (p: Vec3) => number;
}

export interface KnifeResult {
  mesh: PolyMeshData;
  /** Edges created by the cut, as vertex index pairs. */
  newEdges: Array<[number, number]>;
  /** Number of faces that were split along the path. */
  cutFaceCount: number;
  /** Vertices added on crossed edges (and at bends inside faces). */
  newVertexCount: number;
}

type Node =
  | { kind: "vert"; v: number }
  | { kind: "edge"; a: number; b: number; t: number }; // t measured from min(a,b) to max(a,b)

type ChordEnd = { type: "node"; node: Node } | { type: "pt"; id: number; pos: Vec3 };

interface Chord {
  face: number;
  ends: [ChordEnd, ChordEnd];
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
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
function cleanV(v: Vec3): Vec3 {
  return [clean(v[0]), clean(v[1]), clean(v[2])];
}

const PARAM_EPS = 1e-4;

function meshScale(mesh: PolyMeshData): number {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const v of mesh.vertices) {
    for (let i = 0; i < 3; i++) {
      if (v[i] < min[i]) min[i] = v[i];
      if (v[i] > max[i]) max[i] = v[i];
    }
  }
  if (!Number.isFinite(min[0])) return 1;
  return Math.max(1e-6, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]));
}

/** Corner attributes of an interior point of `face` (planar barycentric mapping from corner 0). */
function interiorCorner(mesh: PolyMeshData, face: PolyFace, p: Vec3, v: number): PolyCorner {
  const n = face.verts.length;
  const p0 = mesh.vertices[face.verts[0]];
  const p1 = mesh.vertices[face.verts[1]];
  const pl = mesh.vertices[face.verts[n - 1]];
  const e1 = sub(p1, p0);
  const e2 = sub(pl, p0);
  const d = sub(p, p0);
  const g11 = dot(e1, e1);
  const g12 = dot(e1, e2);
  const g22 = dot(e2, e2);
  const det = g11 * g22 - g12 * g12;
  let al = 0;
  let be = 0;
  if (Math.abs(det) > 1e-12) {
    al = (dot(d, e1) * g22 - dot(d, e2) * g12) / det;
    be = (dot(d, e2) * g11 - dot(d, e1) * g12) / det;
  }
  const uv0 = face.uvs[0] ?? [0, 0];
  const uv1 = face.uvs[1] ?? uv0;
  const uvl = face.uvs[n - 1] ?? uv0;
  const uv: Vec2 = [
    clean(uv0[0] + al * (uv1[0] - uv0[0]) + be * (uvl[0] - uv0[0])),
    clean(uv0[1] + al * (uv1[1] - uv0[1]) + be * (uvl[1] - uv0[1])),
  ];
  const cols = face.colors && face.colors.length === n ? face.colors : undefined;
  let color: string | undefined;
  if (cols) {
    const a = Math.max(0, Math.min(1, al));
    const b = Math.max(0, Math.min(1, be));
    color = lerpColor(lerpColor(cols[0], cols[1], a), lerpColor(cols[0], cols[n - 1], b), 0.5);
  }
  return { v, uv, color };
}

export function knifeCut(
  input: PolyMeshData,
  segments: ReadonlyArray<KnifeSegment>,
  opts: { allowedFaces?: ReadonlySet<string> | null } = {}
): KnifeResult {
  const mesh = clonePolyMeshData(input);
  const allowed = opts.allowedFaces ?? null;
  const tol = 1e-5 * meshScale(mesh);
  const base = input.vertices.length;

  // --- 1. Chords: where each segment's cut plane crosses each allowed face. ----------------------
  const chords: Chord[] = [];
  mesh.faces.forEach((face, fi) => {
    const n = face.verts.length;
    if (n < 3 || n > 4) return;
    if (allowed && !allowed.has(face.id)) return;
    segments.forEach((seg, si) => {
      const nl = Math.hypot(seg.normal[0], seg.normal[1], seg.normal[2]);
      if (nl < 1e-12) return;
      const nrm: Vec3 = [seg.normal[0] / nl, seg.normal[1] / nl, seg.normal[2] / nl];
      const d = face.verts.map((vi) => dot(nrm, sub(mesh.vertices[vi], seg.origin)));
      const s = d.map((x) => (Math.abs(x) <= tol ? 0 : x > 0 ? 1 : -1));
      const nodes: Node[] = [];
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        if (s[i] === 0) nodes.push({ kind: "vert", v: face.verts[i] });
        if (s[i] * s[j] < 0) {
          const a = face.verts[i];
          const b = face.verts[j];
          const lowFirst = a < b;
          const dl = lowFirst ? d[i] : d[j];
          const dh = lowFirst ? d[j] : d[i];
          nodes.push({ kind: "edge", a: Math.min(a, b), b: Math.max(a, b), t: dl / (dl - dh) });
        }
      }
      if (nodes.length !== 2) return; // misses the face, only touches it, or lies in its plane
      const pos = (nd: Node): Vec3 =>
        nd.kind === "vert" ? mesh.vertices[nd.v] : lerp3(mesh.vertices[nd.a], mesh.vertices[nd.b], nd.t);
      const pr = nodes.map((nd) => seg.param(pos(nd)));
      const order = pr[0] <= pr[1] ? [0, 1] : [1, 0];
      const lo = order[0];
      const hi = order[1];
      if (pr[hi] < -PARAM_EPS || pr[lo] > 1 + PARAM_EPS) return;
      if (
        nodes[0].kind === "vert" &&
        nodes[1].kind === "vert" &&
        face.verts.some((vi, i) => {
          const vj = face.verts[(i + 1) % n];
          return (
            (vi === (nodes[0] as { v: number }).v && vj === (nodes[1] as { v: number }).v) ||
            (vj === (nodes[0] as { v: number }).v && vi === (nodes[1] as { v: number }).v)
          );
        })
      ) {
        return; // the cut runs along an existing edge
      }
      const endFor = (k: number): ChordEnd => {
        if (pr[k] < -PARAM_EPS) return { type: "pt", id: si, pos: seg.a };
        if (pr[k] > 1 + PARAM_EPS) return { type: "pt", id: si + 1, pos: seg.b };
        return { type: "node", node: nodes[k] };
      };
      chords.push({ face: fi, ends: [endFor(lo), endFor(hi)] });
    });
  });

  // --- 2. Vertices on crossed edges (shared by every face that uses the edge). ------------------
  const edgeVerts = new Map<string, Array<{ idx: number; t: number }>>();
  const addedPositions: Vec3[] = [];
  const resolveNode = (nd: Node): number => {
    if (nd.kind === "vert") return nd.v;
    const key = edgeKey(nd.a, nd.b);
    const list = edgeVerts.get(key) ?? [];
    const pa = mesh.vertices[nd.a];
    const pb = mesh.vertices[nd.b];
    const edgeLen = Math.hypot(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]);
    for (const e of list) if (Math.abs(e.t - nd.t) * edgeLen <= tol * 4) return e.idx;
    const idx = mesh.vertices.length;
    mesh.vertices.push(cleanV(lerp3(pa, pb, nd.t)));
    addedPositions.push(mesh.vertices[idx]);
    list.push({ idx, t: nd.t });
    edgeVerts.set(key, list);
    return idx;
  };

  // --- 3. Polylines per face: chain chords through shared path points. --------------------------
  interface Polyline {
    face: number;
    ends: [number, number]; // vertex indices (after resolving nodes)
    interior: Array<{ id: number; pos: Vec3 }>;
  }
  const polylines: Polyline[] = [];
  const byFace = new Map<number, Chord[]>();
  for (const c of chords) {
    const l = byFace.get(c.face) ?? [];
    l.push(c);
    byFace.set(c.face, l);
  }
  const nodePos = (nd: Node): Vec3 =>
    nd.kind === "vert" ? mesh.vertices[nd.v] : lerp3(mesh.vertices[nd.a], mesh.vertices[nd.b], nd.t);
  const lastPathPoint = segments.length;
  /**
   * Extends a path that stops inside `face` straight on (from `from` along `from - prev`) until it
   * meets the face boundary. Returns the boundary node, or null when the ray never leaves the face.
   */
  const extendToBoundary = (face: PolyFace, prev: Vec3, from: Vec3): Node | null => {
    const d = sub(from, prev);
    const dl = Math.hypot(d[0], d[1], d[2]);
    if (dl < 1e-12) return null;
    const n = face.verts.length;
    const pts = face.verts.map((vi) => mesh.vertices[vi]);
    // Newell normal (only its direction matters).
    const N: Vec3 = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      const c = pts[i];
      const nx = pts[(i + 1) % n];
      N[0] += (c[1] - nx[1]) * (c[2] + nx[2]);
      N[1] += (c[2] - nx[2]) * (c[0] + nx[0]);
      N[2] += (c[0] - nx[0]) * (c[1] + nx[1]);
    }
    const cross = (u: Vec3, w: Vec3): Vec3 => [
      u[1] * w[2] - u[2] * w[1],
      u[2] * w[0] - u[0] * w[2],
      u[0] * w[1] - u[1] * w[0],
    ];
    // The path point must lie on this face (on its plane and inside its outline).
    const nl = Math.hypot(N[0], N[1], N[2]);
    if (nl < 1e-12) return null;
    if (Math.abs(dot(sub(from, pts[0]), N)) / nl > tol * 100) return null;
    for (let i = 0; i < n; i++) {
      const e = sub(pts[(i + 1) % n], pts[i]);
      if (dot(cross(e, sub(from, pts[i])), N) < -1e-9 * nl) {
        return null;
      }
    }
    let best: { t: number; i: number; s: number } | null = null;
    for (let i = 0; i < n; i++) {
      const A = pts[i];
      const e = sub(pts[(i + 1) % n], A);
      const den = dot(cross(d, e), N);
      if (Math.abs(den) < 1e-12 * dl * Math.hypot(e[0], e[1], e[2]) * Math.hypot(N[0], N[1], N[2])) continue;
      const ap = sub(A, from);
      const t = dot(cross(ap, e), N) / den;
      const sp = dot(cross(ap, d), N) / den;
      if (t * dl <= tol * 4 || sp < -1e-6 || sp > 1 + 1e-6) continue;
      if (!best || t < best.t) best = { t, i, s: Math.max(0, Math.min(1, sp)) };
    }
    if (!best) return null;
    const a = face.verts[best.i];
    const b = face.verts[(best.i + 1) % n];
    const e = sub(pts[(best.i + 1) % n], pts[best.i]);
    const edgeLen = Math.hypot(e[0], e[1], e[2]);
    if (best.s * edgeLen <= tol * 4) return { kind: "vert", v: a };
    if ((1 - best.s) * edgeLen <= tol * 4) return { kind: "vert", v: b };
    return { kind: "edge", a: Math.min(a, b), b: Math.max(a, b), t: a < b ? best.s : 1 - best.s };
  };

  for (const [fi, list] of byFace) {
    const face = mesh.faces[fi];
    const used = new Set<Chord>();
    const orient = (c: Chord, startAtPt?: number): ChordEnd[] => {
      // Returns [startEnd, endEnd] with the start at path point `startAtPt` when given.
      if (startAtPt !== undefined && c.ends[1].type === "pt" && c.ends[1].id === startAtPt) {
        return [c.ends[1], c.ends[0]];
      }
      return [c.ends[0], c.ends[1]];
    };
    const findNext = (ptId: number): Chord | undefined =>
      list.find(
        (c) =>
          !used.has(c) &&
          ((c.ends[0].type === "pt" && c.ends[0].id === ptId) ||
            (c.ends[1].type === "pt" && c.ends[1].id === ptId))
      );
    for (const first of list) {
      if (used.has(first)) continue;
      // A polyline begins at a chord end on the boundary.
      let startEnd: ChordEnd | null = null;
      let chord: Chord = first;
      let flip = false;
      if (first.ends[0].type === "node") startEnd = first.ends[0];
      else if (first.ends[1].type === "node") {
        startEnd = first.ends[1];
        flip = true;
      }
      if (!startEnd || startEnd.type !== "node") continue;
      const interior: Array<{ id: number; pos: Vec3 }> = [];
      let end: ChordEnd = flip ? first.ends[0] : first.ends[1];
      used.add(first);
      let ok = true;
      let prevPos: Vec3 = nodePos(startEnd.node);
      while (end.type === "pt") {
        interior.push({ id: end.id, pos: end.pos });
        const ptId = end.id;
        const next = findNext(ptId);
        if (!next) {
          // The path stops inside the face: continue it straight to the boundary (path ends only).
          const ext =
            ptId === 0 || ptId === lastPathPoint ? extendToBoundary(face, prevPos, end.pos) : null;
          if (!ext) {
            ok = false;
            break;
          }
          end = { type: "node", node: ext };
          break;
        }
        used.add(next);
        chord = next;
        prevPos = end.pos;
        end = orient(chord, ptId)[1];
      }
      if (!ok || end.type !== "node") continue;
      polylines.push({
        face: fi,
        ends: [resolveNode(startEnd.node), resolveNode(end.node)],
        interior,
      });
    }
    // Paths lying entirely inside the face: extend both ends to the boundary.
    for (const first of list) {
      if (used.has(first) || first.ends[0].type !== "pt" || first.ends[1].type !== "pt") continue;
      if (first.ends[0].id !== 0) continue; // chains start at the path's first point
      const interior: Array<{ id: number; pos: Vec3 }> = [];
      let cur: Chord = first;
      used.add(cur);
      interior.push({ id: first.ends[0].id, pos: first.ends[0].pos });
      let tail: ChordEnd = first.ends[1];
      let complete = true;
      for (;;) {
        if (tail.type !== "pt") {
          complete = false;
          break;
        }
        interior.push({ id: tail.id, pos: tail.pos });
        const next = findNext(tail.id);
        if (!next) break;
        used.add(next);
        cur = next;
        tail = orient(cur, tail.id)[1];
      }
      if (!complete || interior.length < 2) continue;
      const lastPt = interior[interior.length - 1];
      if (lastPt.id !== lastPathPoint) continue;
      const nA = extendToBoundary(face, interior[1].pos, interior[0].pos);
      const nB = extendToBoundary(face, interior[interior.length - 2].pos, lastPt.pos);
      if (!nA || !nB) continue;
      polylines.push({
        face: fi,
        ends: [resolveNode(nA), resolveNode(nB)],
        interior,
      });
    }
  }

  // --- 4. Rebuild faces: insert edge vertices everywhere, split the cut faces. ------------------
  const usedIds = new Set(mesh.faces.map((f) => f.id));
  const ptVertex = new Map<number, number>();
  const newEdges = new Map<string, [number, number]>();
  let cutFaceCount = 0;
  const polyByFace = new Map<number, Polyline[]>();
  for (const pl of polylines) {
    const l = polyByFace.get(pl.face) ?? [];
    l.push(pl);
    polyByFace.set(pl.face, l);
  }

  const outFaces: PolyFace[] = [];
  mesh.faces.forEach((face, fi) => {
    const n = face.verts.length;
    const cols = face.colors && face.colors.length === n ? face.colors : undefined;
    const ring: PolyCorner[] = [];
    let inserted = false;
    for (let i = 0; i < n; i++) {
      const a = face.verts[i];
      const b = face.verts[(i + 1) % n];
      ring.push({ v: a, uv: face.uvs[i] ?? [0, 0], color: cols?.[i] });
      const list = edgeVerts.get(edgeKey(a, b));
      if (!list || list.length === 0) continue;
      inserted = true;
      // Fractions along a -> b, ascending.
      const fr = list.map((e) => ({ idx: e.idx, f: a < b ? e.t : 1 - e.t })).sort((x, y) => x.f - y.f);
      for (const e of fr) {
        const uv = lerp2(face.uvs[i] ?? [0, 0], face.uvs[(i + 1) % n] ?? [0, 0], e.f);
        ring.push({
          v: e.idx,
          uv: [clean(uv[0]), clean(uv[1])],
          color: cols ? lerpColor(cols[i], cols[(i + 1) % n], e.f) : undefined,
        });
      }
    }
    const lines = polyByFace.get(fi);
    if (!lines && !inserted) {
      outFaces.push(face);
      return;
    }
    let pieces: PolyCorner[][] = [ring];
    let split = false;
    for (const pl of lines ?? []) {
      const [va, vb] = pl.ends;
      if (va === vb) continue;
      const pi = pieces.findIndex(
        (p) => p.some((c) => c.v === va) && p.some((c) => c.v === vb)
      );
      if (pi < 0) continue;
      const piece = pieces[pi];
      const i = piece.findIndex((c) => c.v === va);
      const j = piece.findIndex((c) => c.v === vb);
      // Interior path points that sit on a straight run of the cut add no shape, only a collinear
      // corner that would force a triangle; drop them so a straight cut keeps clean quads.
      const chainPos: Vec3[] = [mesh.vertices[va], ...pl.interior.map((pt) => pt.pos), mesh.vertices[vb]];
      const keep = pl.interior.filter((_, k) => {
        const a = chainPos[k];
        const b = chainPos[k + 1];
        const c = chainPos[k + 2];
        const ab = sub(b, a);
        const bc = sub(c, b);
        const cr: Vec3 = [
          ab[1] * bc[2] - ab[2] * bc[1],
          ab[2] * bc[0] - ab[0] * bc[2],
          ab[0] * bc[1] - ab[1] * bc[0],
        ];
        const lab = Math.hypot(ab[0], ab[1], ab[2]);
        const lbc = Math.hypot(bc[0], bc[1], bc[2]);
        if (lab <= tol || lbc <= tol) return false;
        return Math.hypot(cr[0], cr[1], cr[2]) > 1e-3 * lab * lbc || dot(ab, bc) < 0;
      });
      const mids: PolyCorner[] = keep.map((pt) => {
        let idx = ptVertex.get(pt.id);
        if (idx === undefined) {
          idx = mesh.vertices.length;
          mesh.vertices.push(cleanV(pt.pos));
          ptVertex.set(pt.id, idx);
        }
        return interiorCorner(mesh, face, mesh.vertices[idx], idx);
      });
      const m = piece.length;
      const arc1: PolyCorner[] = [];
      for (let k = i; ; k = (k + 1) % m) {
        arc1.push(piece[k]);
        if (k === j) break;
      }
      const arc2: PolyCorner[] = [];
      for (let k = j; ; k = (k + 1) % m) {
        arc2.push(piece[k]);
        if (k === i) break;
      }
      if (mids.length === 0 && (arc1.length === 2 || arc2.length === 2)) continue; // along an edge
      const p1 = [...arc1, ...[...mids].reverse()];
      const p2 = [...arc2, ...mids];
      pieces = [...pieces.slice(0, pi), p1, p2, ...pieces.slice(pi + 1)];
      split = true;
      const chain = [va, ...mids.map((c) => c.v), vb];
      for (let k = 0; k + 1 < chain.length; k++) {
        const lo = Math.min(chain[k], chain[k + 1]);
        const hi = Math.max(chain[k], chain[k + 1]);
        newEdges.set(`${lo}:${hi}`, [lo, hi]);
      }
    }
    if (split) cutFaceCount++;
    const style = faceStyleOf(face);
    const alloc = makeIdAllocator(usedIds, `${face.id}-k`);
    pieces.forEach((p, k) => {
      outFaces.push(
        ...polygonToFaces(p, mesh.vertices, style, k === 0 ? face.id : alloc(), alloc)
      );
    });
  });
  mesh.faces = outFaces;
  return {
    mesh,
    newEdges: [...newEdges.values()],
    cutFaceCount,
    newVertexCount: mesh.vertices.length - base,
  };
}
