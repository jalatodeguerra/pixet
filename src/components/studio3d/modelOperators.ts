import {
  applyTransformSelected,
  deleteMeshElementsAs,
  selectBoundaryLoopAction,
  selectNonManifoldAction,
  setOriginSelected,
  deselectAllElements,
  dissolveSelectedElements,
  flipNormalsSelected,
  hasEditSelection,
  mergeSelected,
  mergeSelectedByDistance,
  recalculateNormalsSelected,
  shadeSelected,
  duplicateSelectedElements,
  duplicateSelectedObjects,
  fillOrBridgeSelectedElements,
  growOrShrinkSelection,
  hideSelectedElements,
  invertElementSelection,
  isEditMode,
  joinSelectedObjects,
  subdivideSelected,
  subdivideSmoothSelected,
  spinSelected,
  trisToQuadsSelected,
  triangulateSelected,
  selectFacesBySidesAction,
  revealHiddenElements,
  selectAllElements,
  selectLinkedFromSelection,
  separateSelectedElements,
  setEditGranularity,
  toggleEditMode,
} from "../../engine/model3d/editMode";
import { pixelEngine } from "../../engine/document/PixelEngine";
import { DEFAULT_MODEL3D_MATERIAL_ID } from "../../engine/model3d/Model3DEngine";
import { mutateModel3D } from "../../engine/model3d/model3dActions";
import {
  PRIMITIVE_CATALOG,
  STARTER_TEMPLATE_CATALOG,
  createPrimitiveNode,
  instantiateStarterTemplate,
  type PrimitiveKind,
  type StarterTemplateKind,
} from "../../engine/model3d/primitives";
import { falloffLabel } from "../../engine/model3d/proportional";
import {
  isOrthographicView,
  numpadViewAction,
  projectionTogglePatch,
} from "../../engine/model3d/studio3dViewOptions";
import { snapTargetLabel } from "../../engine/model3d/snapTargets";
import { useEditorStore } from "../../store/editorStore";
import {
  requestBoxSelect,
  requestCircleSelect,
  requestFrameSelection,
  requestModal,
  requestSelectLinkedAtCursor,
  type ModalRequestKind,
} from "./three/modalBridge";
import { applyStudio3DCameraPreset } from "./studio3dActions";
import {
  clearAllSeamsAction,
  cubeProjectionAction,
  followActiveQuadsAction,
  markSeamAction,
  normalizeTexelDensityAction,
  projectFromViewAction,
  seamUnwrapAction,
  smartUvProjectAction,
  snapUvsToPixelsAction,
} from "./uvActions";
import { pickAndImportModel } from "./importModelActions";
import { openViewportPopupAtMouse } from "./viewportPopups";

/**
 * The Model sub-mode's operators, in one list. The keymap (modelModeKeys.ts)
 * dispatches the same functions; this list feeds the F3 operator search and the
 * Ctrl+K palette with name + shortcut.
 */

export const MODEL_OPERATOR_CATEGORIES = ["Edit Mode", "Object Mode", "Model"] as const;

export interface ModelOperator {
  id: string;
  title: string;
  category: (typeof MODEL_OPERATOR_CATEGORIES)[number];
  /** Display-only shortcut text. */
  shortcut: string;
  keywords?: string[];
  run: () => void;
}

function say(message: string): void {
  useEditorStore.getState().setStatusMessage(message);
}

/** Starts a modal operator; a refusal reason goes to the status bar. */
export function startModelModal(kind: ModalRequestKind): void {
  const reason = requestModal(kind);
  if (reason) say(reason);
}

/** Shift+D: duplicate, then grab. Cancelling the grab keeps the duplicate. */
export function duplicateAndGrab(): void {
  const ok = isEditMode() ? duplicateSelectedElements() : duplicateSelectedObjects();
  if (ok) startModelModal("grab");
}

/** O: proportional editing on / off (applies to G / R / S in Edit Mode). */
export function toggleProportionalEditing(): void {
  const st = useEditorStore.getState();
  const next = !st.studio3d.proportional;
  st.patchStudio3D({ proportional: next });
  say(next ? `Proportional editing on · ${falloffLabel(st.studio3d.proportionalFalloff)}` : "Proportional editing off");
}

/** Alt+O: measure proportional falloff along edges ("connected only") instead of in a straight line. */
export function toggleProportionalConnected(): void {
  const st = useEditorStore.getState();
  const next = !st.studio3d.proportionalConnected;
  st.patchStudio3D({ proportionalConnected: next });
  say(next ? "Proportional falloff: connected only" : "Proportional falloff: all vertices in radius");
}

/** Shift+Tab: snapping on / off (Ctrl inverts it while held in a modal). */
export function toggleSnapping(): void {
  const st = useEditorStore.getState();
  const next = !st.studio3d.snapEnabled;
  st.patchStudio3D({ snapEnabled: next });
  say(next ? `Snapping on · ${snapTargetLabel(st.studio3d.snapTarget)}` : "Snapping off");
}

export function startLinkedAtCursor(): void {
  const reason = requestSelectLinkedAtCursor();
  if (reason) say(reason);
}

export function startBoxSelect(): void {
  const reason = requestBoxSelect();
  if (reason) say(reason);
}

/** C: circle select brush (Edit Mode). */
export function startCircleSelect(): void {
  const reason = requestCircleSelect();
  if (reason) say(reason);
}

/** Alt+Z: X-Ray on / off. Meshes turn semi-transparent and Edit Mode selection reaches back-side elements. */
export function toggleXRay(): void {
  const st = useEditorStore.getState();
  const next = !st.studio3d.xray;
  st.patchStudio3D({ xray: next });
  say(next ? "X-Ray on — selection reaches through the mesh" : "X-Ray off");
}

/** Solid shading cavity / ridge highlights on / off. */
export function toggleCavity(): void {
  const st = useEditorStore.getState();
  const next = !st.studio3d.cavity;
  st.patchStudio3D({ cavity: next });
  say(next ? "Cavity shading on" : "Cavity shading off");
}

/** Numpad 5: Perspective <-> Orthographic (same as the header's Persp button). */
export function toggleProjection(): void {
  const st = useEditorStore.getState();
  const ortho = isOrthographicView(st.studio3d.gridMode, st.studio3d.perspective);
  st.patchStudio3D(projectionTogglePatch(ortho));
  say(ortho ? "Perspective view" : "Orthographic view");
}

/** /: isolate the selected objects (view-only, not saved, not undoable); again restores everything. */
export function toggleLocalView(): void {
  const st = useEditorStore.getState();
  if (st.studio3d.localViewNodeIds) {
    st.patchStudio3D({ localViewNodeIds: null });
    say("Local View off");
    requestFrameSelection();
    return;
  }
  const ids = [...pixelEngine.model3d.selectedNodeIds];
  if (ids.length === 0) {
    say("Select an object to isolate in Local View");
    return;
  }
  st.patchStudio3D({ localViewNodeIds: ids });
  say(`Local View — ${ids.length} object(s) · press / to restore`);
  requestFrameSelection();
}

/** Numpad view keys: Front / Right / Top (Ctrl: Back / Left / Bottom), 5 projection, / Local View. */
export function runNumpadView(code: string, ctrl: boolean): boolean {
  const action = numpadViewAction(code, ctrl);
  if (!action) return false;
  if (action.kind === "view") {
    applyStudio3DCameraPreset(action.preset);
    say(`${action.label} view`);
  } else if (action.kind === "projection") toggleProjection();
  else toggleLocalView();
  return true;
}

/** Ctrl+A (Object Mode): the Apply menu at the mouse. */
export function openApplyMenu(): void {
  openViewportPopupAtMouse("apply");
}

/** U (Edit Mode): the UV Unwrap menu at the mouse. */
export function openUnwrapMenu(): void {
  openViewportPopupAtMouse("unwrap");
}

/** Ctrl+E (Edit Mode): the Edge menu (Mark / Clear Seam) at the mouse. */
export function openEdgeMenu(): void {
  openViewportPopupAtMouse("edgeMenu");
}

/** Object > Set Origin: the menu at the mouse. */
export function openOriginMenu(): void {
  openViewportPopupAtMouse("origin");
}

/**
 * Adds a primitive as a new object (parented to the active group, if any) and
 * selects it. Edit Mode is left first, so the new object is what you work on next.
 */
export function addPrimitiveObject(kind: PrimitiveKind): void {
  if (isEditMode()) toggleEditMode();
  const eng = pixelEngine.model3d;
  const active = eng.activeNodeId ? eng.getNode(eng.activeNodeId) : undefined;
  const label = PRIMITIVE_CATALOG.find((p) => p.kind === kind)?.label ?? kind;
  mutateModel3D(`Add ${label}`, (m) => {
    const node = createPrimitiveNode(kind, {
      name: `${label} ${m.nodes.length + 1}`,
      materialId: m.materials[0]?.id ?? DEFAULT_MODEL3D_MATERIAL_ID,
      parentId: active?.kind === "group" ? active.id : null,
    });
    m.addNode(node);
  });
  say(`Added ${label}`);
}

export function addGroupObject(): void {
  if (isEditMode()) toggleEditMode();
  mutateModel3D("Add Group", (m) => {
    m.addGroup({ name: `Group ${m.nodes.length + 1}` });
  });
  say("Added Group");
}

export function addStarterTemplate(kind: StarterTemplateKind): void {
  if (isEditMode()) toggleEditMode();
  const label = STARTER_TEMPLATE_CATALOG.find((t) => t.kind === kind)?.label ?? kind;
  mutateModel3D(`Instantiate ${label}`, (m) => {
    instantiateStarterTemplate(m, kind);
  });
  say(`Added starter template: ${label}`);
}

/** X / Delete in Object Mode: delete the selected objects. */
export function deleteSelectedObjects(): void {
  const ids = [...pixelEngine.model3d.selectedNodeIds];
  if (ids.length === 0) {
    say("Nothing selected to delete");
    return;
  }
  mutateModel3D("Delete Nodes", (m) => {
    m.deleteNodes(ids);
  });
  say(`Deleted ${ids.length} object(s)`);
}

/** X (Edit Mode): the Delete menu at the mouse (Vertices, Edges, Faces, Only Faces, Dissolve ...). */
export function openDeleteMenu(): void {
  if (!hasEditSelection()) {
    say("Nothing selected to delete");
    return;
  }
  openViewportPopupAtMouse("delete");
}

/** M: the Merge menu at the mouse. */
export function openMergeMenu(): void {
  if (!hasEditSelection()) {
    say("Select the vertices to merge first");
    return;
  }
  openViewportPopupAtMouse("merge");
}

/** Alt+E: the Extrude menu at the mouse. */
export function openExtrudeMenu(): void {
  openViewportPopupAtMouse("extrude");
}

/** Face Orientation overlay (front blue, back red) on / off. */
export function toggleFaceOrientation(): void {
  const st = useEditorStore.getState();
  const next = !st.studio3d.faceOrientation;
  st.patchStudio3D({ faceOrientation: next });
  say(next ? "Face Orientation overlay on — blue is front, red is back" : "Face Orientation overlay off");
}

/** Shift+A: the Add menu at the mouse. */
export function openAddMenu(): void {
  openViewportPopupAtMouse("add");
}

/** Z: the shading popover at the mouse. */
export function openShadingMenu(): void {
  openViewportPopupAtMouse("shading");
}

export const MODEL_OPERATORS: ModelOperator[] = [
  { id: "extrude", title: "Extrude", category: "Edit Mode", shortcut: "E", keywords: ["pull", "vertices", "edges", "faces"], run: () => startModelModal("extrude") },
  { id: "inset", title: "Inset Faces", category: "Edit Mode", shortcut: "I", run: () => startModelModal("inset") },
  { id: "bevel", title: "Bevel Edges / Vertices", category: "Edit Mode", shortcut: "Ctrl+B", keywords: ["chamfer"], run: () => startModelModal("bevel") },
  { id: "loopCut", title: "Loop Cut", category: "Edit Mode", shortcut: "Ctrl+R", keywords: ["edge ring", "cut", "knife"], run: () => startModelModal("loopcut") },
  { id: "subdivide", title: "Subdivide", category: "Edit Mode", shortcut: "", keywords: ["split", "faces", "edges"], run: subdivideSelected },
  { id: "subdivideSmooth", title: "Subdivide Smooth", category: "Edit Mode", shortcut: "", keywords: ["catmull", "clark", "round", "subsurf", "faces"], run: subdivideSmoothSelected },
  { id: "trisToQuads", title: "Tris to Quads", category: "Edit Mode", shortcut: "Alt+J", keywords: ["join triangles", "quadify", "merge triangles", "quad"], run: trisToQuadsSelected },
  { id: "triangulate", title: "Triangulate Faces", category: "Edit Mode", shortcut: "", keywords: ["triangles", "split quads", "tris"], run: triangulateSelected },
  { id: "selectTriangles", title: "Select Triangles", category: "Edit Mode", shortcut: "", keywords: ["faces by sides", "tris", "select all by trait"], run: () => selectFacesBySidesAction(3) },
  { id: "selectQuads", title: "Select Quads", category: "Edit Mode", shortcut: "", keywords: ["faces by sides", "select all by trait"], run: () => selectFacesBySidesAction(4) },
  { id: "knife", title: "Knife", category: "Edit Mode", shortcut: "K", keywords: ["cut", "slice", "split"], run: () => startModelModal("knife") },
  { id: "spin", title: "Spin", category: "Edit Mode", shortcut: "", keywords: ["lathe", "revolve", "rotate", "profile", "screw"], run: spinSelected },
  { id: "edgeSlide", title: "Edge Slide", category: "Edit Mode", shortcut: "G G", keywords: ["slide", "loop", "move along"], run: () => startModelModal("slide") },
  { id: "vertexSlide", title: "Vertex Slide", category: "Edit Mode", shortcut: "Shift+V", keywords: ["slide", "move along"], run: () => startModelModal("vslide") },
  { id: "proportional", title: "Toggle Proportional Editing", category: "Edit Mode", shortcut: "O", keywords: ["falloff", "soft", "influence"], run: toggleProportionalEditing },
  { id: "proportionalConnected", title: "Toggle Proportional Connected Only", category: "Edit Mode", shortcut: "Alt+O", keywords: ["falloff", "geodesic", "edges"], run: toggleProportionalConnected },
  { id: "merge", title: "Merge…", category: "Edit Mode", shortcut: "M", keywords: ["weld", "menu", "center", "collapse", "distance"], run: openMergeMenu },
  { id: "mergeCenter", title: "Merge at Center", category: "Edit Mode", shortcut: "", keywords: ["weld", "join vertices"], run: () => mergeSelected("center") },
  { id: "mergeFirst", title: "Merge at First", category: "Edit Mode", shortcut: "", keywords: ["weld", "join vertices"], run: () => mergeSelected("first") },
  { id: "mergeLast", title: "Merge at Last", category: "Edit Mode", shortcut: "", keywords: ["weld", "join vertices", "active"], run: () => mergeSelected("last") },
  { id: "mergeCollapse", title: "Collapse", category: "Edit Mode", shortcut: "", keywords: ["merge", "weld", "islands", "edges to vertices"], run: () => mergeSelected("collapse") },
  { id: "mergeByDistance", title: "Merge by Distance", category: "Edit Mode", shortcut: "", keywords: ["remove doubles", "weld", "threshold", "merge"], run: mergeSelectedByDistance },
  { id: "delete", title: "Delete…", category: "Edit Mode", shortcut: "X", keywords: ["remove", "menu", "dissolve"], run: openDeleteMenu },
  { id: "deleteVertices", title: "Delete Vertices", category: "Edit Mode", shortcut: "", keywords: ["remove"], run: () => { deleteMeshElementsAs("vertices"); } },
  { id: "deleteEdges", title: "Delete Edges", category: "Edit Mode", shortcut: "", keywords: ["remove"], run: () => { deleteMeshElementsAs("edges"); } },
  { id: "deleteFaces", title: "Delete Faces", category: "Edit Mode", shortcut: "", keywords: ["remove"], run: () => { deleteMeshElementsAs("faces"); } },
  { id: "deleteOnlyFaces", title: "Delete Only Faces", category: "Edit Mode", shortcut: "", keywords: ["remove", "keep edges", "wire"], run: () => { deleteMeshElementsAs("onlyFaces"); } },
  { id: "dissolve", title: "Dissolve Selection", category: "Edit Mode", shortcut: "Ctrl+X", keywords: ["remove", "merge faces", "clean"], run: () => { dissolveSelectedElements(); } },
  { id: "dissolveVertices", title: "Dissolve Vertices", category: "Edit Mode", shortcut: "", keywords: ["remove", "clean"], run: () => { dissolveSelectedElements("vertices"); } },
  { id: "dissolveEdges", title: "Dissolve Edges", category: "Edit Mode", shortcut: "", keywords: ["remove", "edge loop", "merge faces"], run: () => { dissolveSelectedElements("edges"); } },
  { id: "dissolveFaces", title: "Dissolve Faces", category: "Edit Mode", shortcut: "", keywords: ["remove", "merge faces", "join faces"], run: () => { dissolveSelectedElements("faces"); } },
  { id: "shrinkFatten", title: "Shrink/Fatten", category: "Edit Mode", shortcut: "Alt+S", keywords: ["offset", "thicken", "inflate", "normals", "push", "pull"], run: () => startModelModal("shrinkfatten") },
  { id: "extrudeMenu", title: "Extrude…", category: "Edit Mode", shortcut: "Alt+E", keywords: ["menu", "along normals", "individual", "faces"], run: openExtrudeMenu },
  { id: "extrudeNormals", title: "Extrude Faces Along Normals", category: "Edit Mode", shortcut: "", keywords: ["region", "shrink fatten", "offset"], run: () => startModelModal("extrudenormals") },
  { id: "extrudeIndividual", title: "Extrude Individual Faces", category: "Edit Mode", shortcut: "", keywords: ["spikes", "fingers", "stubs", "separate"], run: () => startModelModal("extrudeindividual") },
  { id: "recalcNormals", title: "Recalculate Normals Outside", category: "Edit Mode", shortcut: "Shift+N", keywords: ["normals", "outward", "orient", "winding"], run: recalculateNormalsSelected },
  { id: "flipNormals", title: "Flip Normals", category: "Edit Mode", shortcut: "", keywords: ["reverse", "winding", "invert faces"], run: flipNormalsSelected },
  { id: "shadeSmooth", title: "Shade Smooth", category: "Model", shortcut: "", keywords: ["smooth shading", "normals", "round"], run: () => shadeSelected(true) },
  { id: "shadeFlat", title: "Shade Flat", category: "Model", shortcut: "", keywords: ["flat shading", "faceted", "hard normals"], run: () => shadeSelected(false) },
  { id: "faceOrientation", title: "Toggle Face Orientation", category: "Model", shortcut: "", keywords: ["overlay", "front", "back", "blue", "red", "normals"], run: toggleFaceOrientation },
  { id: "fill", title: "Fill / Bridge", category: "Edit Mode", shortcut: "F", keywords: ["face", "bridge"], run: fillOrBridgeSelectedElements },
  { id: "separate", title: "Separate Selection", category: "Edit Mode", shortcut: "P", keywords: ["split"], run: separateSelectedElements },
  { id: "duplicate", title: "Duplicate Geometry", category: "Edit Mode", shortcut: "Shift+D", keywords: ["copy"], run: duplicateAndGrab },
  { id: "hide", title: "Hide Selected", category: "Edit Mode", shortcut: "H", run: () => hideSelectedElements(false) },
  { id: "hideUnselected", title: "Hide Unselected", category: "Edit Mode", shortcut: "Shift+H", keywords: ["isolate"], run: () => hideSelectedElements(true) },
  { id: "reveal", title: "Reveal Hidden", category: "Edit Mode", shortcut: "Alt+H", keywords: ["unhide", "show"], run: revealHiddenElements },
  { id: "selectLinkedPick", title: "Select Linked Under Cursor", category: "Edit Mode", shortcut: "L", run: startLinkedAtCursor },
  { id: "selectLinked", title: "Select Linked", category: "Edit Mode", shortcut: "Ctrl+L", run: selectLinkedFromSelection },
  { id: "grow", title: "Grow Selection", category: "Edit Mode", shortcut: "Ctrl+Numpad +", keywords: ["more", "expand"], run: () => growOrShrinkSelection(1) },
  { id: "shrink", title: "Shrink Selection", category: "Edit Mode", shortcut: "Ctrl+Numpad -", keywords: ["less", "contract"], run: () => growOrShrinkSelection(-1) },
  { id: "vertexMode", title: "Vertex Select Mode", category: "Edit Mode", shortcut: "1", run: () => setEditGranularity("vertex") },
  { id: "edgeMode", title: "Edge Select Mode", category: "Edit Mode", shortcut: "2", run: () => setEditGranularity("edge") },
  { id: "faceMode", title: "Face Select Mode", category: "Edit Mode", shortcut: "3", run: () => setEditGranularity("face") },
  { id: "deleteObjects", title: "Delete Objects", category: "Object Mode", shortcut: "X", keywords: ["remove"], run: deleteSelectedObjects },
  { id: "importModel", title: "Import 3D Model…", category: "Model", shortcut: "", keywords: ["glb", "gltf", "obj", "blender", "open", "file", "load", "mesh"], run: pickAndImportModel },
  { id: "addMenu", title: "Add…", category: "Model", shortcut: "Shift+A", keywords: ["primitive", "mesh", "cube", "cuboid", "sphere", "cylinder", "plane", "vertex", "sprite", "group", "template"], run: openAddMenu },
  { id: "shadingMenu", title: "Shading…", category: "Model", shortcut: "Z", keywords: ["solid", "unlit", "flat", "ps1", "pbr", "wire", "wireframe"], run: openShadingMenu },
  { id: "joinObjects", title: "Join Objects", category: "Object Mode", shortcut: "Ctrl+J", keywords: ["merge", "combine"], run: joinSelectedObjects },
  { id: "duplicateObjects", title: "Duplicate Objects", category: "Object Mode", shortcut: "Shift+D", keywords: ["copy"], run: duplicateAndGrab },
  { id: "toggleEdit", title: "Toggle Edit Mode", category: "Model", shortcut: "Tab", keywords: ["object mode"], run: toggleEditMode },
  { id: "grab", title: "Grab / Move", category: "Model", shortcut: "G", keywords: ["translate"], run: () => startModelModal("grab") },
  { id: "rotate", title: "Rotate", category: "Model", shortcut: "R", run: () => startModelModal("rotate") },
  { id: "scale", title: "Scale", category: "Model", shortcut: "S", run: () => startModelModal("scale") },
  { id: "snap", title: "Toggle Snapping", category: "Model", shortcut: "Shift+Tab", keywords: ["magnet", "vertex", "edge", "face", "increment"], run: toggleSnapping },
  { id: "boxSelect", title: "Box Select", category: "Model", shortcut: "B", run: startBoxSelect },
  { id: "selectAll", title: "Select All", category: "Model", shortcut: "A", run: selectAllElements },
  { id: "deselectAll", title: "Deselect All", category: "Model", shortcut: "Alt+A", run: deselectAllElements },
  { id: "invert", title: "Invert Selection", category: "Model", shortcut: "Ctrl+I", run: invertElementSelection },
  { id: "applyMenu", title: "Apply…", category: "Object Mode", shortcut: "Ctrl+A", keywords: ["transform", "bake", "freeze", "location", "rotation", "scale"], run: openApplyMenu },
  { id: "applyLocation", title: "Apply Location", category: "Object Mode", shortcut: "", keywords: ["transform", "bake", "freeze", "position"], run: () => applyTransformSelected("location") },
  { id: "applyRotation", title: "Apply Rotation", category: "Object Mode", shortcut: "", keywords: ["transform", "bake", "freeze"], run: () => applyTransformSelected("rotation") },
  { id: "applyScale", title: "Apply Scale", category: "Object Mode", shortcut: "", keywords: ["transform", "bake", "freeze", "size"], run: () => applyTransformSelected("scale") },
  { id: "applyAll", title: "Apply All Transforms", category: "Object Mode", shortcut: "", keywords: ["transform", "bake", "freeze", "location", "rotation", "scale"], run: () => applyTransformSelected("all") },
  { id: "originMenu", title: "Set Origin…", category: "Object Mode", shortcut: "", keywords: ["pivot", "origin", "center", "bottom", "geometry"], run: openOriginMenu },
  { id: "originGeometry", title: "Origin to Geometry", category: "Object Mode", shortcut: "", keywords: ["set origin", "pivot", "center", "bounding box"], run: () => setOriginSelected("geometry") },
  { id: "originBottom", title: "Origin to Bottom Center", category: "Object Mode", shortcut: "", keywords: ["set origin", "pivot", "feet", "floor", "godot"], run: () => setOriginSelected("bottom") },
  { id: "geometryToOrigin", title: "Geometry to Origin", category: "Object Mode", shortcut: "", keywords: ["set origin", "pivot", "center", "move mesh"], run: () => setOriginSelected("geometryToOrigin") },
  { id: "unwrapMenu", title: "UV Unwrap…", category: "Edit Mode", shortcut: "U", keywords: ["uv", "unwrap", "projection", "seam", "texture"], run: openUnwrapMenu },
  { id: "uvUnwrap", title: "Unwrap (Seams)", category: "Edit Mode", shortcut: "", keywords: ["uv", "seam", "conformal", "lscm", "flatten"], run: seamUnwrapAction },
  { id: "uvSmart", title: "Smart UV Project", category: "Edit Mode", shortcut: "", keywords: ["uv", "unwrap", "angle", "island", "pack"], run: smartUvProjectAction },
  { id: "uvCube", title: "Cube Projection", category: "Edit Mode", shortcut: "", keywords: ["uv", "unwrap", "box", "blocky"], run: cubeProjectionAction },
  { id: "uvView", title: "Project from View", category: "Edit Mode", shortcut: "", keywords: ["uv", "unwrap", "camera", "front", "side"], run: projectFromViewAction },
  { id: "uvFollowActive", title: "Follow Active Quads", category: "Edit Mode", shortcut: "", keywords: ["uv", "unwrap", "strip", "straighten", "rows", "road", "pipe"], run: followActiveQuadsAction },
  { id: "uvNormalizeDensity", title: "Normalize Texel Density", category: "Edit Mode", shortcut: "", keywords: ["uv", "pixels per unit", "ppu", "scale", "islands", "texel"], run: () => normalizeTexelDensityAction("edit") },
  { id: "uvSnapPixels", title: "Snap UVs to Pixels", category: "Edit Mode", shortcut: "", keywords: ["uv", "round", "pixel perfect", "grid"], run: () => snapUvsToPixelsAction("edit") },
  { id: "edgeMenu", title: "Edge…", category: "Edit Mode", shortcut: "Ctrl+E", keywords: ["menu", "seam", "crease"], run: openEdgeMenu },
  { id: "markSeam", title: "Mark Seam", category: "Edit Mode", shortcut: "", keywords: ["uv", "cut", "edge", "unwrap"], run: () => markSeamAction(true) },
  { id: "clearSeam", title: "Clear Seam", category: "Edit Mode", shortcut: "", keywords: ["uv", "edge", "unwrap", "remove"], run: () => markSeamAction(false) },
  { id: "clearAllSeams", title: "Clear All Seams", category: "Edit Mode", shortcut: "", keywords: ["uv", "edge", "unwrap", "remove", "reset"], run: clearAllSeamsAction },
  { id: "circleSelect", title: "Circle Select", category: "Edit Mode", shortcut: "C", keywords: ["brush", "paint selection", "lasso"], run: startCircleSelect },
  { id: "selectBoundaryLoop", title: "Select Boundary Loop", category: "Edit Mode", shortcut: "", keywords: ["outline", "border", "hole", "open edges", "region"], run: selectBoundaryLoopAction },
  { id: "selectNonManifold", title: "Select Non-Manifold", category: "Edit Mode", shortcut: "", keywords: ["holes", "open edges", "loose", "wire", "cleanup", "watertight", "export"], run: selectNonManifoldAction },
  { id: "xray", title: "Toggle X-Ray", category: "Model", shortcut: "Alt+Z", keywords: ["see through", "transparent", "wireframe", "back faces", "occluded"], run: toggleXRay },
  { id: "cavity", title: "Toggle Cavity Shading", category: "Model", shortcut: "", keywords: ["ridge", "crease", "edge highlight", "solid", "shading"], run: toggleCavity },
  { id: "localView", title: "Toggle Local View", category: "Model", shortcut: "/", keywords: ["isolate", "solo", "hide others", "numpad"], run: toggleLocalView },
  { id: "projection", title: "Toggle Perspective / Orthographic", category: "Model", shortcut: "Numpad 5", keywords: ["camera", "persp", "ortho", "view"], run: toggleProjection },
  { id: "viewFront", title: "View: Front", category: "Model", shortcut: "Numpad 1", keywords: ["camera", "numpad"], run: () => { runNumpadView("Numpad1", false); } },
  { id: "viewBack", title: "View: Back", category: "Model", shortcut: "Ctrl+Numpad 1", keywords: ["camera", "numpad"], run: () => { runNumpadView("Numpad1", true); } },
  { id: "viewRight", title: "View: Right", category: "Model", shortcut: "Numpad 3", keywords: ["camera", "numpad", "side"], run: () => { runNumpadView("Numpad3", false); } },
  { id: "viewLeft", title: "View: Left", category: "Model", shortcut: "Ctrl+Numpad 3", keywords: ["camera", "numpad", "side"], run: () => { runNumpadView("Numpad3", true); } },
  { id: "viewTop", title: "View: Top", category: "Model", shortcut: "Numpad 7", keywords: ["camera", "numpad", "plan"], run: () => { runNumpadView("Numpad7", false); } },
  { id: "viewBottom", title: "View: Bottom", category: "Model", shortcut: "Ctrl+Numpad 7", keywords: ["camera", "numpad"], run: () => { runNumpadView("Numpad7", true); } },
];

/** Operators that only make sense in one mode. */
const EDIT_ONLY = new Set([
  "extrude", "inset", "bevel", "loopCut", "subdivide", "subdivideSmooth", "trisToQuads", "triangulate", "selectTriangles", "selectQuads", "knife", "spin", "edgeSlide", "vertexSlide", "merge", "delete", "fill", "separate", "hide",
  "hideUnselected", "reveal", "proportional", "proportionalConnected", "selectLinkedPick", "selectLinked", "grow", "shrink",
  "mergeCenter", "mergeFirst", "mergeLast", "mergeCollapse", "mergeByDistance", "deleteVertices", "deleteEdges", "deleteFaces", "deleteOnlyFaces",
  "dissolve", "dissolveVertices", "dissolveEdges", "dissolveFaces", "shrinkFatten", "extrudeMenu", "extrudeNormals", "extrudeIndividual",
  "recalcNormals", "flipNormals", "circleSelect", "selectBoundaryLoop", "selectNonManifold",
  "unwrapMenu", "uvUnwrap", "uvSmart", "uvCube", "uvView", "uvFollowActive", "uvNormalizeDensity", "uvSnapPixels",
  "edgeMenu", "markSeam", "clearSeam", "clearAllSeams",
]);
const OBJECT_ONLY = new Set([
  "joinObjects", "duplicateObjects", "deleteObjects",
  "applyMenu", "applyLocation", "applyRotation", "applyScale", "applyAll",
  "originMenu", "originGeometry", "originBottom", "geometryToOrigin",
]);

/** True while the Model sub-mode of the low-poly 3D Studio is showing. */
export function inModelSubMode(): boolean {
  const st = useEditorStore.getState();
  return (
    st.workspaceMode === "studio3d" &&
    st.studio3d.workspaceKind === "lowpoly3d" &&
    st.studio3d.subMode === "model"
  );
}

export function isOperatorAvailable(op: ModelOperator): boolean {
  if (!inModelSubMode()) return false;
  const edit = isEditMode();
  if (EDIT_ONLY.has(op.id)) return edit;
  if (OBJECT_ONLY.has(op.id)) return !edit;
  if (op.id === "duplicate") return edit;
  return true;
}

/** F3: opens the searchable operator list. */
export function openOperatorSearch(): void {
  useEditorStore.getState().setCommandPaletteOpen(true, "model3d-operators");
}
