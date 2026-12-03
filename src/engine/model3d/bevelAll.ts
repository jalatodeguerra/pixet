import { clonePolyMeshData } from "./Model3DEngine.ts";
import { edgeKey } from "./boxSelect.ts";
import { setLooseEdges } from "./looseEdges.ts";
import { computeFaceNormal, lerpColor } from "./meshOps.ts";
import {
  faceStyleOf,
  makeIdAllocator,
  polygonNormal,
  polygonToFaces,
  type PolyCorner,
} from "./polyFaces.ts";
import type { PolyFace, PolyMeshData, Vec2, Vec3 } from "./types.ts";

/**
 * Bevels an arbitrary set of edges at once, including edges that share vertices (cube corners).
 * Used by the Bevel modifier; the interactive Edit Mode bevel keeps `bevelEdges`.
 *
 * Every vertex touched by a beveled edge is removed and replaced by a small ring:
 *  - a face corner between two beveled edges becomes one inset vertex,
 *  - a corner with one beveled edge slides onto its other edge,
 *  - a corner between two plain edges is cut by the slide vertices of both edges.
 * Beveled edges turn into quad strips, and the ring of each removed vertex is closed with a
 * corner patch (triangle / quad / fan), so the result stays watertight.
 */

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function len(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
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

interface Occ {
  fi: number;
  i: number;
}

export const MIN_BEVEL_SEGMENTS = 1;
export const MAX_BEVEL_SEGMENTS = 6;

export function clampBevelSegments(n: number): number {
  if (!Number.isFinite(n)) return MIN_BEVEL_SEGMENTS;
  return Math.max(MIN_BEVEL_SEGMENTS, Math.min(MAX_BEVEL_SEGMENTS, Math.round(n)));
}

/**
 * Point `t` (0..1) of the circular-arc profile from `a` to `b` whose tangents meet at `ctrl`
 * (a rational quadratic Bezier; the conic weight is cos of half the turning angle).
 */
export function profilePoint(a: Vec3, ctrl: Vec3, b: Vec3, t: number): Vec3 {
  const d1 = sub(ctrl, a);
  const d2 = sub(b, ctrl);
  const l1 = len(d1);
  const l2 = len(d2);
  let w = 1;
  if (l1 > 1e-9 && l2 > 1e-9) {
    const c = Math.max(-1, Math.min(1, dot(d1, d2) / (l1 * l2)));
    w = Math.max(0.2, Math.cos(Math.acos(c) / 2));
  }
  const u = 1 - t;
  const wa = u * u;
  const wc = 2 * w * u * t;
  const wb = t * t;
  const sum = wa + wc + wb;
  return [
    (a[0] * wa + ctrl[0] * wc + b[0] * wb) / sum,
    (a[1] * wa + ctrl[1] * wc + b[1] * wb) / sum,
    (a[2] * wa + ctrl[2] * wc + b[2] * wb) / sum,
  ];
}

export function bevelEdgeSet(
  input: PolyMeshData,
  edges: ReadonlyArray<readonly [number, number]>,
  widthPx: number,
  segmentsIn = 1
): { mesh: PolyMeshData; bevelFaceIds: string[] } {
  const segments = clampBevelSegments(segmentsIn);
  const width = Number.isFinite(widthPx) ? Math.max(0, widthPx) : 0;
  if (width <= 1e-6 || edges.length === 0) return { mesh: clonePolyMeshData(input), bevelFaceIds: [] };
  const mesh = clonePolyMeshData(input);
  const faces = mesh.faces;
  const V = mesh.vertices;
  const origV = input.vertices;

  const occ = new Map<string, Occ[]>();
  faces.forEach((f, fi) => {
    const n = f.verts.length;
    for (let i = 0; i < n; i++) {
      const k = edgeKey(f.verts[i], f.verts[(i + 1) % n]);
      const l = occ.get(k);
      if (l) l.push({ fi, i });
      else occ.set(k, [{ fi, i }]);
    }
  });

  // Valid beveled edges: exactly two faces traversing the edge in opposite directions.
  const beveled = new Map<string, [number, number]>();
  for (const [a, b] of edges) {
    const k = edgeKey(a, b);
    const o = occ.get(k);
    if (!o || o.length !== 2 || beveled.has(k)) continue;
    const dir = o.map((x) => faces[x.fi].verts[x.i] === a);
    if (dir[0] === dir[1]) continue;
    beveled.set(k, [Math.min(a, b), Math.max(a, b)]);
  }
  if (beveled.size === 0) return { mesh, bevelFaceIds: [] };
  const affected = new Set<number>();
  for (const [a, b] of beveled.values()) {
    affected.add(a);
    affected.add(b);
  }

  // Slide vertices S(v, edge): on the edge, `width` from v (clamped).
  const slide = new Map<string, number>();
  const slideFrac = (v: number, u: number): number => {
    const l = len(sub(origV[u], origV[v]));
    return l < 1e-9 ? 0 : Math.min(0.45, width / l);
  };
  const slideVert = (v: number, u: number): number => {
    const key = `${v}|${edgeKey(v, u)}`;
    let idx = slide.get(key);
    if (idx === undefined) {
      const p = lerp3(origV[v], origV[u], slideFrac(v, u));
      idx = V.length;
      V.push([clean(p[0]), clean(p[1]), clean(p[2])]);
      slide.set(key, idx);
    }
    return idx;
  };

  // Rounded profile (segments > 1): the in-between vertices across a beveled edge at one end,
  // listed from the corner of the face that traverses `v -> u` to the corner of the other face.
  const mids = new Map<string, PolyCorner[]>();
  const profileMids = (v: number, u: number, from: PolyCorner, to: PolyCorner): PolyCorner[] => {
    const key = `${v}|${edgeKey(v, u)}`;
    const cached = mids.get(key);
    if (cached) return cached;
    const list: PolyCorner[] = [];
    for (let j = 1; j < segments; j++) {
      const t = j / segments;
      const p = profilePoint(V[from.v], origV[v], V[to.v], t);
      const uv = lerp2(from.uv, to.uv, t);
      const idx = V.length;
      V.push([clean(p[0]), clean(p[1]), clean(p[2])]);
      list.push({
        v: idx,
        uv: [clean(uv[0]), clean(uv[1])],
        color: from.color && to.color ? lerpColor(from.color, to.color, t) : undefined,
      });
    }
    mids.set(key, list);
    return list;
  };

  // Per face corner: replacement corners (vertex + uv + color).
  const out: PolyCorner[][][] = faces.map(() => []);
  faces.forEach((f, fi) => {
    const n = f.verts.length;
    const cols = f.colors && f.colors.length === n ? f.colors : undefined;
    for (let i = 0; i < n; i++) {
      const v = f.verts[i];
      const uv = f.uvs[i] ?? [0, 0];
      const color = cols?.[i];
      if (!affected.has(v)) {
        out[fi][i] = [{ v, uv, color }];
        continue;
      }
      const ip = (i + n - 1) % n;
      const inx = (i + 1) % n;
      const prev = f.verts[ip];
      const next = f.verts[inx];
      const bp = beveled.has(edgeKey(prev, v));
      const bn = beveled.has(edgeKey(v, next));
      const onEdge = (u: number, iu: number): PolyCorner => {
        const t = slideFrac(v, u);
        const uvu = f.uvs[iu] ?? uv;
        const p = lerp2(uv, uvu, t);
        return {
          v: slideVert(v, u),
          uv: [clean(p[0]), clean(p[1])],
          color: color && cols ? lerpColor(color, cols[iu], t) : undefined,
        };
      };
      if (bp && bn) {
        const pv = origV[v];
        const d1 = sub(origV[prev], pv);
        const d2 = sub(origV[next], pv);
        const l1 = len(d1);
        const l2 = len(d2);
        let pos: Vec3 = pv;
        let x = 0;
        let y = 0;
        if (l1 > 1e-9 && l2 > 1e-9) {
          const u1: Vec3 = [d1[0] / l1, d1[1] / l1, d1[2] / l1];
          const u2: Vec3 = [d2[0] / l2, d2[1] / l2, d2[2] / l2];
          const bis: Vec3 = [u1[0] + u2[0], u1[1] + u2[1], u1[2] + u2[2]];
          const bl = len(bis);
          if (bl > 1e-6) {
            const half = bl / 2; // cos(theta / 2)
            const sinHalf = Math.max(0.2, Math.sqrt(Math.max(0, 1 - half * half)));
            let t = width / sinHalf;
            t = Math.min(t, (0.45 * Math.min(l1, l2)) / Math.max(half, 0.05));
            pos = [pv[0] + (bis[0] / bl) * t, pv[1] + (bis[1] / bl) * t, pv[2] + (bis[2] / bl) * t];
            const d = sub(pos, pv);
            const g11 = dot(d1, d1);
            const g12 = dot(d1, d2);
            const g22 = dot(d2, d2);
            const det = g11 * g22 - g12 * g12;
            if (Math.abs(det) > 1e-12) {
              x = (dot(d, d1) * g22 - dot(d, d2) * g12) / det;
              y = (dot(d, d2) * g11 - dot(d, d1) * g12) / det;
            }
          }
        }
        const uvp: Vec2 = [
          clean(uv[0] + x * ((f.uvs[ip] ?? uv)[0] - uv[0]) + y * ((f.uvs[inx] ?? uv)[0] - uv[0])),
          clean(uv[1] + x * ((f.uvs[ip] ?? uv)[1] - uv[1]) + y * ((f.uvs[inx] ?? uv)[1] - uv[1])),
        ];
        let col: string | undefined;
        if (cols && color) {
          col = lerpColor(
            lerpColor(color, cols[ip], Math.max(0, Math.min(1, x))),
            lerpColor(color, cols[inx], Math.max(0, Math.min(1, y))),
            0.5
          );
        }
        const idx = V.length;
        V.push([clean(pos[0]), clean(pos[1]), clean(pos[2])]);
        out[fi][i] = [{ v: idx, uv: uvp, color: col }];
      } else if (bp) {
        out[fi][i] = [onEdge(next, inx)];
      } else if (bn) {
        out[fi][i] = [onEdge(prev, ip)];
      } else {
        out[fi][i] = [onEdge(prev, ip), onEdge(next, inx)];
      }
    }
  });

  const used = new Set(faces.map((f) => f.id));
  const alloc = makeIdAllocator(used, "bevel");
  const outFaces: PolyFace[] = [];
  faces.forEach((f, fi) => {
    if (!f.verts.some((v) => affected.has(v))) {
      outFaces.push(f);
      return;
    }
    const ring = out[fi].flat();
    outFaces.push(...polygonToFaces(ring, V, faceStyleOf(f), f.id, alloc));
  });

  // Strips along beveled edges.
  const bevelFaceIds: string[] = [];
  for (const [k, [a, b]] of beveled) {
    const o = occ.get(k) as Occ[];
    const left = o.find((x) => faces[x.fi].verts[x.i] === a) as Occ;
    const right = o.find((x) => faces[x.fi].verts[x.i] === b) as Occ;
    const fl = faces[left.fi];
    const fr = faces[right.fi];
    const nl = fl.verts.length;
    const nr = fr.verts.length;
    const aL = out[left.fi][left.i].at(-1) as PolyCorner;
    const bL = out[left.fi][(left.i + 1) % nl][0];
    const bR = out[right.fi][right.i].at(-1) as PolyCorner;
    const aR = out[right.fi][(right.i + 1) % nr][0];
    const before = outFaces.length;
    const stripStyle = segments > 1 ? { ...faceStyleOf(fl), flatShading: false } : faceStyleOf(fl);
    // Profile across the edge at both ends: a from the left face to the right, b the same way.
    const pa = [aL, ...profileMids(a, b, aL, aR), aR];
    const pbRev = [bR, ...profileMids(b, a, bR, bL), bL];
    const pb = [...pbRev].reverse();
    for (let j = 0; j < segments; j++) {
      outFaces.push(
        ...polygonToFaces([pb[j], pa[j], pa[j + 1], pb[j + 1]], V, stripStyle, alloc(), alloc)
      );
    }
    for (let i = before; i < outFaces.length; i++) bevelFaceIds.push(outFaces[i].id);
  }

  // Corner patches: close the ring left behind by every removed vertex.
  for (const v of affected) {
    interface Corner {
      fi: number;
      i: number;
      prev: number;
      next: number;
    }
    const corners: Corner[] = [];
    faces.forEach((f, fi) => {
      const n = f.verts.length;
      for (let i = 0; i < n; i++) {
        if (f.verts[i] === v) corners.push({ fi, i, prev: f.verts[(i + n - 1) % n], next: f.verts[(i + 1) % n] });
      }
    });
    const succ = new Map<Corner, Corner>();
    const hasPred = new Set<Corner>();
    for (const c of corners) {
      const cand = corners.find((d) => d !== c && d.prev === c.next && !hasPred.has(d));
      if (cand) {
        succ.set(c, cand);
        hasPred.add(cand);
      }
    }
    const visited = new Set<Corner>();
    const chains: Corner[][] = [];
    const walk = (start: Corner) => {
      const chain: Corner[] = [];
      let cur: Corner | undefined = start;
      while (cur && !visited.has(cur)) {
        visited.add(cur);
        chain.push(cur);
        cur = succ.get(cur);
      }
      if (chain.length > 0) chains.push(chain);
    };
    for (const c of corners) if (!hasPred.has(c)) walk(c);
    for (const c of corners) walk(c);

    for (const chain of chains) {
      const ring: PolyCorner[] = [];
      for (const c of chain) {
        const own = out[c.fi][c.i];
        ring.push(...own);
        const d = succ.get(c);
        if (segments > 1 && d && beveled.has(edgeKey(v, c.next))) {
          // Walk the rounded profile across the beveled edge between the two faces.
          ring.push(...profileMids(v, c.next, own[own.length - 1], out[d.fi][d.i][0]));
        }
      }
      const dedup: PolyCorner[] = [];
      for (const pc of ring) if (!dedup.some((q) => q.v === pc.v)) dedup.push(pc);
      if (dedup.length < 3) continue;
      const pts = dedup.map((c) => V[c.v]);
      const pn = polygonNormal(pts);
      let ref: Vec3 = [0, 0, 0];
      for (const c of chain) {
        const n = computeFaceNormal(origV, input.faces[c.fi]);
        ref = [ref[0] + n[0], ref[1] + n[1], ref[2] + n[2]];
      }
      if (dot(pn, ref) < 0) dedup.reverse();
      const patchStyle =
        segments > 1 ? { ...faceStyleOf(faces[chain[0].fi]), flatShading: false } : faceStyleOf(faces[chain[0].fi]);
      outFaces.push(...polygonToFaces(dedup, V, patchStyle, alloc(), alloc));
    }
  }

  // Drop the removed vertices (and nothing else) and renumber.
  const referenced = new Set<number>();
  for (const f of outFaces) for (const v of f.verts) referenced.add(v);
  const remap = new Array<number>(V.length).fill(-1);
  const vertices: Vec3[] = [];
  V.forEach((p, i) => {
    if (affected.has(i) && !referenced.has(i)) return;
    remap[i] = vertices.length;
    vertices.push(p);
  });
  for (const f of outFaces) f.verts = f.verts.map((v) => remap[v]);
  const outMesh: PolyMeshData = { vertices, faces: outFaces };
  if (input.edges) {
    setLooseEdges(
      outMesh,
      input.edges
        .filter(([a, b]) => remap[a] >= 0 && remap[b] >= 0)
        .map(([a, b]): [number, number] => [remap[a], remap[b]])
    );
  }
  return { mesh: outMesh, bevelFaceIds };
}
