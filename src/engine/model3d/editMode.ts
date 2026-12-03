import { pixelEngine } from "../document/PixelEngine.ts";
import { useEditorStore } from "../../store/editorStore.ts";
import { collectUniqueEdges, invertSelection } from "./boxSelect.ts";
import { deleteByKind, DELETE_KIND_LABELS, type DeleteKind } from "./deleteOps.ts";
import { dissolveEdges, dissolveFaces, dissolveVertices, type DissolveResult } from "./dissolve.ts";
import {
  applyLastOperation,
  MERGE_BY_DISTANCE_DEFAULT,
  recordLastOperation,
  SPIN_DEFAULTS,
  TRIS_TO_QUADS_PARAMS,
} from "./lastOperation.ts";
import { mergeSelection, MERGE_KIND_LABELS, type MergeKind } from "./mergeOps.ts";
import { setFacesSmooth } from "./normalOps.ts";
import { orderedSelectionVertices } from "./selectionGroups.ts";
import { facesFromSelection, selectFacesBySides, triangulateFaces } from "./quadOps.ts";
import { loopCutEdges } from "./loopCut.ts";
import { mutateModel3D } from "./model3dActions.ts";
import {
  convertNodeCuboidToMesh,
  deleteSelectedElements,
  fillOrBridgeSelection,
  flipFaceNormals,
  joinMeshNodes,
  recalculateOutwardNormals,
  separateSelectedFaces,
  subdivideFacesOrLoopCut,
} from "./meshOps.ts";
import {
  APPLY_TRANSFORM_LABELS,
  applyTransforms,
  SET_ORIGIN_LABELS,
  setOriginForNodes,
  type ApplyTransformKind,
  type SetOriginKind,
} from "./objectOps.ts";
import {
  boundaryLoopEdges,
  duplicateSelectedGeometry,
  facesToHide,
  growSelection,
  nonManifoldElements,
  selectLinked,
  shrinkSelection,
  visibleVertexSet,
  withoutHiddenFaces,
  type ElementSelection,
} from "./meshSelect.ts";
import { DEFAULT_MODEL3D_MATERIAL_ID } from "./Model3DEngine.ts";
import { catmullClark } from "./subsurf.ts";
import type { ModelNode, PolyMeshData, SelectionGranularity } from "./types.ts";

/**
 * Object Mode / Edit Mode state and the non-modal Edit Mode operators.
 *
 * Edit Mode is "selectionGranularity is vertex, edge or face"; Object Mode is
 * "object". The last used edit granularity is remembered so Tab returns to it.
 */

export type EditGranularity = Exclude<SelectionGranularity, "object">;

let lastEditGranularity: EditGranularity = "vertex";

export function getLastEditGranularity(): EditGranularity {
  return lastEditGranularity;
}

export function isEditMode(): boolean {
  return pixelEngine.model3d.selectionGranularity !== "object";
}

function say(message: string): void {
  useEditorStore.getState().setStatusMessage(message);
}

function activeNode(): ModelNode | undefined {
  const eng = pixelEngine.model3d;
  return eng.activeNodeId ? eng.getNode(eng.activeNodeId) : undefined;
}

/** The active unlocked mesh node, or null (with a status message explaining why). */
export function requireEditableMesh(): (ModelNode & { mesh: PolyMeshData }) | null {
  const node = activeNode();
  if (!node) {
    say("Select a mesh node first");
    return null;
  }
  if (node.locked) {
    say(`"${node.name}" is locked`);
    return null;
  }
  if (node.kind !== "mesh" || !node.mesh) {
    say("The active node is not a mesh — press Tab to leave Edit Mode, then Tab again to convert it");
    return null;
  }
  return node as ModelNode & { mesh: PolyMeshData };
}

/**
 * Enters Edit Mode for the active node at `granularity` (default: the last one
 * used). Cuboids are converted to meshes in one undo step. Returns false (with a
 * status message) when there is nothing editable.
 */
export function enterEditMode(granularity?: EditGranularity): boolean {
  const eng = pixelEngine.model3d;
  const target = granularity ?? lastEditGranularity;
  const node = activeNode();
  if (!node) {
    say("Select a mesh or cuboid node to enter Edit Mode");
    return false;
  }
  if (node.kind === "group") {
    say("Groups have no geometry — select a mesh or cuboid to enter Edit Mode");
    return false;
  }
  if (node.locked) {
    say(`"${node.name}" is locked — unlock it to enter Edit Mode`);
    return false;
  }
  if (node.kind === "cuboid") {
    mutateModel3D("Convert to Mesh for Edit Mode", (m) => {
      const n = m.getNode(node.id);
      if (!n) return;
      const idx = m.nodes.findIndex((x) => x.id === n.id);
      if (idx >= 0) m.nodes[idx] = convertNodeCuboidToMesh(n);
      m.setSelectionGranularity(target);
    });
    lastEditGranularity = target;
    say(`Converted "${node.name}" to a mesh for Edit Mode — Ctrl+Z undoes it`);
    return true;
  }
  eng.setSelectionGranularity(target);
  lastEditGranularity = target;
  // A lone Single Vertex starts selected (like Blender's add-vertex), so E / Ctrl+Right-click extend it.
  if (
    node.mesh &&
    node.mesh.faces.length === 0 &&
    node.mesh.vertices.length === 1 &&
    (eng.selectedVertices[node.id]?.length ?? 0) === 0
  ) {
    eng.selectedVertices[node.id] = [0];
  }
  useEditorStore.getState().bumpModel3DVersion();
  return true;
}

export function exitEditMode(): void {
  const eng = pixelEngine.model3d;
  if (eng.selectionGranularity !== "object") {
    lastEditGranularity = eng.selectionGranularity;
  }
  eng.setSelectionGranularity("object");
  useEditorStore.getState().bumpModel3DVersion();
}

/** Tab: Object Mode <-> Edit Mode for the active node. */
export function toggleEditMode(): void {
  if (isEditMode()) exitEditMode();
  else enterEditMode();
}

/** 1 / 2 / 3 (and the rail buttons): switch granularity, entering Edit Mode if needed. */
export function setEditGranularity(granularity: EditGranularity): void {
  const eng = pixelEngine.model3d;
  if (eng.selectionGranularity === "object") {
    enterEditMode(granularity);
    return;
  }
  eng.setSelectionGranularity(granularity);
  lastEditGranularity = granularity;
  useEditorStore.getState().bumpModel3DVersion();
}

/** Short selection summary for the viewport header, e.g. "3 verts". */
export function describeSelectionCount(): string {
  const eng = pixelEngine.model3d;
  const gran = eng.selectionGranularity;
  const id = eng.activeNodeId;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  if (gran === "object") {
    return plural(eng.selectedNodeIds.length, "node", "nodes");
  }
  if (!id) return plural(0, gran === "vertex" ? "vert" : gran, gran === "vertex" ? "verts" : `${gran}s`);
  if (gran === "vertex") {
    return plural(eng.selectedVertices[id]?.length ?? 0, "vert", "verts");
  }
  if (gran === "edge") {
    return plural(eng.selectedEdges[id]?.length ?? 0, "edge", "edges");
  }
  return plural(eng.selectedFaces[id]?.length ?? 0, "face", "faces");
}

/** The node's mesh without Edit Mode hidden faces (what is drawn, picked and selected). */
export function visibleMesh(node: { id: string; mesh?: PolyMeshData }): PolyMeshData {
  const mesh = node.mesh ?? { vertices: [], faces: [] };
  return withoutHiddenFaces(mesh, pixelEngine.model3d.hiddenFaces[node.id]);
}

function currentSelection(nodeId: string): ElementSelection {
  const eng = pixelEngine.model3d;
  return {
    vertices: [...(eng.selectedVertices[nodeId] ?? [])],
    edges: (eng.selectedEdges[nodeId] ?? []).map(([a, b]): [number, number] => [a, b]),
    faces: [...(eng.selectedFaces[nodeId] ?? [])],
  };
}

function writeSelection(nodeId: string, sel: ElementSelection): void {
  const eng = pixelEngine.model3d;
  eng.selectedVertices[nodeId] = sel.vertices;
  eng.selectedEdges[nodeId] = sel.edges;
  eng.selectedFaces[nodeId] = sel.faces;
}

function editGranularityOrNull(): EditGranularity | null {
  const g = pixelEngine.model3d.selectionGranularity;
  return g === "object" ? null : g;
}

function bump(): void {
  useEditorStore.getState().bumpModel3DVersion();
}

function usedVertexIndices(mesh: PolyMeshData, full: PolyMeshData = mesh): number[] {
  return Array.from(visibleVertexSet(full, mesh)).sort((a, b) => a - b);
}

function edgeKeyOf(e: readonly [number, number]): string {
  return `${e[0]}:${e[1]}`;
}

/** A: select every element of the active granularity (Object Mode: every node). */
export function selectAllElements(): void {
  const eng = pixelEngine.model3d;
  const gran = eng.selectionGranularity;
  if (gran === "object") {
    const ids = eng.nodes.filter((n) => n.visible).map((n) => n.id);
    eng.selectNodes(ids, eng.activeNodeId ?? ids[ids.length - 1] ?? null);
    bump();
    return;
  }
  const node = requireEditableMesh();
  if (!node) return;
  const mesh = visibleMesh(node);
  if (gran === "vertex") eng.selectedVertices[node.id] = usedVertexIndices(mesh, node.mesh);
  else if (gran === "edge") eng.selectedEdges[node.id] = collectUniqueEdges(mesh);
  else eng.selectedFaces[node.id] = mesh.faces.map((f) => f.id);
  bump();
}

/** Alt+A: deselect everything of the active granularity (Object Mode: every node). */
export function deselectAllElements(): void {
  const eng = pixelEngine.model3d;
  const gran = eng.selectionGranularity;
  if (gran === "object") {
    eng.clearSelection();
    bump();
    return;
  }
  const id = eng.activeNodeId;
  if (!id) return;
  if (gran === "vertex") eng.selectedVertices[id] = [];
  else if (gran === "edge") eng.selectedEdges[id] = [];
  else eng.selectedFaces[id] = [];
  bump();
}

/** Ctrl+I: invert the selection of the active granularity. */
export function invertElementSelection(): void {
  const eng = pixelEngine.model3d;
  const gran = eng.selectionGranularity;
  if (gran === "object") {
    const all = eng.nodes.filter((n) => n.visible).map((n) => n.id);
    const next = invertSelection(all, eng.selectedNodeIds);
    eng.selectNodes(next, next[next.length - 1] ?? null);
    bump();
    return;
  }
  const node = requireEditableMesh();
  if (!node) return;
  const mesh = visibleMesh(node);
  if (gran === "vertex") {
    eng.selectedVertices[node.id] = invertSelection(
      usedVertexIndices(mesh, node.mesh),
      eng.selectedVertices[node.id] ?? []
    );
  } else if (gran === "edge") {
    eng.selectedEdges[node.id] = invertSelection(
      collectUniqueEdges(mesh),
      eng.selectedEdges[node.id] ?? [],
      edgeKeyOf
    );
  } else {
    eng.selectedFaces[node.id] = invertSelection(
      mesh.faces.map((f) => f.id),
      eng.selectedFaces[node.id] ?? []
    );
  }
  bump();
}

/**
 * Deletes the selected vertices/edges/faces of the active mesh (X / Delete in Edit Mode).
 * Returns true when a sub-element selection existed and was handled.
 */
export function deleteSelectedMeshElements(): boolean {
  const eng = pixelEngine.model3d;
  const gran = eng.selectionGranularity;
  const node = activeNode();
  if (gran === "object" || !node || node.locked || node.kind !== "mesh" || !node.mesh) {
    return false;
  }
  const selVerts = eng.selectedVertices[node.id] ?? [];
  const selEdges = eng.selectedEdges[node.id] ?? [];
  const selFaces = eng.selectedFaces[node.id] ?? [];
  const hasSubSel =
    (gran === "vertex" && selVerts.length > 0) ||
    (gran === "edge" && selEdges.length > 0) ||
    (gran === "face" && selFaces.length > 0);
  if (!hasSubSel) return false;
  let deletedCount = 0;
  mutateModel3D("Delete Mesh Elements", (m) => {
    const n = m.getNode(node.id);
    if (!n || n.kind !== "mesh" || !n.mesh) return;
    const res = deleteSelectedElements(n.mesh, gran, selVerts, selEdges, selFaces);
    deletedCount = res.deletedFaceCount;
    m.updateNode(node.id, { mesh: res.mesh });
    m.selectedVertices[node.id] = [];
    m.selectedEdges[node.id] = [];
    m.selectedFaces[node.id] = [];
  });
  say(deletedCount > 0 ? `Deleted ${deletedCount} face(s)` : "No faces deleted");
  return true;
}

/** True when the active mesh has any element selected at the current granularity. */
export function hasEditSelection(): boolean {
  const eng = pixelEngine.model3d;
  const gran = eng.selectionGranularity;
  const id = eng.activeNodeId;
  if (gran === "object" || !id) return false;
  if (gran === "vertex") return (eng.selectedVertices[id]?.length ?? 0) > 0;
  if (gran === "edge") return (eng.selectedEdges[id]?.length ?? 0) > 0;
  return (eng.selectedFaces[id]?.length ?? 0) > 0;
}

/** X (Edit Mode): the delete menu's Vertices / Edges / Faces / Only Faces. Returns false when nothing is selected. */
export function deleteMeshElementsAs(kind: DeleteKind): boolean {
  const gran = editGranularityOrNull();
  const node = activeNode();
  if (!gran || !node || node.locked || node.kind !== "mesh" || !node.mesh || !hasEditSelection()) {
    say("Nothing selected to delete");
    return false;
  }
  const sel = currentSelection(node.id);
  let deleted = 0;
  mutateModel3D(`Delete ${DELETE_KIND_LABELS[kind]}`, (m) => {
    const n = m.getNode(node.id);
    if (!n || n.kind !== "mesh" || !n.mesh) return;
    const res = deleteByKind(n.mesh, kind, gran, sel);
    deleted = res.deletedFaceCount;
    m.updateNode(node.id, { mesh: res.mesh });
    writeSelection(node.id, { vertices: [], edges: [], faces: [] });
  });
  say(deleted > 0 ? `Deleted ${DELETE_KIND_LABELS[kind].toLowerCase()} (${deleted} face(s) removed)` : `Deleted ${DELETE_KIND_LABELS[kind].toLowerCase()}`);
  return true;
}

export type DissolveKind = "vertices" | "edges" | "faces";

const DISSOLVE_LABELS: Record<DissolveKind, string> = {
  vertices: "Dissolve Vertices",
  edges: "Dissolve Edges",
  faces: "Dissolve Faces",
};

/** Ctrl+X: dissolves according to the select mode (or the explicit kind from the X menu). */
export function dissolveSelectedElements(kindIn?: DissolveKind): boolean {
  const gran = editGranularityOrNull();
  const node = requireEditableMesh();
  if (!gran || !node) return false;
  const kind: DissolveKind = kindIn ?? (gran === "vertex" ? "vertices" : gran === "edge" ? "edges" : "faces");
  const sel = currentSelection(node.id);
  if (!hasEditSelection()) {
    say("Nothing selected to dissolve");
    return false;
  }
  let result: DissolveResult | null = null;
  mutateModel3D(DISSOLVE_LABELS[kind], (m) => {
    const n = m.getNode(node.id);
    if (!n || n.kind !== "mesh" || !n.mesh) return;
    let res: DissolveResult;
    if (kind === "vertices") {
      res = dissolveVertices(n.mesh, orderedSelectionVertices(n.mesh, gran, sel));
    } else if (kind === "edges") {
      const edges: Array<[number, number]> = [];
      if (gran === "edge") edges.push(...sel.edges);
      else if (gran === "face") {
        const picked = new Set(sel.faces);
        for (const f of n.mesh.faces) {
          if (!picked.has(f.id)) continue;
          for (let i = 0; i < f.verts.length; i++) edges.push([f.verts[i], f.verts[(i + 1) % f.verts.length]]);
        }
      } else {
        const picked = new Set(sel.vertices);
        for (const e of collectUniqueEdges(n.mesh)) if (picked.has(e[0]) && picked.has(e[1])) edges.push(e);
      }
      res = dissolveEdges(n.mesh, edges);
    } else {
      const ids = facesFromSelection(n.mesh, gran, sel) ?? [];
      res = dissolveFaces(n.mesh, ids);
    }
    if (res.dissolvedCount === 0 && kind !== "vertices") return;
    result = res;
    m.updateNode(node.id, { mesh: res.mesh });
    const keep = gran === "face" ? res.faceIds : [];
    writeSelection(node.id, { vertices: [], edges: [], faces: keep });
    if (gran !== "face") m.setSelectionGranularity(gran);
  });
  if (!result) {
    say(
      kind === "faces"
        ? "Select two or more connected faces to dissolve"
        : "Nothing to dissolve — edges on the border of the mesh cannot be merged"
    );
    return false;
  }
  const r: DissolveResult = result;
  say(`${DISSOLVE_LABELS[kind]}: ${r.faceIds.length} merged face(s)`);
  return true;
}

/** M menu: merge the selection At Center, At First, At Last or Collapse (each island to its center). */
export function mergeSelected(kind: MergeKind): void {
  const gran = editGranularityOrNull();
  const node = requireEditableMesh();
  if (!gran || !node) return;
  const sel = currentSelection(node.id);
  const label = `Merge ${MERGE_KIND_LABELS[kind]}`;
  let mergedCount = 0;
  mutateModel3D(label, (m) => {
    const n = m.getNode(node.id);
    if (!n || n.kind !== "mesh" || !n.mesh) return;
    const res = mergeSelection(n.mesh, kind, gran, sel);
    if (!res) return;
    mergedCount = res.mergedCount;
    m.updateNode(node.id, { mesh: res.mesh });
    m.setSelectionGranularity("vertex");
    writeSelection(node.id, { vertices: res.merged.filter((v) => v >= 0), edges: [], faces: [] });
  });
  if (mergedCount === 0) {
    say(kind === "collapse" ? "Select connected elements to collapse" : "Select at least two vertices to merge");
    return;
  }
  say(`Merged ${mergedCount + (kind === "collapse" ? 0 : 1)} vertices — ${MERGE_KIND_LABELS[kind].toLowerCase()}`);
}

/** M > At Center (kept as the plain "merge" action used by older callers). */
export function mergeSelectedAtCenter(): void {
  mergeSelected("center");
}

/** M > By Distance: welds doubles in the selection (the whole mesh when nothing is selected); distance editable in Last Operation. */
export function mergeSelectedByDistance(): void {
  const gran = editGranularityOrNull();
  const node = requireEditableMesh();
  if (!gran || !node) return;
  const sel = currentSelection(node.id);
  const params = { distance: MERGE_BY_DISTANCE_DEFAULT };
  let welded = 0;
  mutateModel3D("Merge by Distance", (m) => {
    const n = m.getNode(node.id);
    if (!n || n.kind !== "mesh" || !n.mesh) return;
    const res = applyLastOperation("mergeByDistance", n.mesh, gran, sel, params);
    if (!res) return;
    welded = n.mesh.vertices.length - res.mesh.vertices.length;
    m.updateNode(node.id, { mesh: res.mesh });
    m.setSelectionGranularity(res.granularity);
    writeSelection(node.id, res.selection);
  });
  // Recorded even when nothing merged yet, so a larger distance can be dialled in.
  if (welded === 0) {
    say("No vertices closer than the merge distance — raise it in Last Operation");
    return;
  }
  recordLastOperation({ kind: "mergeByDistance", nodeId: node.id, params, label: "Merge by Distance", granularity: gran, selection: sel });
  say(`Merged ${welded} vertices by distance — adjust the distance in Last Operation`);
}

/** Shift+N: flips selected faces (all when none) so they face away from the mesh center. */
export function recalculateNormalsSelected(): void {
  const gran = editGranularityOrNull();
  const node = requireEditableMesh();
  if (!gran || !node) return;
  const sel = currentSelection(node.id);
  let flipped = 0;
  mutateModel3D("Recalculate Normals Outside", (m) => {
    const n = m.getNode(node.id);
    if (!n || n.kind !== "mesh" || !n.mesh) return;
    const ids = facesFromSelection(n.mesh, gran, sel);
    const res = recalculateOutwardNormals(n.mesh, ids ?? undefined);
    flipped = res.faces.filter((f, i) => f.verts.some((v, k) => v !== n.mesh!.faces[i].verts[k])).length;
    if (flipped === 0) return;
    m.updateNode(node.id, { mesh: res });
  });
  say(flipped > 0 ? `Recalculated normals: flipped ${flipped} face(s)` : "Normals already face outward");
}

/** Flip Normals: reverses the selected faces (all when none are selected). */
export function flipNormalsSelected(): void {
  const gran = editGranularityOrNull();
  const node = requireEditableMesh();
  if (!gran || !node) return;
  const sel = currentSelection(node.id);
  let count = 0;
  mutateModel3D("Flip Normals", (m) => {
    const n = m.getNode(node.id);
    if (!n || n.kind !== "mesh" || !n.mesh) return;
    const ids = facesFromSelection(n.mesh, gran, sel);
    count = ids ? ids.length : n.mesh.faces.length;
    m.updateNode(node.id, { mesh: flipFaceNormals(n.mesh, ids ?? undefined) });
  });
  say(`Flipped ${count} face(s)`);
}

/**
 * Shade Smooth / Shade Flat. Edit Mode: the selected faces (all when none); Object Mode: every
 * face of the selected mesh objects (cuboids have no per-face shading flag and are skipped).
 */
export function shadeSelected(smooth: boolean): void {
  const eng = pixelEngine.model3d;
  const label = smooth ? "Shade Smooth" : "Shade Flat";
  let touched = 0;
  if (eng.selectionGranularity === "object") {
    const ids = eng.selectedNodeIds.filter((id) => {
      const n = eng.getNode(id);
      return n && !n.locked && n.kind === "mesh" && n.mesh;
    });
    if (ids.length === 0) {
      say("Select a mesh object to change its shading");
      return;
    }
    mutateModel3D(label, (m) => {
      for (const id of ids) {
        const n = m.getNode(id);
        if (!n || !n.mesh) continue;
        m.updateNode(id, { mesh: setFacesSmooth(n.mesh, null, smooth) });
        touched += n.mesh.faces.length;
      }
    });
    say(`${label}: ${touched} face(s) on ${ids.length} object(s)`);
    return;
  }
  const gran = editGranularityOrNull();
  const node = requireEditableMesh();
  if (!gran || !node) return;
  const sel = currentSelection(node.id);
  mutateModel3D(label, (m) => {
    const n = m.getNode(node.id);
    if (!n || n.kind !== "mesh" || !n.mesh) return;
    const ids = facesFromSelection(n.mesh, gran, sel);
    touched = ids ? ids.length : n.mesh.faces.length;
    m.updateNode(node.id, { mesh: setFacesSmooth(n.mesh, ids, smooth) });
  });
  say(`${label}: ${touched} face(s)`);
}

/**
 * F3 "Subdivide" (the interactive Ctrl+R loop cut lives in the viewport's modal
 * controller). Edge mode: cuts one centered loop through the ring of each selected
 * edge. Face mode: subdivides the selected faces once. Vertex mode: asks for an edge.
 */
export function subdivideSelected(): void {
  const eng = pixelEngine.model3d;
  const gran = eng.selectionGranularity;
  const node = requireEditableMesh();
  if (!node) return;
  if (gran === "vertex") {
    say("Subdivide needs edges or faces — press 2 or 3 and select some (Ctrl+R is the interactive loop cut)");
    return;
  }
  if (gran === "edge") {
    const edges = eng.selectedEdges[node.id] ?? [];
    if (edges.length === 0) {
      say("Select an edge to cut a loop through, or use Ctrl+R to pick one with the mouse");
      return;
    }
    let cut = 0;
    let split = 0;
    mutateModel3D("Loop Cut", (m) => {
      const n = m.getNode(node.id);
      if (!n || n.kind !== "mesh" || !n.mesh) return;
      const res = loopCutEdges(n.mesh, edges);
      cut = res.cutFaceCount;
      split = res.splitTriangles;
      if (cut === 0) return;
      m.updateNode(node.id, { mesh: res.mesh });
      m.selectedEdges[node.id] = res.newEdges;
    });
    say(
      cut > 0
        ? `Loop cut through ${cut} quad(s)${split > 0 ? `, split ${split} triangle(s)` : ""}`
        : "No quad ring found at the selected edge (loop cut needs quads)"
    );
    return;
  }
  const faces = eng.selectedFaces[node.id] ?? [];
  if (faces.length === 0) {
    say("Select faces to subdivide");
    return;
  }
  let count = 0;
  mutateModel3D("Subdivide Faces", (m) => {
    const n = m.getNode(node.id);
    if (!n || n.kind !== "mesh" || !n.mesh) return;
    const oldIds = new Set(n.mesh.faces.map((f) => f.id));
    const sub = subdivideFacesOrLoopCut(n.mesh, faces, "both");
    count = sub.faces.length - n.mesh.faces.length;
    if (count <= 0) return;
    m.updateNode(node.id, { mesh: sub });
    const targets = new Set(faces);
    m.selectedFaces[node.id] = sub.faces
      .filter(
        (f) =>
          targets.has(f.id) ||
          (!oldIds.has(f.id) && faces.some((id) => f.id.startsWith(`${id}-sub`)))
      )
      .map((f) => f.id);
  });
  say(count > 0 ? "Subdivided selected faces (quads only)" : "Only quad faces can be subdivided");
}

/** F3 "Subdivide Smooth": Catmull-Clark on the selected faces (borders stay creased, neighbours stay watertight). */
export function subdivideSmoothSelected(): void {
  const eng = pixelEngine.model3d;
  const node = requireEditableMesh();
  if (!node) return;
  const faces = eng.selectedFaces[node.id] ?? [];
  if (eng.selectionGranularity !== "face" || faces.length === 0) {
    say("Subdivide Smooth works on selected faces — press 3 and select some");
    return;
  }
  let count = 0;
  mutateModel3D("Subdivide Smooth", (m) => {
    const n = m.getNode(node.id);
    if (!n || n.kind !== "mesh" || !n.mesh) return;
    const picked = new Set(faces);
    const idx = new Set<number>();
    n.mesh.faces.forEach((f, i) => {
      if (picked.has(f.id) && (f.verts.length === 3 || f.verts.length === 4)) idx.add(i);
    });
    if (idx.size === 0) return;
    const sub = catmullClark(n.mesh, idx);
    count = sub.faces.length - n.mesh.faces.length;
    m.updateNode(node.id, { mesh: sub });
    m.selectedFaces[node.id] = sub.faces
      .filter((f) => faces.some((id) => f.id === id || f.id.startsWith(`${id}-s`)))
      .map((f) => f.id);
  });
  say(count > 0 ? "Subdivided selected faces with smoothing" : "Only triangle and quad faces can be subdivided");
}

/** F3 "Spin": revolves the selection around the node origin's Y axis (editable in the Last Operation panel). */
export function spinSelected(): void {
  const node = requireEditableMesh();
  const gran = editGranularityOrNull();
  if (!node || !gran) return;
  const sel = currentSelection(node.id);
  const params = { ...SPIN_DEFAULTS };
  let ok = false;
  mutateModel3D("Spin", (m) => {
    const n = m.getNode(node.id);
    if (!n || n.kind !== "mesh" || !n.mesh) return;
    const res = applyLastOperation("spin", n.mesh, gran, sel, params, { pivot: n.transform.pivot });
    if (!res) return;
    ok = true;
    m.updateNode(node.id, { mesh: res.mesh });
    m.setSelectionGranularity(res.granularity);
    writeSelection(node.id, res.selection);
  });
  if (!ok) {
    say("Spin needs a profile — select edges (or vertices joined by edges, or faces) away from the axis");
    return;
  }
  recordLastOperation({ kind: "spin", nodeId: node.id, params, label: "Spin", granularity: gran, selection: sel });
  say("Spun the selection around Y — adjust steps, angle and axis in Last Operation");
}

/** Alt+J "Tris to Quads": joins adjacent triangle pairs (editable in the Last Operation panel). */
export function trisToQuadsSelected(): void {
  const node = requireEditableMesh();
  const gran = editGranularityOrNull();
  if (!node || !gran) return;
  const sel = currentSelection(node.id);
  const params = { ...TRIS_TO_QUADS_PARAMS };
  const hidden = new Set(pixelEngine.model3d.hiddenFaces[node.id] ?? []);
  let before = 0;
  let after = 0;
  mutateModel3D("Tris to Quads", (m) => {
    const n = m.getNode(node.id);
    if (!n || n.kind !== "mesh" || !n.mesh) return;
    const res = applyLastOperation("trisToQuads", n.mesh, gran, sel, params, { hidden });
    if (!res) return;
    before = n.mesh.faces.length;
    after = res.mesh.faces.length;
    m.updateNode(node.id, { mesh: res.mesh });
    m.setSelectionGranularity(res.granularity);
    writeSelection(node.id, res.selection);
  });
  if (before === 0) {
    say("No triangle pairs could be joined — try raising the angle limits, or select triangles first");
    return;
  }
  recordLastOperation({ kind: "trisToQuads", nodeId: node.id, params, label: "Tris to Quads", granularity: gran, selection: sel });
  say(`Joined ${before - after} triangle pair(s) into quads`);
}

/** F3 "Triangulate Faces": splits the selected quads (all quads when nothing is selected) in two. */
export function triangulateSelected(): void {
  const node = requireEditableMesh();
  const gran = editGranularityOrNull();
  if (!node || !gran) return;
  const hidden = new Set(pixelEngine.model3d.hiddenFaces[node.id] ?? []);
  let count = 0;
  mutateModel3D("Triangulate Faces", (m) => {
    const n = m.getNode(node.id);
    if (!n || n.kind !== "mesh" || !n.mesh) return;
    const picked = facesFromSelection(n.mesh, gran, currentSelection(node.id));
    const ids = picked ?? n.mesh.faces.filter((f) => !hidden.has(f.id)).map((f) => f.id);
    const res = triangulateFaces(n.mesh, ids);
    count = res.splitCount;
    if (count === 0) return;
    m.updateNode(node.id, { mesh: res.mesh });
    m.setSelectionGranularity("face");
    writeSelection(node.id, { vertices: [], edges: [], faces: [...new Set([...ids, ...res.newFaceIds])] });
  });
  say(count > 0 ? `Triangulated ${count} quad(s)` : "No quads to triangulate");
}

/** Select > Faces by Sides: selects every triangle (3) or quad (4) and switches to Face mode. */
export function selectFacesBySidesAction(sides: 3 | 4): void {
  const node = requireEditableMesh();
  if (!node) return;
  const hidden = new Set(pixelEngine.model3d.hiddenFaces[node.id] ?? []);
  const ids = selectFacesBySides(node.mesh, sides, hidden);
  mutateModel3D(sides === 3 ? "Select Triangles" : "Select Quads", (m) => {
    m.setSelectionGranularity("face");
    writeSelection(node.id, { vertices: [], edges: [], faces: ids });
  });
  say(`Selected ${ids.length} ${sides === 3 ? "triangle" : "quad"}(s)`);
}

// ---------------------------------------------------------------------------
// Phase 1: hide / linked / grow-shrink / duplicate / fill / separate / join
// ---------------------------------------------------------------------------

/** H (hide selected) / Shift+H (hide unselected). Hidden faces are not drawn, picked or edited. */
export function hideSelectedElements(unselected: boolean): void {
  const eng = pixelEngine.model3d;
  const gran = editGranularityOrNull();
  const node = requireEditableMesh();
  if (!node || !gran) return;
  const sel = currentSelection(node.id);
  const visible = visibleMesh(node);
  const ids = facesToHide(visible, gran, sel, unselected);
  const total =
    gran === "vertex" ? sel.vertices.length : gran === "edge" ? sel.edges.length : sel.faces.length;
  if (!unselected && total === 0) {
    say("Nothing selected to hide");
    return;
  }
  if (ids.length === 0) {
    say(unselected ? "Everything is selected — nothing to hide" : "No faces to hide");
    return;
  }
  const merged = new Set([...(eng.hiddenFaces[node.id] ?? []), ...ids]);
  eng.hiddenFaces[node.id] = [...merged];
  if (unselected) {
    // Keep only the selected elements that still exist in the visible mesh.
    const vis = visibleMesh(node);
    const used = visibleVertexSet(node.mesh, vis);
    const edgeKeys = new Set(collectUniqueEdges(vis).map(edgeKeyOf));
    const faceIds = new Set(vis.faces.map((f) => f.id));
    eng.selectedVertices[node.id] = sel.vertices.filter((v) => used.has(v));
    eng.selectedEdges[node.id] = sel.edges.filter((e) => edgeKeys.has(edgeKeyOf(e)));
    eng.selectedFaces[node.id] = sel.faces.filter((f) => faceIds.has(f));
  } else {
    writeSelection(node.id, { vertices: [], edges: [], faces: [] });
  }
  bump();
  say(`Hid ${ids.length} face(s) — Alt+H reveals`);
}

/** Alt+H: show everything again (and select what was revealed, like Blender). */
export function revealHiddenElements(): void {
  const eng = pixelEngine.model3d;
  const gran = editGranularityOrNull();
  const node = requireEditableMesh();
  if (!node || !gran) return;
  const hidden = new Set(eng.hiddenFaces[node.id] ?? []);
  if (hidden.size === 0) {
    say("Nothing is hidden");
    return;
  }
  delete eng.hiddenFaces[node.id];
  const revealed = node.mesh.faces.filter((f) => hidden.has(f.id));
  const edges = new Map<string, [number, number]>();
  const verts = new Set<number>();
  for (const f of revealed) {
    const n = f.verts.length;
    for (const v of f.verts) verts.add(v);
    for (let i = 0; i < n; i++) {
      const a = f.verts[i];
      const b = f.verts[(i + 1) % n];
      if (a !== b) edges.set(edgeKeyOf([a, b]), a < b ? [a, b] : [b, a]);
    }
  }
  const sel = currentSelection(node.id);
  if (gran === "vertex") eng.selectedVertices[node.id] = [...new Set([...sel.vertices, ...verts])];
  else if (gran === "edge") {
    const have = new Set(sel.edges.map(edgeKeyOf));
    eng.selectedEdges[node.id] = [
      ...sel.edges,
      ...[...edges.values()].filter((e) => !have.has(edgeKeyOf(e))),
    ];
  } else eng.selectedFaces[node.id] = [...new Set([...sel.faces, ...revealed.map((f) => f.id)])];
  bump();
  say(`Revealed ${hidden.size} face(s)`);
}

/** Applies a "linked to these seeds" result to the active granularity (adds to the selection). */
export function selectLinkedFrom(seed: ElementSelection, replace = false): number {
  const gran = editGranularityOrNull();
  const node = requireEditableMesh();
  if (!node || !gran) return 0;
  const linked = selectLinked(visibleMesh(node), gran, seed);
  const base = replace ? { vertices: [], edges: [], faces: [] } : currentSelection(node.id);
  if (gran === "vertex") {
    base.vertices = [...new Set([...base.vertices, ...linked.vertices])].sort((a, b) => a - b);
  } else if (gran === "edge") {
    const m = new Map(base.edges.map((e) => [edgeKeyOf(e), e] as const));
    for (const e of linked.edges) m.set(edgeKeyOf(e), e);
    base.edges = [...m.values()];
  } else {
    base.faces = [...new Set([...base.faces, ...linked.faces])];
  }
  writeSelection(node.id, base);
  bump();
  return gran === "vertex" ? linked.vertices.length : gran === "edge" ? linked.edges.length : linked.faces.length;
}

/** Ctrl+L: select everything connected to the current selection. */
export function selectLinkedFromSelection(): void {
  const node = requireEditableMesh();
  if (!node) return;
  const seed = currentSelection(node.id);
  if (seed.vertices.length + seed.edges.length + seed.faces.length === 0) {
    say("Select something first — or hover and press L");
    return;
  }
  const n = selectLinkedFrom(seed);
  say(`Selected ${n} linked element(s)`);
}

/** Ctrl+Numpad+ (delta 1) / Ctrl+Numpad- (delta -1). */
export function growOrShrinkSelection(delta: 1 | -1): void {
  const gran = editGranularityOrNull();
  const node = requireEditableMesh();
  if (!node || !gran) return;
  const mesh = visibleMesh(node);
  const sel = currentSelection(node.id);
  const next = delta > 0 ? growSelection(mesh, gran, sel) : shrinkSelection(mesh, gran, sel);
  writeSelection(node.id, next);
  bump();
  say(delta > 0 ? "Grew selection" : "Shrank selection");
}

/**
 * Shift+D part one: copies the selected geometry in place (one undo step) and
 * selects the copy. The caller then starts a modal grab; cancelling that grab
 * keeps the duplicate. Returns false when nothing was duplicated.
 */
export function duplicateSelectedElements(): boolean {
  const eng = pixelEngine.model3d;
  const gran = editGranularityOrNull();
  const node = requireEditableMesh();
  if (!node || !gran) return false;
  const sel = currentSelection(node.id);
  let count = 0;
  mutateModel3D("Duplicate Geometry", (m) => {
    const n = m.getNode(node.id);
    if (!n || n.kind !== "mesh" || !n.mesh) return;
    const res = duplicateSelectedGeometry(n.mesh, gran, sel);
    count = res.faceCount + res.selection.vertices.length;
    if (count === 0) return;
    m.updateNode(node.id, { mesh: res.mesh });
    writeSelection(node.id, res.selection);
  });
  void eng;
  if (count === 0) say("Select faces, wire edges or vertices to duplicate");
  return count > 0;
}

/** Shift+D in Object Mode part one: duplicates the selected nodes (selection moves to the copies). */
export function duplicateSelectedObjects(): boolean {
  const ids = [...pixelEngine.model3d.selectedNodeIds];
  if (ids.length === 0) {
    say("Select an object to duplicate");
    return false;
  }
  mutateModel3D("Duplicate Nodes", (m) => {
    m.duplicateNodes(ids);
  });
  say(`Duplicated ${ids.length} node(s)`);
  return true;
}

/** F: fill 3-4 selected vertices (or a closed loop of 3-4 edges) or bridge 2 selected edges. */
export function fillOrBridgeSelectedElements(): void {
  const node = requireEditableMesh();
  if (!node) return;
  const eng = pixelEngine.model3d;
  const matId =
    node.mesh.faces[0]?.materialId ?? eng.materials[0]?.id ?? DEFAULT_MODEL3D_MATERIAL_ID;
  let created = 0;
  mutateModel3D("Fill / Bridge Selection", (m) => {
    const n = m.getNode(node.id);
    if (!n || n.kind !== "mesh" || !n.mesh) return;
    const res = fillOrBridgeSelection(
      n.mesh,
      m.selectionGranularity,
      m.selectedVertices[node.id] ?? [],
      m.selectedEdges[node.id] ?? [],
      matId
    );
    created = res.createdFaceIds.length;
    if (created > 0) {
      m.updateNode(node.id, { mesh: res.mesh });
      m.setSelectionGranularity("face");
      m.selectedFaces[node.id] = res.createdFaceIds;
    }
  });
  say(created > 0 ? "Created face from selection" : "Select 3–4 vertices, a closed loop of 3–4 edges, or 2 edges to fill/bridge");
}

/** P: separate the selected faces into a new mesh node. */
export function separateSelectedElements(): void {
  const node = requireEditableMesh();
  if (!node) return;
  const eng = pixelEngine.model3d;
  const selFaces = eng.selectedFaces[node.id] ?? [];
  if (eng.selectionGranularity !== "face" || selFaces.length === 0) {
    say("Select faces (press 3) to separate");
    return;
  }
  let newId = "";
  mutateModel3D("Separate Selected Faces", (m) => {
    const n = m.getNode(node.id);
    if (!n || n.kind !== "mesh" || !n.mesh) return;
    const id = `m3d-part-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const res = separateSelectedFaces(n, selFaces, id);
    if (!res.separated) return;
    newId = id;
    m.updateNode(node.id, { mesh: res.remaining.mesh });
    m.nodes.push(res.separated);
    m.selectedFaces[node.id] = [];
    m.selectNodes([id], id);
  });
  say(newId ? "Separated faces into a new mesh node" : "Nothing to separate");
}

/** Ctrl+J (Object Mode): join the selected mesh/cuboid nodes into the active node. */
export function joinSelectedObjects(): void {
  const eng = pixelEngine.model3d;
  const selIds = [...eng.selectedNodeIds];
  const target = eng.activeNodeId ?? selIds[selIds.length - 1];
  if (selIds.length < 2 || !target) {
    say("Select two or more mesh objects to join");
    return;
  }
  let joinedCount = 0;
  mutateModel3D("Join Selected Meshes", (m) => {
    const nodes = selIds
      .map((id) => m.getNode(id))
      .filter((n): n is ModelNode => Boolean(n && !n.locked && (n.kind === "mesh" || n.kind === "cuboid")));
    if (nodes.length < 2) return;
    const targetId = nodes.some((n) => n.id === target) ? target : nodes[0].id;
    const joined = joinMeshNodes(nodes, targetId);
    if (!joined || !joined.mesh) return;
    const idx = m.nodes.findIndex((n) => n.id === targetId);
    if (idx >= 0) m.nodes[idx] = joined;
    m.deleteNodes(nodes.filter((n) => n.id !== targetId).map((n) => n.id));
    m.selectNodes([targetId], targetId);
    joinedCount = nodes.length;
  });
  say(joinedCount > 0 ? `Joined ${joinedCount} objects` : "Select two or more unlocked mesh objects to join");
}

// ---------------------------------------------------------------------------
// Select Boundary Loop / Select Non-Manifold
// ---------------------------------------------------------------------------

/**
 * Select > Select Boundary Loop: the outer edges of the selected faces (faces implied by the
 * vertex / edge selection too). With nothing selected it finds the open boundaries of the whole
 * mesh. Switches to Edge mode.
 */
export function selectBoundaryLoopAction(): void {
  const node = requireEditableMesh();
  const gran = editGranularityOrNull();
  if (!node || !gran) return;
  const vis = visibleMesh(node);
  const picked = facesFromSelection(vis, gran, currentSelection(node.id));
  const edges = boundaryLoopEdges(vis, picked ?? []);
  if (edges.length === 0) {
    say(picked ? "The selected faces have no boundary" : "No open boundary — the mesh is closed");
    return;
  }
  mutateModel3D("Select Boundary Loop", (m) => {
    m.setSelectionGranularity("edge");
    writeSelection(node.id, { vertices: [], edges, faces: [] });
  });
  lastEditGranularity = "edge";
  say(`Selected ${edges.length} boundary edge(s)`);
}

/**
 * Select > Select Non-Manifold: edges with one, three or more faces, loose wire edges and (in
 * Vertex mode) isolated vertices. Stays in Vertex mode when already there, otherwise Edge mode.
 */
export function selectNonManifoldAction(): void {
  const node = requireEditableMesh();
  const gran = editGranularityOrNull();
  if (!node || !gran) return;
  const vis = visibleMesh(node);
  const found = nonManifoldElements(vis);
  if (found.edges.length === 0 && found.vertices.length === 0) {
    say("No non-manifold geometry — every edge has two faces");
    return;
  }
  const asVertices = gran === "vertex";
  mutateModel3D("Select Non-Manifold", (m) => {
    m.setSelectionGranularity(asVertices ? "vertex" : "edge");
    writeSelection(
      node.id,
      asVertices
        ? { vertices: found.vertices, edges: [], faces: [] }
        : { vertices: [], edges: found.edges, faces: [] }
    );
  });
  lastEditGranularity = asVertices ? "vertex" : "edge";
  say(
    asVertices
      ? `Selected ${found.vertices.length} non-manifold vertex(es)`
      : `Selected ${found.edges.length} non-manifold edge(s)`
  );
}

// ---------------------------------------------------------------------------
// Object Mode: Apply Transform / Set Origin
// ---------------------------------------------------------------------------

/** Ids the object operators act on: the selected nodes (the active one when nothing is selected). */
function objectOperatorTargets(): string[] {
  const eng = pixelEngine.model3d;
  if (eng.selectedNodeIds.length > 0) return [...eng.selectedNodeIds];
  return eng.activeNodeId ? [eng.activeNodeId] : [];
}

/** Ctrl+A (Object Mode): bake Location / Rotation / Scale into the geometry of the selected objects. */
export function applyTransformSelected(kind: ApplyTransformKind): void {
  if (isEditMode()) {
    say("Apply Transform works in Object Mode — press Tab first");
    return;
  }
  const ids = objectOperatorTargets();
  if (ids.length === 0) {
    say("Select an object to apply its transform");
    return;
  }
  let res = { applied: 0, converted: 0, skipped: [] as string[] };
  mutateModel3D(`Apply ${APPLY_TRANSFORM_LABELS[kind]}`, (m) => {
    res = applyTransforms(m.nodes, ids, kind);
  });
  if (res.applied > 0) {
    say(
      `Applied ${APPLY_TRANSFORM_LABELS[kind]} to ${res.applied} object(s)` +
        (res.converted > 0 ? ` · ${res.converted} cuboid(s) converted to mesh` : "")
    );
  } else {
    say(res.skipped[0] ?? `Nothing to apply — ${APPLY_TRANSFORM_LABELS[kind].toLowerCase()} is already clean`);
  }
}

/** Object > Set Origin: Origin to Geometry / Bottom Center, or Geometry to Origin. */
export function setOriginSelected(kind: SetOriginKind): void {
  if (isEditMode()) {
    say("Set Origin works in Object Mode — press Tab first");
    return;
  }
  const ids = objectOperatorTargets();
  if (ids.length === 0) {
    say("Select an object to set its origin");
    return;
  }
  let count = 0;
  mutateModel3D(SET_ORIGIN_LABELS[kind], (m) => {
    count = setOriginForNodes(m.nodes, ids, kind);
  });
  say(count > 0 ? `${SET_ORIGIN_LABELS[kind]}: ${count} object(s)` : "Select a mesh or cuboid object");
}
