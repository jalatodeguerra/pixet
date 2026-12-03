// Pure UV unwrapping for freeform PolyMeshData: seams, projections, Smart UV Project, Follow
// Active Quads, seam-based LSCM unwrap, island packing, texel density, pixel snapping and UV
// weld. React / three free. All UVs are per-corner PIXEL coordinates (top-left origin, y down),
// matching PolyFace.uvs. Vertex positions are in scene pixel units, so with the default density
// one vertex-unit maps to one texel.
import type { ElementSelection } from "./meshSelect.ts";
import type { PolyFace, PolyMeshData, SelectionGranularity, Vec2, Vec3 } from "./types.ts";

// ---------------------------------------------------------------------------
// small vector helpers
// ---------------------------------------------------------------------------

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
function norm(a: Vec3): Vec3 {
  const l = len(a);
  return l < 1e-12 ? [0, 0, 0] : [a[0] / l, a[1] / l, a[2] / l];
}

export function seamKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

function scaled(p: Vec3, s: Vec3): Vec3 {
  return [p[0] * s[0], p[1] * s[1], p[2] * s[2]];
}

/** Newell normal (area weighted, not normalized) of a face with positions scaled by `s`. */
function faceNormalVec(mesh: PolyMeshData, f: PolyFace, s: Vec3): Vec3 {
  const n: Vec3 = [0, 0, 0];
  const k = f.verts.length;
  for (let i = 0; i < k; i++) {
    const a = scaled(mesh.vertices[f.verts[i]], s);
    const b = scaled(mesh.vertices[f.verts[(i + 1) % k]], s);
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return [n[0] * 0.5, n[1] * 0.5, n[2] * 0.5];
}

function faceArea3D(mesh: PolyMeshData, f: PolyFace, s: Vec3): number {
  return len(faceNormalVec(mesh, f, s));
}

// ---------------------------------------------------------------------------
// seams
// ---------------------------------------------------------------------------

function faceEdgeKeys(mesh: PolyMeshData): Set<string> {
  const keys = new Set<string>();
  for (const f of mesh.faces) {
    for (let i = 0; i < f.verts.length; i++) keys.add(seamKey(f.verts[i], f.verts[(i + 1) % f.verts.length]));
  }
  return keys;
}

/** The seam edges that still exist on a face (stale / out-of-range entries are ignored). */
export function activeSeamKeys(mesh: PolyMeshData): Set<string> {
  const out = new Set<string>();
  if (!mesh.seams || mesh.seams.length === 0) return out;
  const edges = faceEdgeKeys(mesh);
  for (const [a, b] of mesh.seams) {
    const k = seamKey(a, b);
    if (edges.has(k)) out.add(k);
  }
  return out;
}

/** Replaces `mesh.seams` with the normalized, de-duplicated list (field removed when empty). */
export function setSeams(mesh: PolyMeshData, keys: Iterable<string>): void {
  const valid = faceEdgeKeys(mesh);
  const out: Array<[number, number]> = [];
  for (const k of new Set(keys)) {
    if (!valid.has(k)) continue;
    const [a, b] = k.split(":").map(Number);
    out.push([a, b]);
  }
  out.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  if (out.length > 0) mesh.seams = out;
  else delete mesh.seams;
}

/** Marks (or clears) the seam flag on `edges`. Returns how many edges changed. */
export function markSeams(mesh: PolyMeshData, edges: ReadonlyArray<readonly [number, number]>, mark: boolean): number {
  const cur = activeSeamKeys(mesh);
  const valid = faceEdgeKeys(mesh);
  let changed = 0;
  for (const [a, b] of edges) {
    const k = seamKey(a, b);
    if (!valid.has(k)) continue;
    if (mark && !cur.has(k)) {
      cur.add(k);
      changed++;
    } else if (!mark && cur.has(k)) {
      cur.delete(k);
      changed++;
    }
  }
  setSeams(mesh, cur);
  return changed;
}

/** The mesh edges a selection stands for: edge mode = the edges, vertex mode = edges between selected vertices, face mode = region boundary. */
export function seamEdgesFromSelection(
  mesh: PolyMeshData,
  granularity: SelectionGranularity,
  sel: ElementSelection
): Array<[number, number]> {
  if (granularity === "edge") return sel.edges.map(([a, b]): [number, number] => [a, b]);
  const out = new Map<string, [number, number]>();
  if (granularity === "vertex") {
    const set = new Set(sel.vertices);
    for (const f of mesh.faces) {
      for (let i = 0; i < f.verts.length; i++) {
        const a = f.verts[i];
        const b = f.verts[(i + 1) % f.verts.length];
        if (set.has(a) && set.has(b)) out.set(seamKey(a, b), [a, b]);
      }
    }
    return [...out.values()];
  }
  if (granularity === "face") {
    const picked = new Set(sel.faces);
    const count = new Map<string, number>();
    const ends = new Map<string, [number, number]>();
    for (const f of mesh.faces) {
      if (!picked.has(f.id)) continue;
      for (let i = 0; i < f.verts.length; i++) {
        const a = f.verts[i];
        const b = f.verts[(i + 1) % f.verts.length];
        const k = seamKey(a, b);
        count.set(k, (count.get(k) ?? 0) + 1);
        ends.set(k, [a, b]);
      }
    }
    for (const [k, c] of count) if (c === 1) out.set(k, ends.get(k)!);
    return [...out.values()];
  }
  return [];
}

// ---------------------------------------------------------------------------
// islands (3D connectivity)
// ---------------------------------------------------------------------------

function edgeFaceMap(faces: ReadonlyArray<PolyFace>): Map<string, number[]> {
  const m = new Map<string, number[]>();
  faces.forEach((f, fi) => {
    for (let i = 0; i < f.verts.length; i++) {
      const k = seamKey(f.verts[i], f.verts[(i + 1) % f.verts.length]);
      const l = m.get(k);
      if (l) l.push(fi);
      else m.set(k, [fi]);
    }
  });
  return m;
}

/** Groups `faces` into connected components across shared edges unless `blocked(edgeKey)` says no. */
export function splitIntoIslands(faces: PolyFace[], blocked: (key: string) => boolean): PolyFace[][] {
  const parent = faces.map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  for (const [k, list] of edgeFaceMap(faces)) {
    if (list.length < 2 || blocked(k)) continue;
    for (let i = 1; i < list.length; i++) parent[find(list[i])] = find(list[0]);
  }
  const groups = new Map<number, PolyFace[]>();
  faces.forEach((f, i) => {
    const r = find(i);
    const g = groups.get(r);
    if (g) g.push(f);
    else groups.set(r, [f]);
  });
  return [...groups.values()];
}

// ---------------------------------------------------------------------------
// layouts + packing
// ---------------------------------------------------------------------------

/** Un-packed UVs (pixels) of one island. */
export interface IslandLayout {
  faces: PolyFace[];
  uvs: Map<string, Vec2[]>;
}

export interface PackOptions {
  texW: number;
  texH: number;
  paddingPx: number;
  /** Shrink all islands uniformly until they fit (default true). */
  allowShrink?: boolean;
}

export interface PackResult {
  /** Islands that fit. */
  placed: number;
  /** Islands that did not (only when shrinking is off). */
  overflow: number;
  /** Uniform scale applied to every island. */
  scale: number;
}

function layoutBounds(l: IslandLayout): { minU: number; minV: number; w: number; h: number } {
  let minU = Infinity;
  let minV = Infinity;
  let maxU = -Infinity;
  let maxV = -Infinity;
  for (const uvs of l.uvs.values()) {
    for (const [u, v] of uvs) {
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
  }
  if (!Number.isFinite(minU)) return { minU: 0, minV: 0, w: 0, h: 0 };
  return { minU, minV, w: maxU - minU, h: maxV - minV };
}

interface ShelfItem {
  index: number;
  w: number;
  h: number;
}

/** Deterministic shelf packer. Returns positions per item index, or null when something overflows. */
function shelfPack(items: ShelfItem[], texW: number, texH: number, pad: number): Map<number, [number, number]> | null {
  const sorted = [...items].sort((a, b) => b.h - a.h || b.w - a.w || a.index - b.index);
  const pos = new Map<number, [number, number]>();
  let x = 0;
  let y = 0;
  let rowH = 0;
  for (const it of sorted) {
    if (it.w > texW || it.h > texH) return null;
    if (x > 0 && x + it.w > texW) {
      y += rowH + pad;
      x = 0;
      rowH = 0;
    }
    if (y + it.h > texH) return null;
    pos.set(it.index, [x, y]);
    x += it.w + pad;
    rowH = Math.max(rowH, it.h);
  }
  return pos;
}

/**
 * Packs island layouts into the texture on integer pixel origins with `paddingPx` gutters and
 * writes the final corner UVs onto the layouts' faces. Islands never overlap (each one owns a
 * ceil()'d rectangle). When they do not fit, every island shrinks by the same factor.
 */
export function packLayouts(layouts: IslandLayout[], opts: PackOptions): PackResult {
  const texW = Math.max(1, Math.round(opts.texW));
  const texH = Math.max(1, Math.round(opts.texH));
  const pad = Math.max(0, Math.round(opts.paddingPx));
  const bounds = layouts.map(layoutBounds);
  const allowShrink = opts.allowShrink !== false;
  let s = 1;
  let pos: Map<number, [number, number]> | null = null;
  for (let iter = 0; iter < 120; iter++) {
    const items = bounds.map((b, index): ShelfItem => ({
      index,
      w: Math.max(1, Math.ceil(b.w * s - 1e-9)),
      h: Math.max(1, Math.ceil(b.h * s - 1e-9)),
    }));
    pos = shelfPack(items, texW, texH, pad);
    if (pos || !allowShrink) break;
    s *= 0.94;
  }
  let placed = 0;
  let overflow = 0;
  let cx = 0;
  layouts.forEach((l, i) => {
    const b = bounds[i];
    let at = pos?.get(i);
    if (!at) {
      // Overflow (shrink disabled): park the island after the last row so UVs stay finite.
      overflow++;
      at = [cx, texH];
      cx += Math.ceil(b.w * s) + pad;
    } else placed++;
    for (const f of l.faces) {
      const src = l.uvs.get(f.id) ?? f.uvs;
      f.uvs = src.map(([u, v]): Vec2 => [(u - b.minU) * s + at![0], (v - b.minV) * s + at![1]]);
    }
  });
  return { placed, overflow, scale: s };
}

// ---------------------------------------------------------------------------
// projections
// ---------------------------------------------------------------------------

function projectFaces(mesh: PolyMeshData, faces: PolyFace[], right: Vec3, up: Vec3, s: Vec3): IslandLayout {
  const uvs = new Map<string, Vec2[]>();
  for (const f of faces) {
    uvs.set(
      f.id,
      f.verts.map((vi): Vec2 => {
        const p = scaled(mesh.vertices[vi], s);
        return [dot(p, right), -dot(p, up)];
      })
    );
  }
  return { faces, uvs };
}

/** Right / up vectors of a projection plane whose normal is `n` (viewer on the +n side, +Y stays up). */
export function basisForNormal(n: Vec3): { right: Vec3; up: Vec3 } {
  const nn = norm(n);
  const ref: Vec3 = Math.abs(nn[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0];
  const right = norm(cross(ref, nn));
  const up = cross(nn, right);
  return { right, up };
}

export interface UnwrapContext {
  texW: number;
  texH: number;
  paddingPx: number;
  /** Node scale (positions are multiplied by it so texel density follows world size). */
  scale?: Vec3;
}

export interface UnwrapResult {
  islandCount: number;
  faceCount: number;
  placed: number;
  overflow: number;
  /** Uniform shrink applied while packing (1 = none). */
  packScale: number;
}

const ONE: Vec3 = [1, 1, 1];

function finish(layouts: IslandLayout[], ctx: UnwrapContext): UnwrapResult {
  const pack = packLayouts(layouts, { texW: ctx.texW, texH: ctx.texH, paddingPx: ctx.paddingPx });
  return {
    islandCount: layouts.length,
    faceCount: layouts.reduce((n, l) => n + l.faces.length, 0),
    placed: pack.placed,
    overflow: pack.overflow,
    packScale: pack.scale,
  };
}

function pickFaces(mesh: PolyMeshData, faceIds: ReadonlySet<string> | null): PolyFace[] {
  return mesh.faces.filter((f) => !faceIds || faceIds.has(f.id));
}

function dominantLabel(n: Vec3): number {
  const ax = Math.abs(n[0]);
  const ay = Math.abs(n[1]);
  const az = Math.abs(n[2]);
  if (ax >= ay && ax >= az) return n[0] >= 0 ? 0 : 1;
  if (ay >= az) return n[1] >= 0 ? 2 : 3;
  return n[2] >= 0 ? 4 : 5;
}
const LABEL_NORMALS: Vec3[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

/** Cube Projection: every face projects along its dominant axis; connected faces sharing a direction form one island. Mutates `mesh`. */
export function cubeProjectUnwrap(mesh: PolyMeshData, faceIds: ReadonlySet<string> | null, ctx: UnwrapContext): UnwrapResult {
  const s = ctx.scale ?? ONE;
  const faces = pickFaces(mesh, faceIds);
  const label = new Map<string, number>();
  for (const f of faces) label.set(f.id, dominantLabel(faceNormalVec(mesh, f, s)));
  const seams = activeSeamKeys(mesh);
  const islands = splitIntoIslands(faces, (k) => seams.has(k)).flatMap((isl) => {
    // Split each connected island by direction label.
    const byLabel = new Map<number, PolyFace[]>();
    for (const f of isl) {
      const l = label.get(f.id)!;
      const g = byLabel.get(l);
      if (g) g.push(f);
      else byLabel.set(l, [f]);
    }
    return [...byLabel.entries()].flatMap(([l, list]) =>
      splitIntoIslands(list, (k) => seams.has(k)).map((part) => ({ part, l }))
    );
  });
  const layouts = islands.map(({ part, l }) => {
    const b = basisForNormal(LABEL_NORMALS[l]);
    return projectFaces(mesh, part, b.right, b.up, s);
  });
  return finish(layouts, ctx);
}

/** Smart UV Project: grows islands while faces stay within `angleLimitDeg` of the island's seed normal (seams also split), then projects each along its average normal. Mutates `mesh`. */
export function smartUvUnwrap(
  mesh: PolyMeshData,
  faceIds: ReadonlySet<string> | null,
  angleLimitDeg: number,
  ctx: UnwrapContext
): UnwrapResult {
  const s = ctx.scale ?? ONE;
  const faces = pickFaces(mesh, faceIds);
  const seams = activeSeamKeys(mesh);
  const cosLim = Math.cos((Math.max(1, Math.min(180, angleLimitDeg)) * Math.PI) / 180);
  const normals = faces.map((f) => norm(faceNormalVec(mesh, f, s)));
  const emap = edgeFaceMap(faces);
  const taken = new Array<boolean>(faces.length).fill(false);
  const groups: number[][] = [];
  for (let seed = 0; seed < faces.length; seed++) {
    if (taken[seed]) continue;
    const seedN = normals[seed];
    const group = [seed];
    taken[seed] = true;
    for (let qi = 0; qi < group.length; qi++) {
      const f = faces[group[qi]];
      for (let i = 0; i < f.verts.length; i++) {
        const k = seamKey(f.verts[i], f.verts[(i + 1) % f.verts.length]);
        if (seams.has(k)) continue;
        for (const nb of emap.get(k) ?? []) {
          if (taken[nb]) continue;
          if (dot(normals[nb], seedN) < cosLim) continue;
          taken[nb] = true;
          group.push(nb);
        }
      }
    }
    groups.push(group);
  }
  const layouts = groups.map((g) => {
    const acc: Vec3 = [0, 0, 0];
    for (const fi of g) {
      const a = faceNormalVec(mesh, faces[fi], s);
      acc[0] += a[0];
      acc[1] += a[1];
      acc[2] += a[2];
    }
    const n = len(acc) < 1e-9 ? normals[g[0]] : norm(acc);
    const b = basisForNormal(n);
    return projectFaces(mesh, g.map((fi) => faces[fi]), b.right, b.up, s);
  });
  return finish(layouts, ctx);
}

/** Project from View: one island, projected along the view's right / up axes (given in mesh space). Mutates `mesh`. */
export function projectFromViewUnwrap(
  mesh: PolyMeshData,
  faceIds: ReadonlySet<string> | null,
  right: Vec3,
  up: Vec3,
  ctx: UnwrapContext
): UnwrapResult {
  const faces = pickFaces(mesh, faceIds);
  if (faces.length === 0) return { islandCount: 0, faceCount: 0, placed: 0, overflow: 0, packScale: 1 };
  const layout = projectFaces(mesh, faces, norm(right), norm(up), ctx.scale ?? ONE);
  return finish([layout], ctx);
}

// ---------------------------------------------------------------------------
// seam based unwrap (LSCM)
// ---------------------------------------------------------------------------

interface Tri {
  face: PolyFace;
  corners: [number, number, number]; // corner indices within the face
}

function trianglesOf(f: PolyFace): Array<[number, number, number]> {
  if (f.verts.length === 3) return [[0, 1, 2]];
  if (f.verts.length < 3) return [];
  if (f.verts.length === 4) {
    return f.triSplit === "13"
      ? [[0, 1, 3], [1, 2, 3]]
      : [[0, 1, 2], [0, 2, 3]];
  }
  const out: Array<[number, number, number]> = [];
  for (let i = 1; i < f.verts.length - 1; i++) out.push([0, i, i + 1]);
  return out;
}

/**
 * Least Squares Conformal Map of one island (solved with conjugate gradients, two pinned
 * vertices). Returns null when the island is degenerate so the caller can fall back to a planar
 * projection.
 */
function lscmLayout(mesh: PolyMeshData, faces: PolyFace[], s: Vec3): IslandLayout | null {
  const local = new Map<number, number>();
  const gv: Vec3[] = [];
  for (const f of faces) {
    for (const vi of f.verts) {
      if (!local.has(vi)) {
        local.set(vi, gv.length);
        gv.push(scaled(mesh.vertices[vi], s));
      }
    }
  }
  const n = gv.length;
  if (n < 3) return null;

  // Rows: sparse [col, coef] lists. Unknowns: u_i = i, v_i = n + i.
  const rows: Array<Array<[number, number]>> = [];
  const tris: Tri[] = [];
  let area3 = 0;
  for (const f of faces) {
    for (const t of trianglesOf(f)) {
      const ids = t.map((c) => local.get(f.verts[c])!) as [number, number, number];
      const P1 = gv[ids[0]];
      const P2 = gv[ids[1]];
      const P3 = gv[ids[2]];
      const e12 = sub(P2, P1);
      const e13 = sub(P3, P1);
      const nrm = cross(e12, e13);
      const dT = len(nrm);
      if (dT < 1e-9) continue;
      const xh = norm(e12);
      const yh = norm(cross(nrm, xh));
      const x2 = len(e12);
      const x3 = dot(e13, xh);
      const y3 = dot(e13, yh);
      const sq = Math.sqrt(dT);
      const W: Array<[number, number]> = [
        [(x3 - x2) / sq, y3 / sq],
        [-x3 / sq, -y3 / sq],
        [x2 / sq, 0],
      ];
      const re: Array<[number, number]> = [];
      const im: Array<[number, number]> = [];
      for (let j = 0; j < 3; j++) {
        re.push([ids[j], W[j][0]], [n + ids[j], -W[j][1]]);
        im.push([ids[j], W[j][1]], [n + ids[j], W[j][0]]);
      }
      rows.push(re, im);
      tris.push({ face: f, corners: t });
      area3 += dT * 0.5;
    }
  }
  if (rows.length < 2) return null;

  // Pin the two most distant vertices.
  let a = 0;
  let b = 0;
  let best = -1;
  for (let i = 1; i < n; i++) {
    const d = len(sub(gv[i], gv[0]));
    if (d > best) {
      best = d;
      a = i;
    }
  }
  best = -1;
  for (let i = 0; i < n; i++) {
    if (i === a) continue;
    const d = len(sub(gv[i], gv[a]));
    if (d > best) {
      best = d;
      b = i;
    }
  }
  if (best < 1e-9) return null;
  const x = new Float64Array(2 * n);
  const pinned = new Uint8Array(2 * n);
  for (const c of [a, n + a, b, n + b]) pinned[c] = 1;
  x[b] = best; // u_b; the others stay 0
  const rhs = new Float64Array(2 * n);
  // rhs = -A_f^T (A_p x_p)
  for (const row of rows) {
    let r = 0;
    for (const [c, w] of row) if (pinned[c]) r += w * x[c];
    if (r === 0) continue;
    for (const [c, w] of row) if (!pinned[c]) rhs[c] -= w * r;
  }
  const mul = (v: Float64Array, out: Float64Array): void => {
    out.fill(0);
    for (const row of rows) {
      let r = 0;
      for (const [c, w] of row) if (!pinned[c]) r += w * v[c];
      if (r === 0) continue;
      for (const [c, w] of row) if (!pinned[c]) out[c] += w * r;
    }
  };
  // Conjugate gradients on the free unknowns (pinned entries stay zero in every vector).
  const sol = new Float64Array(2 * n);
  const res = Float64Array.from(rhs);
  const dir = Float64Array.from(rhs);
  const q = new Float64Array(2 * n);
  let rr = 0;
  for (let i = 0; i < 2 * n; i++) rr += res[i] * res[i];
  const stop = Math.max(1e-18, rr * 1e-16);
  for (let it = 0; it < Math.max(200, 8 * n) && rr > stop; it++) {
    mul(dir, q);
    let dq = 0;
    for (let i = 0; i < 2 * n; i++) dq += dir[i] * q[i];
    if (Math.abs(dq) < 1e-30) break;
    const alpha = rr / dq;
    let rrNew = 0;
    for (let i = 0; i < 2 * n; i++) {
      sol[i] += alpha * dir[i];
      res[i] -= alpha * q[i];
      rrNew += res[i] * res[i];
    }
    const beta = rrNew / rr;
    rr = rrNew;
    for (let i = 0; i < 2 * n; i++) dir[i] = res[i] + beta * dir[i];
  }
  for (let i = 0; i < 2 * n; i++) if (!pinned[i]) x[i] = sol[i];
  for (let i = 0; i < 2 * n; i++) if (!Number.isFinite(x[i])) return null;

  // Signed UV area (v up) to detect a mirrored solution, and total area for scale.
  let signed = 0;
  let areaUv = 0;
  for (const t of tris) {
    const ids = t.corners.map((c) => local.get(t.face.verts[c])!);
    const [u1, u2, u3] = ids.map((i) => x[i]);
    const [v1, v2, v3] = ids.map((i) => x[n + i]);
    const ar = ((u2 - u1) * (v3 - v1) - (u3 - u1) * (v2 - v1)) * 0.5;
    signed += ar;
    areaUv += Math.abs(ar);
  }
  if (areaUv < 1e-12 || area3 < 1e-12) return null;
  const k = Math.sqrt(area3 / areaUv);
  const flip = signed < 0 ? -1 : 1;
  const uvs = new Map<string, Vec2[]>();
  for (const f of faces) {
    uvs.set(
      f.id,
      f.verts.map((vi): Vec2 => {
        const i = local.get(vi)!;
        return [flip * x[i] * k, -x[n + i] * k];
      })
    );
  }
  return { faces, uvs };
}

/**
 * Seam-based Unwrap: islands are the face regions separated by seams; each island is flattened
 * with LSCM (a planar projection along its average normal when the solve degenerates), then all
 * islands are packed. Mutates `mesh`.
 */
export function seamUnwrap(mesh: PolyMeshData, faceIds: ReadonlySet<string> | null, ctx: UnwrapContext): UnwrapResult {
  const s = ctx.scale ?? ONE;
  const faces = pickFaces(mesh, faceIds);
  const seams = activeSeamKeys(mesh);
  const layouts = splitIntoIslands(faces, (k) => seams.has(k)).map((isl) => {
    const lscm = isl.length > 0 ? lscmLayout(mesh, isl, s) : null;
    if (lscm) return lscm;
    const acc: Vec3 = [0, 0, 0];
    for (const f of isl) {
      const a = faceNormalVec(mesh, f, s);
      acc[0] += a[0];
      acc[1] += a[1];
      acc[2] += a[2];
    }
    const b = basisForNormal(acc);
    return projectFaces(mesh, isl, b.right, b.up, s);
  });
  return finish(layouts, ctx);
}

// ---------------------------------------------------------------------------
// Follow Active Quads
// ---------------------------------------------------------------------------

export interface FollowQuadsResult {
  /** Quads laid out (including the active one). */
  placed: number;
  /** Selected faces that could not be reached (triangles, other islands). */
  skipped: number;
}

/**
 * Follow Active Quads: the active quad becomes an axis-aligned pixel rectangle, and quads reached
 * across shared edges extend it row by row with their real edge lengths, so curved quad strips
 * come out as straight, axis-aligned rows / columns. Lengths snap to whole pixels. The result is
 * moved so its top-left corner keeps the previous UV position of the strip (clamped on-texture).
 * Mutates `mesh`.
 */
export function followActiveQuads(
  mesh: PolyMeshData,
  faceIds: ReadonlySet<string> | null,
  activeFaceId: string,
  ctx: Pick<UnwrapContext, "texW" | "texH" | "scale"> & { snapToPixels?: boolean }
): FollowQuadsResult {
  const s = ctx.scale ?? ONE;
  const snap = ctx.snapToPixels !== false;
  const round = (v: number): number => (snap ? Math.max(1, Math.round(v)) : Math.max(1e-3, v));
  const faces = pickFaces(mesh, faceIds).filter((f) => f.verts.length === 4);
  const active = faces.find((f) => f.id === activeFaceId);
  if (!active) return { placed: 0, skipped: faceIds ? faceIds.size : mesh.faces.length };
  const P = (vi: number): Vec3 => scaled(mesh.vertices[vi], s);
  const dist = (a: number, b: number): number => len(sub(P(a), P(b)));
  const old = new Map<string, Vec2[]>(faces.map((f) => [f.id, f.uvs.map((u): Vec2 => [u[0], u[1]])]));

  const emap = edgeFaceMap(faces);
  const placed = new Map<string, Vec2[]>();
  const av = active.verts;
  const w = round((dist(av[0], av[1]) + dist(av[3], av[2])) / 2);
  const h = round((dist(av[0], av[3]) + dist(av[1], av[2])) / 2);
  placed.set(active.id, [[0, h], [w, h], [w, 0], [0, 0]]);
  const queue = [active];
  for (let qi = 0; qi < queue.length; qi++) {
    const f = queue[qi];
    const fuv = placed.get(f.id)!;
    const centroid: Vec2 = [
      (fuv[0][0] + fuv[1][0] + fuv[2][0] + fuv[3][0]) / 4,
      (fuv[0][1] + fuv[1][1] + fuv[2][1] + fuv[3][1]) / 4,
    ];
    for (let i = 0; i < 4; i++) {
      const va = f.verts[i];
      const vb = f.verts[(i + 1) % 4];
      for (const nbIdx of emap.get(seamKey(va, vb)) ?? []) {
        const g = faces[nbIdx];
        if (g.id === f.id || placed.has(g.id)) continue;
        // g traverses the shared edge as vb -> va: [vb, va, x, y].
        const j = g.verts.indexOf(vb);
        if (j < 0 || g.verts[(j + 1) % 4] !== va) continue;
        const ua = fuv[i];
        const ub = fuv[(i + 1) % 4];
        const ex = ub[0] - ua[0];
        const ey = ub[1] - ua[1];
        const el = Math.hypot(ex, ey) || 1;
        let nx = -ey / el;
        let ny = ex / el;
        const mx = (ua[0] + ub[0]) / 2;
        const my = (ua[1] + ub[1]) / 2;
        if (nx * (mx - centroid[0]) + ny * (my - centroid[1]) < 0) {
          nx = -nx;
          ny = -ny;
        }
        const vx = g.verts[(j + 2) % 4]; // adjacent to va
        const vy = g.verts[(j + 3) % 4]; // adjacent to vb
        // One shared length keeps the quad a true rectangle (the mean of its two connecting edges).
        const lx = round((dist(va, vx) + dist(vb, vy)) / 2);
        const ly = lx;
        const out: Vec2[] = [[0, 0], [0, 0], [0, 0], [0, 0]];
        out[j] = [ub[0], ub[1]];
        out[(j + 1) % 4] = [ua[0], ua[1]];
        out[(j + 2) % 4] = [ua[0] + nx * lx, ua[1] + ny * lx];
        out[(j + 3) % 4] = [ub[0] + nx * ly, ub[1] + ny * ly];
        placed.set(g.id, out);
        queue.push(g);
      }
    }
  }

  // Anchor: top-left of the strip's previous UVs, clamped so everything stays on the texture.
  let oMinU = Infinity;
  let oMinV = Infinity;
  for (const id of placed.keys()) {
    for (const [u, v] of old.get(id)!) {
      oMinU = Math.min(oMinU, u);
      oMinV = Math.min(oMinV, v);
    }
  }
  let nMinU = Infinity;
  let nMinV = Infinity;
  let nMaxU = -Infinity;
  let nMaxV = -Infinity;
  for (const uvs of placed.values()) {
    for (const [u, v] of uvs) {
      nMinU = Math.min(nMinU, u);
      nMinV = Math.min(nMinV, v);
      nMaxU = Math.max(nMaxU, u);
      nMaxV = Math.max(nMaxV, v);
    }
  }
  const ox = Math.max(0, Math.min(Math.round(oMinU), Math.max(0, ctx.texW - (nMaxU - nMinU))));
  const oy = Math.max(0, Math.min(Math.round(oMinV), Math.max(0, ctx.texH - (nMaxV - nMinV))));
  const dx = ox - nMinU;
  const dy = oy - nMinV;
  const byId = new Map(mesh.faces.map((f) => [f.id, f] as const));
  for (const [id, uvs] of placed) {
    byId.get(id)!.uvs = uvs.map(([u, v]): Vec2 => [snap ? Math.round(u + dx) : u + dx, snap ? Math.round(v + dy) : v + dy]);
  }
  const requested = faceIds ? faceIds.size : mesh.faces.length;
  return { placed: placed.size, skipped: Math.max(0, requested - placed.size) };
}

// ---------------------------------------------------------------------------
// UV islands (by current UVs), texel density, snapping, weld
// ---------------------------------------------------------------------------

const UV_EPS = 1e-3;

/** Groups faces into UV islands: neighbours across an edge whose two corner UVs coincide. */
export function uvIslands(mesh: PolyMeshData, faceIds?: ReadonlySet<string> | null): PolyFace[][] {
  const faces = pickFaces(mesh, faceIds ?? null);
  const parent = faces.map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  // edge key -> [faceIndex, uvA, uvB oriented lo->hi]
  const seen = new Map<string, Array<{ fi: number; lo: Vec2; hi: Vec2 }>>();
  faces.forEach((f, fi) => {
    const k = f.verts.length;
    for (let i = 0; i < k; i++) {
      const a = f.verts[i];
      const b = f.verts[(i + 1) % k];
      const ua = f.uvs[i] ?? [0, 0];
      const ub = f.uvs[(i + 1) % k] ?? [0, 0];
      const key = seamKey(a, b);
      const entry = a < b ? { fi, lo: ua, hi: ub } : { fi, lo: ub, hi: ua };
      const l = seen.get(key);
      if (l) l.push(entry);
      else seen.set(key, [entry]);
    }
  });
  const same = (p: Vec2, q: Vec2): boolean => Math.abs(p[0] - q[0]) < UV_EPS && Math.abs(p[1] - q[1]) < UV_EPS;
  for (const list of seen.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (same(list[i].lo, list[j].lo) && same(list[i].hi, list[j].hi)) parent[find(list[j].fi)] = find(list[i].fi);
      }
    }
  }
  const groups = new Map<number, PolyFace[]>();
  faces.forEach((f, i) => {
    const r = find(i);
    const g = groups.get(r);
    if (g) g.push(f);
    else groups.set(r, [f]);
  });
  return [...groups.values()];
}

/** Face ids of the UV island containing `faceId` (the face itself when unknown). */
export function uvIslandFaceIds(mesh: PolyMeshData, faceId: string, faceIds?: ReadonlySet<string> | null): string[] {
  for (const isl of uvIslands(mesh, faceIds)) {
    if (isl.some((f) => f.id === faceId)) return isl.map((f) => f.id);
  }
  return [faceId];
}

function uvArea(f: PolyFace): number {
  let a = 0;
  const k = f.uvs.length;
  for (let i = 0; i < k; i++) {
    const p = f.uvs[i];
    const q = f.uvs[(i + 1) % k];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) * 0.5;
}

export interface TexelDensityOptions {
  /** Engine pixels per unit (vertices are stored in pixels). */
  pixelsPerUnit: number;
  /** Target texels per world unit. Default = pixelsPerUnit, i.e. one world pixel is one texel. */
  texelsPerWorldUnit?: number;
  scale?: Vec3;
}

/** Texels per vertex-pixel of a face group right now (sqrt of UV area / 3D area). */
export function islandTexelDensity(mesh: PolyMeshData, faces: PolyFace[], scale: Vec3 = ONE): number {
  let a3 = 0;
  let au = 0;
  for (const f of faces) {
    a3 += faceArea3D(mesh, f, scale);
    au += uvArea(f);
  }
  return a3 < 1e-12 ? 0 : Math.sqrt(au / a3);
}

/**
 * Normalize Texel Density: scales every UV island (about its top-left corner) so that one world
 * pixel (1 / pixelsPerUnit world units) covers exactly `texelsPerWorldUnit / pixelsPerUnit` texels
 * (1 by default). Returns the number of islands scaled. Mutates `mesh`; follow with packUvIslands
 * to resolve overlaps.
 */
export function normalizeTexelDensity(
  mesh: PolyMeshData,
  faceIds: ReadonlySet<string> | null,
  opts: TexelDensityOptions
): number {
  const ppu = Math.max(1, opts.pixelsPerUnit);
  const target = (opts.texelsPerWorldUnit ?? ppu) / ppu;
  const s = opts.scale ?? ONE;
  let count = 0;
  for (const isl of uvIslands(mesh, faceIds)) {
    const cur = islandTexelDensity(mesh, isl, s);
    if (cur < 1e-9) continue;
    const k = target / cur;
    if (Math.abs(k - 1) < 1e-9) continue;
    let minU = Infinity;
    let minV = Infinity;
    for (const f of isl) for (const [u, v] of f.uvs) (minU = Math.min(minU, u), minV = Math.min(minV, v));
    for (const f of isl) f.uvs = f.uvs.map(([u, v]): Vec2 => [minU + (u - minU) * k, minV + (v - minV) * k]);
    count++;
  }
  return count;
}

/** Re-packs the existing UV islands (translation only unless `allowShrink`). */
export function packUvIslands(
  mesh: PolyMeshData,
  faceIds: ReadonlySet<string> | null,
  opts: PackOptions
): PackResult {
  const layouts = uvIslands(mesh, faceIds).map((faces): IslandLayout => ({
    faces,
    uvs: new Map(faces.map((f) => [f.id, f.uvs.map((u): Vec2 => [u[0], u[1]])] as const)),
  }));
  return packLayouts(layouts, opts);
}

/** Snap UVs to Pixels: rounds corner UVs to multiples of `step` (default whole pixels). Returns corners changed. */
export function snapUvsToPixels(mesh: PolyMeshData, faceIds: ReadonlySet<string> | null, step = 1): number {
  const st = step > 0 ? step : 1;
  let changed = 0;
  for (const f of pickFaces(mesh, faceIds)) {
    f.uvs = f.uvs.map(([u, v]): Vec2 => {
      const nu = Math.round(u / st) * st;
      const nv = Math.round(v / st) * st;
      if (nu !== u || nv !== v) changed++;
      return [nu === 0 ? 0 : nu, nv === 0 ? 0 : nv];
    });
  }
  return changed;
}

/**
 * Weld / Stitch UVs: corners of the selected faces that share a mesh vertex are moved to their
 * average UV, closing the gaps between islands along a seam. Returns corners moved.
 */
export function weldUvs(mesh: PolyMeshData, faceIds: ReadonlySet<string> | null): number {
  const faces = pickFaces(mesh, faceIds);
  const acc = new Map<number, { u: number; v: number; n: number }>();
  for (const f of faces) {
    f.verts.forEach((vi, i) => {
      const uv = f.uvs[i] ?? [0, 0];
      const a = acc.get(vi);
      if (a) {
        a.u += uv[0];
        a.v += uv[1];
        a.n++;
      } else acc.set(vi, { u: uv[0], v: uv[1], n: 1 });
    });
  }
  let moved = 0;
  for (const f of faces) {
    f.uvs = f.verts.map((vi, i): Vec2 => {
      const a = acc.get(vi)!;
      const cur = f.uvs[i] ?? [0, 0];
      if (a.n < 2) return [cur[0], cur[1]];
      const nu = a.u / a.n;
      const nv = a.v / a.n;
      if (Math.abs(nu - cur[0]) > 1e-9 || Math.abs(nv - cur[1]) > 1e-9) moved++;
      return [nu, nv];
    });
  }
  return moved;
}

/** Axis-aligned UV bounds of a face group (for tests and the drawer). */
export function faceGroupUvBounds(faces: ReadonlyArray<PolyFace>): { minU: number; minV: number; maxU: number; maxV: number } {
  let minU = Infinity;
  let minV = Infinity;
  let maxU = -Infinity;
  let maxV = -Infinity;
  for (const f of faces) {
    for (const [u, v] of f.uvs) {
      minU = Math.min(minU, u);
      minV = Math.min(minV, v);
      maxU = Math.max(maxU, u);
      maxV = Math.max(maxV, v);
    }
  }
  return { minU, minV, maxU, maxV };
}
