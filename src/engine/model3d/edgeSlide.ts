import { clonePolyMeshData } from "./Model3DEngine.ts";
import type { PolyMeshData, Vec2 } from "./types.ts";

/**
 * Edge slide / vertex slide (Blender G G and Shift+V): selected vertices travel
 * along the mesh edges that leave the selection.
 *
 * Edge slide: the selection is a chain of edges (a loop). Every vertex has up to
 * two "slide edges", one on each side of the loop; the sides are matched up across
 * the faces next to the selected edges so that one factor moves the whole loop.
 * Factor > 0 slides toward side A, < 0 toward side B, |factor| = 1 reaches the
 * neighbouring vertex (clamped to the edge length).
 *
 * Vertex slide: the selection has no edges between its vertices (single / loose
 * vertices). The caller picks one neighbour per vertex (by mouse direction) and a
 * 0..1 amount.
 */

export interface SlideVertex {
  v: number;
  /** Slide-edge neighbour on side A / side B (null when that side has none). */
  a: number | null;
  b: number | null;
}

export interface SlidePlan {
  mode: "edge" | "vertex";
  /** Edge mode: vertices with their A / B neighbours. */
  verts: SlideVertex[];
  /** Vertex mode: every vertex with all neighbour candidates. */
  candidates: Map<number, number[]>;
}

export interface SlideMove {
  v: number;
  /** Vertex the vertex slides toward. */
  target: number;
}

function neighborMap(mesh: PolyMeshData): Map<number, Set<number>> {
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
  return adj;
}

/**
 * Plans the slide for `selected` vertices; null when nothing can slide. `force: "vertex"`
 * plans a vertex slide even when the selection contains edges (Shift+V).
 */
export function planSlide(
  mesh: PolyMeshData,
  selected: ReadonlyArray<number>,
  force?: "vertex"
): SlidePlan | null {
  const sel = new Set(selected);
  if (sel.size === 0) return null;
  const adj = neighborMap(mesh);
  const outward = (v: number): number[] =>
    [...(adj.get(v) ?? [])].filter((w) => !sel.has(w)).sort((x, y) => x - y);

  let hasSelectedEdge = false;
  for (const v of sel) {
    for (const w of adj.get(v) ?? []) {
      if (sel.has(w)) {
        hasSelectedEdge = true;
        break;
      }
    }
    if (hasSelectedEdge) break;
  }

  if (!hasSelectedEdge || force === "vertex") {
    const candidates = new Map<number, number[]>();
    for (const v of [...sel].sort((x, y) => x - y)) {
      const c = outward(v);
      if (c.length > 0) candidates.set(v, c);
    }
    return candidates.size > 0 ? { mode: "vertex", verts: [], candidates } : null;
  }

  // Union-find over "slots" (vertex -> outward neighbour). Slots that border the same
  // faces along a selected edge lie on the same side of the loop.
  const slotId = new Map<string, number>();
  const slots: Array<{ v: number; w: number }> = [];
  for (const v of sel) {
    for (const w of outward(v)) {
      slotId.set(`${v}>${w}`, slots.length);
      slots.push({ v, w });
    }
  }
  if (slots.length === 0) return null;
  const parent = slots.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const union = (a: number | undefined, b: number | undefined) => {
    if (a === undefined || b === undefined) return;
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };
  for (const f of mesh.faces) {
    const n = f.verts.length;
    for (let i = 0; i < n; i++) {
      const u = f.verts[i];
      const v = f.verts[(i + 1) % n];
      if (!sel.has(u) || !sel.has(v)) continue;
      const nu = f.verts[(i + n - 1) % n];
      const nv = f.verts[(i + 2) % n];
      if (sel.has(nu) || sel.has(nv)) continue;
      union(slotId.get(`${u}>${nu}`), slotId.get(`${v}>${nv}`));
    }
  }

  const sizes = new Map<number, number>();
  for (let i = 0; i < slots.length; i++) {
    const r = find(i);
    sizes.set(r, (sizes.get(r) ?? 0) + 1);
  }
  const sides = [...sizes.entries()].sort((x, y) => y[1] - x[1] || x[0] - y[0]).slice(0, 2).map(([r]) => r);
  const verts: SlideVertex[] = [];
  for (const v of [...sel].sort((x, y) => x - y)) {
    let a: number | null = null;
    let b: number | null = null;
    for (const w of outward(v)) {
      const r = find(slotId.get(`${v}>${w}`) as number);
      if (r === sides[0] && a === null) a = w;
      else if (r === sides[1] && b === null) b = w;
    }
    if (a !== null || b !== null) verts.push({ v, a, b });
  }
  return verts.length > 0 ? { mode: "edge", verts, candidates: new Map() } : null;
}

/** Edge slide moves + amount for a factor in [-1, 1] (positive = side A). */
export function edgeSlideMoves(plan: SlidePlan, factor: number): { moves: SlideMove[]; amount: number } {
  const f = Math.max(-1, Math.min(1, factor));
  const moves: SlideMove[] = [];
  for (const sv of plan.verts) {
    const target = f >= 0 ? sv.a : sv.b;
    if (target !== null) moves.push({ v: sv.v, target });
  }
  return { moves, amount: Math.abs(f) };
}

/**
 * Moves each vertex `amount` (0..1) of the way toward its target, measured on the
 * unmodified `base` positions. The input mesh is not mutated.
 */
export function slideVertices(
  base: PolyMeshData,
  moves: ReadonlyArray<SlideMove>,
  amount: number
): PolyMeshData {
  const out = clonePolyMeshData(base);
  const t = Math.max(0, Math.min(1, amount));
  for (const m of moves) {
    const from = base.vertices[m.v];
    const to = base.vertices[m.target];
    if (!from || !to) continue;
    out.vertices[m.v] = [
      from[0] + (to[0] - from[0]) * t,
      from[1] + (to[1] - from[1]) * t,
      from[2] + (to[2] - from[2]) * t,
    ];
  }
  return out;
}

function unit(dx: number, dy: number): { x: number; y: number; len: number } | null {
  const len = Math.hypot(dx, dy);
  return len > 1e-6 ? { x: dx / len, y: dy / len, len } : null;
}

/**
 * Slide factor from the mouse: the pointer delta projected on the screen direction of
 * the reference vertex's slide edge, as a fraction of that edge's screen length.
 * Positive moves toward `aScreen`; with only `bScreen` the sign is flipped. Clamped to [-1, 1].
 */
export function slideFactorFromMouse(
  origin: Vec2,
  aScreen: Vec2 | null,
  bScreen: Vec2 | null,
  delta: Vec2
): number {
  const MIN_LEN = 12;
  const ua = aScreen ? unit(aScreen[0] - origin[0], aScreen[1] - origin[1]) : null;
  if (ua) return Math.max(-1, Math.min(1, (delta[0] * ua.x + delta[1] * ua.y) / Math.max(MIN_LEN, ua.len)));
  const ub = bScreen ? unit(bScreen[0] - origin[0], bScreen[1] - origin[1]) : null;
  if (ub) return Math.max(-1, Math.min(1, -(delta[0] * ub.x + delta[1] * ub.y) / Math.max(MIN_LEN, ub.len)));
  return 0;
}

/**
 * Vertex slide: index of the candidate whose screen direction best matches the pointer
 * delta, or -1 while the pointer has barely moved / no candidate projects.
 */
export function pickSlideNeighbor(
  origin: Vec2,
  candidates: ReadonlyArray<Vec2 | null>,
  delta: Vec2,
  minDeltaPx = 4
): number {
  const d = unit(delta[0], delta[1]);
  if (!d || d.len < minDeltaPx) return -1;
  let best = -1;
  let bestDot = -Infinity;
  candidates.forEach((c, i) => {
    if (!c) return;
    const u = unit(c[0] - origin[0], c[1] - origin[1]);
    if (!u) return;
    const dot = u.x * d.x + u.y * d.y;
    if (dot > bestDot) {
      bestDot = dot;
      best = i;
    }
  });
  return best;
}
