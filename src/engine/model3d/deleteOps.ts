import { clonePolyMeshData } from "./Model3DEngine.ts";
import { collectUniqueEdges, edgeKey } from "./boxSelect.ts";
import { setLooseEdges } from "./looseEdges.ts";
import { compactUnusedVertices, deleteSelectedElements, isolatedVertexSet } from "./meshOps.ts";
import type { ElementSelection } from "./meshSelect.ts";
import { orderedSelectionVertices } from "./selectionGroups.ts";
import type { PolyMeshData, SelectionGranularity } from "./types.ts";

/**
 * The X delete menu: Vertices, Edges, Faces and Only Faces act on the selection whatever the
 * select mode is (the selection is converted first), like Blender's Delete menu.
 */

export type DeleteKind = "vertices" | "edges" | "faces" | "onlyFaces";

export const DELETE_KIND_LABELS: Record<DeleteKind, string> = {
  vertices: "Vertices",
  edges: "Edges",
  faces: "Faces",
  onlyFaces: "Only Faces",
};

type EditGranularity = Exclude<SelectionGranularity, "object">;

/** Faces whose every corner is selected (face mode: the selected faces). */
function selectedFaceIds(mesh: PolyMeshData, gran: EditGranularity, sel: ElementSelection): string[] {
  if (gran === "face") return sel.faces.filter((id) => mesh.faces.some((f) => f.id === id));
  const verts = new Set(orderedSelectionVertices(mesh, gran, sel));
  if (gran === "edge") {
    const picked = new Set(sel.edges.map(([a, b]) => edgeKey(a, b)));
    return mesh.faces
      .filter((f) => f.verts.every((_, i) => picked.has(edgeKey(f.verts[i], f.verts[(i + 1) % f.verts.length]))))
      .map((f) => f.id);
  }
  return mesh.faces.filter((f) => f.verts.every((v) => verts.has(v))).map((f) => f.id);
}

/** Edges implied by the selection (vertex mode: edges with both ends selected; face mode: face edges). */
function selectedEdgeList(mesh: PolyMeshData, gran: EditGranularity, sel: ElementSelection): Array<[number, number]> {
  if (gran === "edge") return sel.edges.map(([a, b]): [number, number] => (a < b ? [a, b] : [b, a]));
  if (gran === "face") {
    const picked = new Set(sel.faces);
    const seen = new Set<string>();
    const out: Array<[number, number]> = [];
    for (const f of mesh.faces) {
      if (!picked.has(f.id)) continue;
      const n = f.verts.length;
      for (let i = 0; i < n; i++) {
        const a = f.verts[i];
        const b = f.verts[(i + 1) % n];
        const k = edgeKey(a, b);
        if (!seen.has(k)) {
          seen.add(k);
          out.push(a < b ? [a, b] : [b, a]);
        }
      }
    }
    return out;
  }
  const verts = new Set(sel.vertices);
  return collectUniqueEdges(mesh).filter(([a, b]) => verts.has(a) && verts.has(b));
}

export interface DeleteResult {
  mesh: PolyMeshData;
  deletedFaceCount: number;
}

export function deleteByKind(
  mesh: PolyMeshData,
  kind: DeleteKind,
  gran: EditGranularity,
  sel: ElementSelection
): DeleteResult {
  if (kind === "vertices") {
    const verts = orderedSelectionVertices(mesh, gran, sel);
    return deleteSelectedElements(mesh, "vertex", verts, [], []);
  }
  if (kind === "edges") {
    return deleteSelectedElements(mesh, "edge", [], selectedEdgeList(mesh, gran, sel), []);
  }
  const ids = selectedFaceIds(mesh, gran, sel);
  if (kind === "faces") return deleteSelectedElements(mesh, "face", [], [], ids);
  // Only Faces: keep the vertices and turn the edges no other face uses into wire edges.
  const out = clonePolyMeshData(mesh);
  const doomed = new Set(ids);
  const before = out.faces.length;
  const remaining = out.faces.filter((f) => !doomed.has(f.id));
  const stillUsed = new Set<string>();
  for (const f of remaining) {
    const n = f.verts.length;
    for (let i = 0; i < n; i++) stillUsed.add(edgeKey(f.verts[i], f.verts[(i + 1) % n]));
  }
  const wires: Array<[number, number]> = [...(out.edges ?? [])];
  for (const f of out.faces) {
    if (!doomed.has(f.id)) continue;
    const n = f.verts.length;
    for (let i = 0; i < n; i++) {
      const a = f.verts[i];
      const b = f.verts[(i + 1) % n];
      if (a !== b && !stillUsed.has(edgeKey(a, b))) wires.push(a < b ? [a, b] : [b, a]);
    }
  }
  out.faces = remaining;
  setLooseEdges(out, wires);
  return {
    mesh: compactUnusedVertices(out, isolatedVertexSet(mesh)),
    deletedFaceCount: before - remaining.length,
  };
}
