import { collectAffectedVertexIndices, computeFaceCentroid } from "./meshOps.ts";
import type { ElementSelection } from "./meshSelect.ts";
import type { PolyMeshData, SelectionGranularity, Vec3 } from "./types.ts";

/**
 * Pure helpers that group an Edit Mode selection: selection-ordered vertices (Merge At First /
 * At Last), connected islands (Merge Collapse, Individual Origins) and the active element.
 */

type EditGranularity = Exclude<SelectionGranularity, "object">;

/** The selection's vertices in selection order, without duplicates. */
export function orderedSelectionVertices(
  mesh: PolyMeshData,
  gran: EditGranularity,
  sel: ElementSelection
): number[] {
  const max = mesh.vertices.length;
  const seen = new Set<number>();
  const out: number[] = [];
  const add = (v: number) => {
    if (v >= 0 && v < max && !seen.has(v)) {
      seen.add(v);
      out.push(v);
    }
  };
  if (gran === "vertex") for (const v of sel.vertices) add(v);
  else if (gran === "edge") {
    for (const [a, b] of sel.edges) {
      add(a);
      add(b);
    }
  } else {
    const byId = new Map(mesh.faces.map((f) => [f.id, f] as const));
    for (const id of sel.faces) for (const v of byId.get(id)?.verts ?? []) add(v);
  }
  return out;
}

/**
 * Connected islands of the selection as vertex lists. Vertex mode: selected vertices joined by a
 * mesh edge; edge mode: vertices joined by selected edges; face mode: vertices that share a
 * selected face (faces touching at a corner are one island). Isolated vertices are their own island.
 */
export function selectionIslands(
  mesh: PolyMeshData,
  gran: EditGranularity,
  sel: ElementSelection
): number[][] {
  const verts = orderedSelectionVertices(mesh, gran, sel);
  if (verts.length === 0) return [];
  const inSel = new Set(verts);
  const parent = new Map<number, number>();
  for (const v of verts) parent.set(v, v);
  const find = (x: number): number => {
    let cur = x;
    while (parent.get(cur) !== cur) {
      const p = parent.get(cur) as number;
      parent.set(cur, parent.get(p) as number);
      cur = parent.get(cur) as number;
    }
    return cur;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(Math.max(ra, rb), Math.min(ra, rb));
  };
  if (gran === "vertex") {
    for (const f of mesh.faces) {
      const n = f.verts.length;
      for (let i = 0; i < n; i++) {
        const a = f.verts[i];
        const b = f.verts[(i + 1) % n];
        if (inSel.has(a) && inSel.has(b)) union(a, b);
      }
    }
    for (const [a, b] of mesh.edges ?? []) if (inSel.has(a) && inSel.has(b)) union(a, b);
  } else if (gran === "edge") {
    for (const [a, b] of sel.edges) if (inSel.has(a) && inSel.has(b)) union(a, b);
  } else {
    const byId = new Map(mesh.faces.map((f) => [f.id, f] as const));
    for (const id of sel.faces) {
      const f = byId.get(id);
      if (!f) continue;
      for (let i = 1; i < f.verts.length; i++) union(f.verts[0], f.verts[i]);
    }
  }
  const groups = new Map<number, number[]>();
  for (const v of verts) {
    const r = find(v);
    const list = groups.get(r);
    if (list) list.push(v);
    else groups.set(r, [v]);
  }
  return [...groups.values()];
}

/** The most recently selected element's center (Active Element pivot), or null. */
export function activeElementPoint(
  mesh: PolyMeshData,
  gran: EditGranularity,
  sel: ElementSelection
): Vec3 | null {
  if (gran === "vertex") {
    const v = sel.vertices[sel.vertices.length - 1];
    return v === undefined ? null : (mesh.vertices[v] ?? null);
  }
  if (gran === "edge") {
    const e = sel.edges[sel.edges.length - 1];
    if (!e) return null;
    const a = mesh.vertices[e[0]];
    const b = mesh.vertices[e[1]];
    return a && b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2] : null;
  }
  const id = sel.faces[sel.faces.length - 1];
  const f = id === undefined ? undefined : mesh.faces.find((x) => x.id === id);
  return f ? computeFaceCentroid(mesh.vertices, f) : null;
}

export type PivotPointMode = "median" | "individual" | "active" | "bbox";

export const PIVOT_POINT_ENTRIES: ReadonlyArray<{ id: PivotPointMode; label: string }> = [
  { id: "median", label: "Median Point" },
  { id: "individual", label: "Individual Origins" },
  { id: "active", label: "Active Element" },
  { id: "bbox", label: "Bounding Box Center" },
];

export function pivotPointLabel(mode: PivotPointMode): string {
  return PIVOT_POINT_ENTRIES.find((e) => e.id === mode)?.label ?? "Median Point";
}

/**
 * Pivot for a set of points: the mean (Median, and Individual Origins when a single pivot is
 * needed), the active point (falls back to the median), or the bounding box center.
 */
export function pivotOfPoints(mode: PivotPointMode, points: ReadonlyArray<Vec3>, active: Vec3 | null): Vec3 | null {
  if (points.length === 0) return active;
  if (mode === "active" && active) return active;
  if (mode === "bbox") {
    const min: Vec3 = [Infinity, Infinity, Infinity];
    const max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const p of points) {
      for (let i = 0; i < 3; i++) {
        if (p[i] < min[i]) min[i] = p[i];
        if (p[i] > max[i]) max[i] = p[i];
      }
    }
    return [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  }
  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (const p of points) {
    sx += p[0];
    sy += p[1];
    sz += p[2];
  }
  return [sx / points.length, sy / points.length, sz / points.length];
}

/** Vertices affected by a selection, for callers that only need the unordered set. */
export function selectionVertexSet(
  mesh: PolyMeshData,
  gran: EditGranularity,
  sel: ElementSelection
): number[] {
  return collectAffectedVertexIndices(mesh, gran, sel.vertices, sel.edges, sel.faces);
}
