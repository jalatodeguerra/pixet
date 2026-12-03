import { collectUniqueEdges } from "./boxSelect.ts";
import {
  applyOpToWorldPoint,
  meshLocalToWorld,
  meshWorldToLocal,
  type MeshWorldSpace,
  type ResolvedModalOp,
} from "./modalTransform.ts";
import { clonePolyMeshData } from "./Model3DEngine.ts";
import type { PolyMeshData, Vec3 } from "./types.ts";

/**
 * Proportional editing (Blender's O): while grabbing / rotating / scaling the
 * selection, unselected vertices within a radius follow with a weight that
 * falls off with their distance to the nearest selected vertex.
 * Pure logic, React-free and three-free.
 */

export type FalloffKind = "smooth" | "sphere" | "root" | "sharp" | "linear" | "constant" | "random";

export const FALLOFF_ENTRIES: ReadonlyArray<{ id: FalloffKind; label: string }> = [
  { id: "smooth", label: "Smooth" },
  { id: "sphere", label: "Sphere" },
  { id: "root", label: "Root" },
  { id: "sharp", label: "Sharp" },
  { id: "linear", label: "Linear" },
  { id: "constant", label: "Constant" },
  { id: "random", label: "Random" },
];

export const DEFAULT_PROPORTIONAL_SIZE = 12;
export const MIN_PROPORTIONAL_SIZE = 0.5;
export const MAX_PROPORTIONAL_SIZE = 4096;
/** Blender scales the radius by 1.1 per wheel notch. */
export const PROPORTIONAL_WHEEL_STEP = 1.1;

export function falloffLabel(kind: FalloffKind): string {
  return FALLOFF_ENTRIES.find((e) => e.id === kind)?.label ?? "Smooth";
}

/** Radius after one wheel / PageUp (grow) or PageDown (shrink) step, clamped. */
export function stepProportionalSize(size: number, grow: boolean): number {
  const next = grow ? size * PROPORTIONAL_WHEEL_STEP : size / PROPORTIONAL_WHEEL_STEP;
  return Math.min(MAX_PROPORTIONAL_SIZE, Math.max(MIN_PROPORTIONAL_SIZE, Math.round(next * 1000) / 1000));
}

/** Deterministic 0..1 pseudo-random value for a vertex index (Random falloff). */
export function hashUnit(index: number): number {
  const s = Math.sin((index + 1) * 12.9898) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Weight (0..1) at distance `d` from the selection for a falloff of radius `radius`.
 * 1 at d = 0, 0 at d >= radius (Constant stays 1 inside the radius).
 */
export function falloffWeight(kind: FalloffKind, d: number, radius: number, seed = 0): number {
  if (!(radius > 0) || d > radius) return 0;
  const f = Math.min(1, Math.max(0, 1 - d / radius));
  switch (kind) {
    case "smooth":
      return f * f * (3 - 2 * f);
    case "sphere":
      return Math.sqrt(Math.max(0, 2 * f - f * f));
    case "root":
      return Math.sqrt(f);
    case "sharp":
      return f * f;
    case "linear":
      return f;
    case "constant":
      return 1;
    case "random":
      return f * hashUnit(seed);
  }
}

export interface ProportionalInput {
  mesh: PolyMeshData;
  /** Vertex positions in one common space (e.g. world * ppu), indexed like `mesh.vertices`. */
  positions: ReadonlyArray<Vec3>;
  selected: ReadonlyArray<number>;
  radius: number;
  falloff: FalloffKind;
  /** Geodesic distance along edges instead of straight-line distance. */
  connected: boolean;
}

/** Min-heap of [distance, vertex] pairs for Dijkstra. */
class MinHeap {
  private d: number[] = [];
  private v: number[] = [];
  get size(): number {
    return this.d.length;
  }
  push(dist: number, vert: number): void {
    let i = this.d.length;
    this.d.push(dist);
    this.v.push(vert);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.d[p] <= this.d[i]) break;
      this.swap(i, p);
      i = p;
    }
  }
  pop(): [number, number] {
    const top: [number, number] = [this.d[0], this.v[0]];
    const ld = this.d.pop() as number;
    const lv = this.v.pop() as number;
    if (this.d.length > 0) {
      this.d[0] = ld;
      this.v[0] = lv;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < this.d.length && this.d[l] < this.d[m]) m = l;
        if (r < this.d.length && this.d[r] < this.d[m]) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return top;
  }
  private swap(a: number, b: number): void {
    [this.d[a], this.d[b]] = [this.d[b], this.d[a]];
    [this.v[a], this.v[b]] = [this.v[b], this.v[a]];
  }
}

/** Distance from every used vertex to the nearest selected vertex (only those within `radius`). */
export function selectionDistances(input: ProportionalInput): Map<number, number> {
  const { mesh, positions, radius } = input;
  const selected = new Set(input.selected);
  const out = new Map<number, number>();
  if (selected.size === 0) return out;

  if (input.connected) {
    const adj = new Map<number, number[]>();
    for (const [a, b] of collectUniqueEdges(mesh)) {
      if (!adj.has(a)) adj.set(a, []);
      if (!adj.has(b)) adj.set(b, []);
      (adj.get(a) as number[]).push(b);
      (adj.get(b) as number[]).push(a);
    }
    const heap = new MinHeap();
    const best = new Map<number, number>();
    for (const s of selected) {
      best.set(s, 0);
      heap.push(0, s);
    }
    while (heap.size > 0) {
      const [d, v] = heap.pop();
      if (d > (best.get(v) ?? Infinity)) continue;
      out.set(v, d);
      const pv = positions[v];
      if (!pv) continue;
      for (const n of adj.get(v) ?? []) {
        const pn = positions[n];
        if (!pn) continue;
        const nd = d + Math.hypot(pn[0] - pv[0], pn[1] - pv[1], pn[2] - pv[2]);
        if (nd > radius || nd >= (best.get(n) ?? Infinity)) continue;
        best.set(n, nd);
        heap.push(nd, n);
      }
    }
    return out;
  }

  const used = new Set<number>();
  for (const f of mesh.faces) for (const v of f.verts) used.add(v);
  const sel = [...selected].map((i) => positions[i]).filter(Boolean);
  for (const v of used) {
    const p = positions[v];
    if (!p) continue;
    let best = Infinity;
    for (const s of sel) {
      const d = Math.hypot(p[0] - s[0], p[1] - s[1], p[2] - s[2]);
      if (d < best) best = d;
    }
    if (best <= radius) out.set(v, best);
  }
  return out;
}

/**
 * Weights of the unselected vertices that the proportional edit moves (weight > 0).
 * Selected vertices are not in the map: they always get the full operation.
 */
export function proportionalWeights(input: ProportionalInput): Map<number, number> {
  const selected = new Set(input.selected);
  const weights = new Map<number, number>();
  for (const [v, d] of selectionDistances(input)) {
    if (selected.has(v)) continue;
    const w = falloffWeight(input.falloff, d, input.radius, v);
    if (w > 1e-6) weights.set(v, w);
  }
  return weights;
}

/** The same operation at a fraction `w` of its strength (grab distance, rotate angle, scale factor delta). */
export function weightedOp(op: ResolvedModalOp, w: number): ResolvedModalOp {
  if (op.kind === "grab") {
    return {
      kind: "grab",
      translation: [op.translation[0] * w, op.translation[1] * w, op.translation[2] * w],
      valuePx: op.valuePx * w,
    };
  }
  if (op.kind === "rotate") return { kind: "rotate", axis: op.axis, angleRad: op.angleRad * w };
  return { kind: "scale", axis: op.axis, planeNormal: op.planeNormal, factor: 1 + (op.factor - 1) * w };
}

function clean(n: number): number {
  const r = Math.round(n * 1e5) / 1e5;
  return r === 0 ? 0 : r;
}

/**
 * Applies an operation to the selected vertices at full strength and to the
 * weighted vertices at `weight` strength. The input mesh is not mutated.
 */
export function transformMeshVerticesProportional(
  mesh: PolyMeshData,
  selected: ReadonlyArray<number>,
  weights: ReadonlyMap<number, number>,
  space: MeshWorldSpace,
  op: ResolvedModalOp,
  pivotWorld: Vec3
): PolyMeshData {
  const out = clonePolyMeshData(mesh);
  const move = (vi: number, o: ResolvedModalOp) => {
    const v = out.vertices[vi];
    if (!v) return;
    const w = meshLocalToWorld(space, v);
    const l = meshWorldToLocal(space, applyOpToWorldPoint(o, pivotWorld, w));
    out.vertices[vi] = [clean(l[0]), clean(l[1]), clean(l[2])];
  };
  for (const vi of selected) move(vi, op);
  for (const [vi, w] of weights) move(vi, weightedOp(op, w));
  return out;
}

export interface ObjectProportionalNode {
  id: string;
  parentId?: string | null;
  locked?: boolean;
  /** Origin in one common space (e.g. world * ppu). */
  position: Vec3;
}

/**
 * Object Mode proportional editing: weights (0..1, > 0 only) for the unselected nodes whose origin is
 * within `radius` of a selected node's origin. Locked nodes are skipped, and so is any node that
 * already moves with a transformed ancestor (a selected node or another weighted node).
 */
export function objectProportionalWeights(input: {
  nodes: ReadonlyArray<ObjectProportionalNode>;
  selected: ReadonlySet<string>;
  radius: number;
  falloff: FalloffKind;
}): Map<string, number> {
  const byId = new Map(input.nodes.map((n) => [n.id, n]));
  const sources = input.nodes.filter((n) => input.selected.has(n.id) && !n.locked);
  const out = new Map<string, number>();
  if (sources.length === 0 || !(input.radius > 0)) return out;
  const ancestors = (n: ObjectProportionalNode): ObjectProportionalNode[] => {
    const list: ObjectProportionalNode[] = [];
    const seen = new Set<string>([n.id]);
    let p = n.parentId ? byId.get(n.parentId) : undefined;
    while (p && !seen.has(p.id)) {
      seen.add(p.id);
      list.push(p);
      p = p.parentId ? byId.get(p.parentId) : undefined;
    }
    return list;
  };
  input.nodes.forEach((n, index) => {
    if (input.selected.has(n.id) || n.locked) return;
    let d = Infinity;
    for (const s of sources) {
      d = Math.min(d, Math.hypot(n.position[0] - s.position[0], n.position[1] - s.position[1], n.position[2] - s.position[2]));
    }
    const w = falloffWeight(input.falloff, d, input.radius, index);
    if (w > 1e-6) out.set(n.id, w);
  });
  // Drop nodes that already follow a selected or weighted ancestor (would be transformed twice).
  for (const id of [...out.keys()]) {
    const node = byId.get(id);
    if (node && ancestors(node).some((a) => input.selected.has(a.id) || out.has(a.id))) out.delete(id);
  }
  return out;
}
