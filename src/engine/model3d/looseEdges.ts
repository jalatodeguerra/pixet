import type { PolyMeshData } from "./types.ts";

/**
 * Loose (wire) edges: `PolyMeshData.edges` holds edges that no face uses, as `[lo, hi]` vertex
 * pairs. They come from vertex extrusion / extrude-to-cursor and render like regular edges.
 */

export type LooseEdge = [number, number];

export function looseEdgeKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

/** Normalizes to `[lo, hi]`, drops degenerate/out-of-range/duplicate entries. */
export function normalizeLooseEdges(
  edges: ReadonlyArray<readonly [number, number]> | undefined,
  vertexCount: number
): LooseEdge[] {
  const out: LooseEdge[] = [];
  if (!edges) return out;
  const seen = new Set<string>();
  for (const e of edges) {
    if (!e) continue;
    const a = e[0];
    const b = e[1];
    if (!Number.isInteger(a) || !Number.isInteger(b)) continue;
    if (a === b || a < 0 || b < 0 || a >= vertexCount || b >= vertexCount) continue;
    const k = looseEdgeKey(a, b);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(a < b ? [a, b] : [b, a]);
  }
  return out;
}

/** Edge keys used by faces. */
export function faceEdgeKeySet(mesh: Pick<PolyMeshData, "faces">): Set<string> {
  const keys = new Set<string>();
  for (const f of mesh.faces) {
    const n = f.verts.length;
    for (let i = 0; i < n; i++) {
      const a = f.verts[i];
      const b = f.verts[(i + 1) % n];
      if (a !== b) keys.add(looseEdgeKey(a, b));
    }
  }
  return keys;
}

/**
 * Sets `mesh.edges` to the normalized list minus any edge that a face now covers; removes the
 * field when empty so meshes without wires stay byte-identical to older files.
 */
export function setLooseEdges(
  mesh: PolyMeshData,
  edges: ReadonlyArray<readonly [number, number]> | undefined
): void {
  const faceKeys = faceEdgeKeySet(mesh);
  const next = normalizeLooseEdges(edges, mesh.vertices.length).filter(
    ([a, b]) => !faceKeys.has(looseEdgeKey(a, b))
  );
  if (next.length > 0) mesh.edges = next;
  else delete mesh.edges;
}

/** Drops loose edges now covered by faces (call after adding faces). */
export function pruneLooseEdges(mesh: PolyMeshData): void {
  if (mesh.edges) setLooseEdges(mesh, mesh.edges);
}

/** Vertex indices touched by loose edges. */
export function looseEdgeVertexSet(mesh: Pick<PolyMeshData, "edges">): Set<number> {
  const s = new Set<number>();
  for (const [a, b] of mesh.edges ?? []) {
    s.add(a);
    s.add(b);
  }
  return s;
}
