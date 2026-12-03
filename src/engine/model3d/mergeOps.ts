import { clonePolyMeshData } from "./Model3DEngine.ts";
import {
  compactUnusedVertices,
  isolatedVertexSet,
  remapFacesAfterVertexMerge,
  remapLooseEdges,
  weldVerticesByDistance,
} from "./meshOps.ts";
import type { ElementSelection } from "./meshSelect.ts";
import { orderedSelectionVertices, selectionIslands } from "./selectionGroups.ts";
import type { PolyMeshData, SelectionGranularity, Vec3 } from "./types.ts";

/**
 * The M merge menu: At Center, At First, At Last, Collapse (each connected island to its own
 * center) and By Distance (remove doubles), all acting on the selection.
 */

export type MergeKind = "center" | "first" | "last" | "collapse";

export const MERGE_KIND_LABELS: Record<MergeKind, string> = {
  center: "At Center",
  first: "At First",
  last: "At Last",
  collapse: "Collapse",
};

type EditGranularity = Exclude<SelectionGranularity, "object">;

function clean(n: number): number {
  const r = Math.round(n * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
}

function centroid(mesh: PolyMeshData, verts: ReadonlyArray<number>): Vec3 {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const v of verts) {
    x += mesh.vertices[v][0];
    y += mesh.vertices[v][1];
    z += mesh.vertices[v][2];
  }
  return [clean(x / verts.length), clean(y / verts.length), clean(z / verts.length)];
}

export interface MergeGroup {
  verts: number[];
  position: Vec3;
}

export interface MergeGroupsResult {
  mesh: PolyMeshData;
  /** The surviving vertex of each group (in the new numbering), -1 when it vanished. */
  merged: number[];
  /** Old vertex index -> new vertex index. */
  vertexMap: Map<number, number>;
}

/** Merges each group of vertices into one vertex at `position` (faces collapse / drop as needed). */
export function mergeVertexGroups(mesh: PolyMeshData, groups: ReadonlyArray<MergeGroup>): MergeGroupsResult {
  const out = clonePolyMeshData(mesh);
  const remap = out.vertices.map((_, i) => i);
  const roots: number[] = [];
  const isolated = isolatedVertexSet(out);
  for (const g of groups) {
    const verts = [...new Set(g.verts.filter((v) => v >= 0 && v < out.vertices.length))];
    if (verts.length === 0) {
      roots.push(-1);
      continue;
    }
    const root = verts[0];
    out.vertices[root] = [clean(g.position[0]), clean(g.position[1]), clean(g.position[2])];
    for (const v of verts) remap[v] = root;
    roots.push(root);
  }
  out.faces = remapFacesAfterVertexMerge(out.faces, remap, true);
  remapLooseEdges(out, remap);
  const keep = new Set<number>();
  for (const v of isolated) keep.add(remap[v]);
  for (const r of roots) if (r >= 0) keep.add(r);
  const compactMap = new Map<number, number>();
  const compacted = compactUnusedVertices(out, keep, compactMap);
  const vertexMap = new Map<number, number>();
  for (let i = 0; i < remap.length; i++) {
    const to = compactMap.get(remap[i]);
    if (to !== undefined) vertexMap.set(i, to);
  }
  return { mesh: compacted, merged: roots.map((r) => (r < 0 ? -1 : (compactMap.get(r) ?? -1))), vertexMap };
}

export interface MergeSelectionResult extends MergeGroupsResult {
  /** Vertices that were merged away (selected count minus survivors). */
  mergedCount: number;
}

/** Merge At Center / At First / At Last / Collapse on the current selection. */
export function mergeSelection(
  mesh: PolyMeshData,
  kind: MergeKind,
  gran: EditGranularity,
  sel: ElementSelection
): MergeSelectionResult | null {
  const ordered = orderedSelectionVertices(mesh, gran, sel);
  if (ordered.length < 2) return null;
  let groups: MergeGroup[];
  if (kind === "collapse") {
    groups = selectionIslands(mesh, gran, sel)
      .filter((g) => g.length >= 2)
      .map((g) => ({ verts: g, position: centroid(mesh, g) }));
  } else if (kind === "center") {
    groups = [{ verts: ordered, position: centroid(mesh, ordered) }];
  } else {
    const target = kind === "first" ? ordered[0] : ordered[ordered.length - 1];
    groups = [{ verts: ordered, position: mesh.vertices[target] }];
  }
  if (groups.length === 0) return null;
  const res = mergeVertexGroups(mesh, groups);
  const mergedAway = groups.reduce((n, g) => n + new Set(g.verts).size - 1, 0);
  return { ...res, mergedCount: mergedAway };
}

export interface MergeByDistanceResult {
  mesh: PolyMeshData;
  weldedCount: number;
  /** The selection's vertices in the new numbering (deduplicated). */
  vertices: number[];
}

/** Merge By Distance: welds vertices closer than `distancePx`; only the selection, or the whole mesh when empty. */
export function mergeByDistance(
  mesh: PolyMeshData,
  gran: EditGranularity,
  sel: ElementSelection,
  distancePx: number
): MergeByDistanceResult {
  const picked = orderedSelectionVertices(mesh, gran, sel);
  const res = weldVerticesByDistance(mesh, Math.max(0, distancePx), picked.length > 0 ? new Set(picked) : undefined);
  const seen = new Set<number>();
  const vertices: number[] = [];
  for (const v of picked) {
    const to = res.vertexMap.get(v);
    if (to !== undefined && !seen.has(to)) {
      seen.add(to);
      vertices.push(to);
    }
  }
  return { mesh: res.mesh, weldedCount: res.weldedCount, vertices };
}
