import { performUndo } from "../document/historyActions.ts";
import { pixelEngine } from "../document/PixelEngine.ts";
import { clonePolyMeshData, DEFAULT_MODEL3D_MATERIAL_ID } from "./Model3DEngine.ts";
import { MAX_BEVEL_SEGMENTS } from "./bevelAll.ts";
import { applyEdgeRingCut, findEdgeRing, MAX_LOOP_CUTS } from "./loopCut.ts";
import { bevelEdges, bevelVertices, collectAffectedVertexIndices, extrudeFaces, extrudeVerticesAndEdges, insetFaces, transformMeshVertices } from "./meshOps.ts";
import { mergeByDistance } from "./mergeOps.ts";
import { extrudeIndividualFaces, shrinkFatten } from "./normalOps.ts";
import { mutateModel3D } from "./model3dActions.ts";
import { facesFromSelection, trisToQuads, TRIS_TO_QUADS_DEFAULTS } from "./quadOps.ts";
import type { ElementSelection } from "./meshSelect.ts";
import { cubeProjectUnwrap, seamUnwrap, smartUvUnwrap } from "./uvUnwrap.ts";
import { resolveMaterialTextureSize } from "./uvTexSize.ts";
import { MAX_SPIN_STEPS, profileCentroid, spinAxisFromIndex, spinEdges, spinProfileEdges, SPIN_AXIS_LABELS, SPIN_CENTER_LABELS } from "./spin.ts";
import type { PolyMeshData, SelectionGranularity, Vec3 } from "./types.ts";

/**
 * "Last Operation" panel model: after a modal extrude / inset / bevel the
 * operator's numeric parameters stay editable. Editing a value undoes the
 * operator and re-runs it from the pre-op state with the new numbers.
 */

export type LastOpKind =
  | "extrude"
  | "extrudeMove"
  | "inset"
  | "bevel"
  | "loopCut"
  | "spin"
  | "trisToQuads"
  | "mergeByDistance"
  | "shrinkFatten"
  | "extrudeIndividual"
  | "extrudeNormals"
  | "smartUv"
  | "cubeProject"
  | "seamUnwrap";

export interface LastOpField {
  key: string;
  label: string;
  step: number;
  min?: number;
  max?: number;
  /** Rounded to a whole number when re-run. */
  integer?: boolean;
  /** Unit shown after the label; defaults to "px", "" hides it. */
  unit?: string;
  /** Drop-down choices; the value is the option index. */
  options?: string[];
}

export const LAST_OP_FIELDS: Record<LastOpKind, LastOpField[]> = {
  extrude: [{ key: "distance", label: "Distance", step: 0.25 }],
  // Vertex / edge extrusion is a free move: its offset in mesh-local pixels.
  extrudeMove: [
    { key: "x", label: "Move X", step: 0.25 },
    { key: "y", label: "Move Y", step: 0.25 },
    { key: "z", label: "Move Z", step: 0.25 },
  ],
  inset: [
    { key: "thickness", label: "Thickness", step: 0.25, min: 0 },
    { key: "depth", label: "Depth", step: 0.25 },
  ],
  bevel: [
    { key: "width", label: "Width", step: 0.25, min: 0.05 },
    { key: "segments", label: "Segments", step: 1, min: 1, max: MAX_BEVEL_SEGMENTS, integer: true, unit: "" },
  ],
  mergeByDistance: [{ key: "distance", label: "Merge Distance", step: 0.01, min: 0 }],
  shrinkFatten: [{ key: "distance", label: "Distance", step: 0.25 }],
  extrudeIndividual: [{ key: "distance", label: "Distance", step: 0.25 }],
  extrudeNormals: [{ key: "distance", label: "Distance", step: 0.25 }],
  loopCut: [
    { key: "cuts", label: "Number of Cuts", step: 1, min: 1, max: MAX_LOOP_CUTS, integer: true, unit: "" },
    { key: "factor", label: "Factor", step: 0.05, min: -1, max: 1, unit: "" },
  ],
  spin: [
    { key: "steps", label: "Steps", step: 1, min: 1, max: MAX_SPIN_STEPS, integer: true, unit: "" },
    { key: "angle", label: "Angle", step: 15, min: -720, max: 720, unit: "deg" },
    { key: "axis", label: "Axis", step: 1, min: 0, max: 2, integer: true, unit: "", options: SPIN_AXIS_LABELS },
    { key: "center", label: "Center", step: 1, min: 0, max: 1, integer: true, unit: "", options: SPIN_CENTER_LABELS },
  ],
  smartUv: [
    { key: "angle", label: "Angle Limit", step: 5, min: 1, max: 180, unit: "deg" },
    { key: "margin", label: "Island Margin", step: 1, min: 0, max: 16, integer: true },
  ],
  cubeProject: [{ key: "margin", label: "Island Margin", step: 1, min: 0, max: 16, integer: true }],
  seamUnwrap: [{ key: "margin", label: "Island Margin", step: 1, min: 0, max: 16, integer: true }],
  trisToQuads: [
    { key: "faceAngle", label: "Max Face Angle", step: 5, min: 0, max: 180, unit: "deg" },
    { key: "shapeAngle", label: "Max Shape Angle", step: 5, min: 0, max: 180, unit: "deg" },
    { key: "compareUvs", label: "Compare UVs", step: 1, min: 0, max: 1, integer: true, unit: "", options: ["Off", "On"] },
    { key: "compareMaterials", label: "Compare Materials", step: 1, min: 0, max: 1, integer: true, unit: "", options: ["Off", "On"] },
  ],
};

export const LAST_OP_TITLES: Record<LastOpKind, string> = {
  extrude: "Extrude",
  extrudeMove: "Extrude",
  inset: "Inset",
  bevel: "Bevel",
  loopCut: "Loop Cut",
  spin: "Spin",
  trisToQuads: "Tris to Quads",
  mergeByDistance: "Merge by Distance",
  shrinkFatten: "Shrink/Fatten",
  extrudeIndividual: "Extrude Individual Faces",
  extrudeNormals: "Extrude Along Normals",
  smartUv: "Smart UV Project",
  cubeProject: "Cube Projection",
  seamUnwrap: "Unwrap",
};


export type LastOpParams = Record<string, number>;

/** Per-node data some operators need to re-run (the spin centre "Origin" is the node pivot). */
export interface LastOpContext {
  pivot?: Vec3;
  /** Edit Mode hidden face ids (excluded when an operator works on the whole mesh). */
  hidden?: ReadonlySet<string>;
  /** Material for quads stitched along loose edges (vertex / edge extrusion). */
  materialId?: string;
  /** Texture size and node scale the UV unwrap operators pack into. */
  uv?: { texW: number; texH: number; scale: Vec3 };
}

export const SMART_UV_DEFAULTS: LastOpParams = { angle: 66, margin: 1 };
export const UNWRAP_DEFAULTS: LastOpParams = { margin: 1 };

export const TRIS_TO_QUADS_PARAMS: LastOpParams = {
  faceAngle: TRIS_TO_QUADS_DEFAULTS.faceAngle,
  shapeAngle: TRIS_TO_QUADS_DEFAULTS.shapeAngle,
  compareUvs: 1,
  compareMaterials: 1,
};

export const MERGE_BY_DISTANCE_DEFAULT = 0.01;

export const SPIN_DEFAULTS: LastOpParams = { steps: 12, angle: 360, axis: 1, center: 0 };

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
  params: LastOpParams,
  ctx: LastOpContext = {}
): LastOpResult | null {
  const none: ElementSelection = { vertices: [], edges: [], faces: [] };
  if (kind === "trisToQuads") {
    const picked = facesFromSelection(mesh, granularity, sel);
    const ids = picked ?? mesh.faces.filter((f) => !ctx.hidden?.has(f.id)).map((f) => f.id);
    const res = trisToQuads(mesh, ids, {
      faceAngle: params.faceAngle,
      shapeAngle: params.shapeAngle,
      compareUvs: Math.round(params.compareUvs ?? 1) === 1,
      compareMaterials: Math.round(params.compareMaterials ?? 1) === 1,
    });
    if (res.mergedCount === 0) return null;
    // Merged quads plus whatever triangles stayed selected.
    const present = new Set(res.mesh.faces.map((f) => f.id));
    const keep = ids.filter((id) => present.has(id));
    return { mesh: res.mesh, granularity: "face", selection: { ...none, faces: keep } };
  }
  if (kind === "smartUv" || kind === "cubeProject" || kind === "seamUnwrap") {
    const picked = facesFromSelection(mesh, granularity, sel);
    const ids = picked ?? mesh.faces.filter((f) => !ctx.hidden?.has(f.id)).map((f) => f.id);
    if (ids.length === 0) return null;
    const out = clonePolyMeshData(mesh);
    const uv = {
      texW: ctx.uv?.texW ?? 64,
      texH: ctx.uv?.texH ?? 64,
      paddingPx: Math.round(params.margin ?? 1),
      scale: ctx.uv?.scale,
    };
    const set = new Set(ids);
    if (kind === "smartUv") smartUvUnwrap(out, set, params.angle ?? SMART_UV_DEFAULTS.angle, uv);
    else if (kind === "cubeProject") cubeProjectUnwrap(out, set, uv);
    else seamUnwrap(out, set, uv);
    return { mesh: out, granularity, selection: sel };
  }
  if (kind === "spin") {
    const profile = spinProfileEdges(mesh, granularity, sel);
    if (profile.length === 0) return null;
    const center = Math.round(params.center ?? 0) === 1 ? profileCentroid(mesh, profile) : (ctx.pivot ?? [0, 0, 0]);
    const res = spinEdges(mesh, profile, {
      steps: params.steps ?? SPIN_DEFAULTS.steps,
      angleDeg: params.angle ?? SPIN_DEFAULTS.angle,
      axis: spinAxisFromIndex(params.axis ?? 1),
      center,
    });
    if (!res) return null;
    return { mesh: res.mesh, granularity: "face", selection: { ...none, faces: res.newFaceIds } };
  }
  if (kind === "mergeByDistance") {
    if (granularity === "object") return null;
    const res = mergeByDistance(mesh, granularity, sel, params.distance ?? MERGE_BY_DISTANCE_DEFAULT);
    if (res.weldedCount === 0) return null;
    return {
      mesh: res.mesh,
      granularity,
      selection: granularity === "vertex" ? { ...none, vertices: res.vertices } : { ...none },
    };
  }
  if (kind === "shrinkFatten") {
    const verts = collectAffectedVertexIndices(mesh, granularity, sel.vertices, sel.edges, sel.faces);
    if (verts.length === 0) return null;
    return { mesh: shrinkFatten(mesh, verts, params.distance ?? 0), granularity, selection: sel };
  }
  if (kind === "extrudeIndividual") {
    if (sel.faces.length === 0) return null;
    const res = extrudeIndividualFaces(mesh, sel.faces, params.distance ?? 0);
    if (res.extrudedFaceIds.length === 0) return null;
    return { mesh: res.mesh, granularity: "face", selection: { ...none, faces: res.extrudedFaceIds } };
  }
  if (kind === "extrudeNormals") {
    if (sel.faces.length === 0) return null;
    const res = extrudeFaces(mesh, sel.faces, 0);
    if (res.extrudedFaceIds.length === 0) return null;
    const caps = new Set(res.extrudedFaceIds);
    const verts = collectAffectedVertexIndices(res.mesh, "face", [], [], res.extrudedFaceIds);
    return {
      mesh: shrinkFatten(res.mesh, verts, params.distance ?? 0, caps),
      granularity: "face",
      selection: { ...none, faces: res.extrudedFaceIds },
    };
  }
  if (kind === "extrude") {
    if (sel.faces.length === 0) return null;
    const res = extrudeFaces(mesh, sel.faces, params.distance ?? 0);
    if (res.extrudedFaceIds.length === 0) return null;
    return { mesh: res.mesh, granularity: "face", selection: { ...none, faces: res.extrudedFaceIds } };
  }
  if (kind === "extrudeMove") {
    if (granularity !== "vertex" && granularity !== "edge") return null;
    const res = extrudeVerticesAndEdges(
      mesh,
      granularity,
      sel.vertices,
      sel.edges,
      ctx.materialId ?? mesh.faces[0]?.materialId ?? DEFAULT_MODEL3D_MATERIAL_ID
    );
    if (res.newVertices.length === 0) return null;
    const moved = transformMeshVertices(res.mesh, res.newVertices, {
      translation: [params.x ?? 0, params.y ?? 0, params.z ?? 0],
    });
    return {
      mesh: moved,
      granularity,
      selection:
        granularity === "vertex"
          ? { ...none, vertices: res.newVertices }
          : { ...none, edges: res.newEdges },
    };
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
  if (kind === "loopCut") {
    const seed = sel.edges[0];
    if (!seed) return null;
    const ring = findEdgeRing(mesh, [seed]);
    const res = applyEdgeRingCut(mesh, ring, params.cuts ?? 1, params.factor ?? 0);
    if (res.cutFaceCount === 0) return null;
    return { mesh: res.mesh, granularity: "edge", selection: { ...none, edges: res.newEdges } };
  }
  const width = params.width ?? 0;
  if (granularity === "edge" && sel.edges.length > 0) {
    const res = bevelEdges(mesh, sel.edges, width, params.segments ?? 1);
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
      merged,
      {
        pivot: node.transform.pivot,
        hidden: new Set(m.hiddenFaces[op.nodeId] ?? []),
        materialId: node.mesh.faces[0]?.materialId ?? m.materials[0]?.id ?? DEFAULT_MODEL3D_MATERIAL_ID,
        uv: (() => {
          const tex = resolveMaterialTextureSize(node.mesh.faces[0]?.materialId);
          return { texW: tex.width, texH: tex.height, scale: node.transform.scale };
        })(),
      }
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
