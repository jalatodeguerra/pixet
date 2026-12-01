import { performUndo } from "../document/historyActions.ts";
import { pixelEngine } from "../document/PixelEngine.ts";
import { clonePolyMeshData } from "./Model3DEngine.ts";
import { bevelEdges, bevelVertices, extrudeFaces, insetFaces } from "./meshOps.ts";
import { mutateModel3D } from "./model3dActions.ts";
import type { ElementSelection } from "./meshSelect.ts";
import type { PolyMeshData, SelectionGranularity } from "./types.ts";

/**
 * "Last Operation" panel model: after a modal extrude / inset / bevel the
 * operator's numeric parameters stay editable. Editing a value undoes the
 * operator and re-runs it from the pre-op state with the new numbers.
 */

export type LastOpKind = "extrude" | "inset" | "bevel";

export interface LastOpField {
  key: string;
  label: string;
  step: number;
  min?: number;
}

export const LAST_OP_FIELDS: Record<LastOpKind, LastOpField[]> = {
  extrude: [{ key: "distance", label: "Distance", step: 0.25 }],
  inset: [
    { key: "thickness", label: "Thickness", step: 0.25, min: 0 },
    { key: "depth", label: "Depth", step: 0.25 },
  ],
  bevel: [{ key: "width", label: "Width", step: 0.25, min: 0.05 }],
};

export const LAST_OP_TITLES: Record<LastOpKind, string> = {
  extrude: "Extrude",
  inset: "Inset",
  bevel: "Bevel",
};

export type LastOpParams = Record<string, number>;

export interface LastOpResult {
  mesh: PolyMeshData;
  granularity: SelectionGranularity;
  selection: ElementSelection;
}

/** Pure: runs the operator on `mesh` with the pre-op selection. Null when it does nothing. */
export function applyLastOperation(
  kind: LastOpKind,
  mesh: PolyMeshData,
  granularity: SelectionGranularity,
  sel: ElementSelection,
  params: LastOpParams
): LastOpResult | null {
  const none: ElementSelection = { vertices: [], edges: [], faces: [] };
  if (kind === "extrude") {
    if (sel.faces.length === 0) return null;
    const res = extrudeFaces(mesh, sel.faces, params.distance ?? 0);
    if (res.extrudedFaceIds.length === 0) return null;
    return { mesh: res.mesh, granularity: "face", selection: { ...none, faces: res.extrudedFaceIds } };
  }
  if (kind === "inset") {
    if (sel.faces.length === 0) return null;
    const res = insetFaces(mesh, sel.faces, params.thickness ?? 0, params.depth ?? 0);
    return {
      mesh: res.mesh,
      granularity: "face",
      selection: { ...none, faces: res.innerFaceIds.length > 0 ? res.innerFaceIds : [...sel.faces] },
    };
  }
  const width = params.width ?? 0;
  if (granularity === "edge" && sel.edges.length > 0) {
    const res = bevelEdges(mesh, sel.edges, width);
    return { mesh: res.mesh, granularity: "face", selection: { ...none, faces: res.bevelFaceIds } };
  }
  if (granularity === "vertex" && sel.vertices.length > 0) {
    const res = bevelVertices(mesh, sel.vertices, width);
    return { mesh: res.mesh, granularity: "face", selection: { ...none, faces: res.bevelFaceIds } };
  }
  return null;
}

interface LastOperation {
  kind: LastOpKind;
  nodeId: string;
  params: LastOpParams;
  /** Undo-timeline position of the operator's step; the panel hides once it moves. */
  stackIndex: number;
  label: string;
  /** Selection + granularity before the operator ran. */
  granularity: SelectionGranularity;
  selection: ElementSelection;
}

let last: LastOperation | null = null;

function timelineMatches(op: LastOperation): boolean {
  const c = pixelEngine.undoCoordinator;
  return (
    c.getCurrentIndex() === op.stackIndex &&
    c.peekUndoEntry()?.label === op.label &&
    c.peekRedoEntry() === undefined
  );
}

/** Remembers an operator that was just committed as the newest undo step. */
export function recordLastOperation(input: {
  kind: LastOpKind;
  nodeId: string;
  params: LastOpParams;
  label: string;
  granularity: SelectionGranularity;
  selection: ElementSelection;
}): void {
  last = {
    ...input,
    stackIndex: pixelEngine.undoCoordinator.getCurrentIndex(),
  };
}

export function clearLastOperation(): void {
  last = null;
}

/** The operator the panel should show, or null when anything else happened since. */
export function getLastOperation(): { kind: LastOpKind; params: LastOpParams } | null {
  if (!last) return null;
  if (!timelineMatches(last)) {
    last = null;
    return null;
  }
  const node = pixelEngine.model3d.getNode(last.nodeId);
  if (!node || node.kind !== "mesh") return null;
  return { kind: last.kind, params: { ...last.params } };
}

/** Undoes the operator and re-runs it with `params` (one undo step again). */
export function rerunLastOperation(params: LastOpParams): boolean {
  const op = last;
  if (!op || !timelineMatches(op)) return false;
  performUndo();
  const merged = { ...op.params, ...params };
  let ok = false;
  mutateModel3D(op.label, (m) => {
    const node = m.getNode(op.nodeId);
    if (!node || node.kind !== "mesh" || !node.mesh) return;
    const res = applyLastOperation(
      op.kind,
      clonePolyMeshData(node.mesh),
      op.granularity,
      op.selection,
      merged
    );
    if (!res) return;
    ok = true;
    m.updateNode(op.nodeId, { mesh: res.mesh });
    m.setSelectionGranularity(res.granularity);
    m.selectedVertices[op.nodeId] = res.selection.vertices;
    m.selectedEdges[op.nodeId] = res.selection.edges;
    m.selectedFaces[op.nodeId] = res.selection.faces;
  });
  if (!ok) return false;
  op.params = merged;
  op.stackIndex = pixelEngine.undoCoordinator.getCurrentIndex();
  return true;
}
