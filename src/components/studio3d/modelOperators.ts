import {
  deselectAllElements,
  deleteSelectedMeshElements,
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
  mergeSelectedAtCenter,
  revealHiddenElements,
  selectAllElements,
  selectLinkedFromSelection,
  separateSelectedElements,
  setEditGranularity,
  toggleEditMode,
} from "../../engine/model3d/editMode";
import { falloffLabel } from "../../engine/model3d/proportional";
import { snapTargetLabel } from "../../engine/model3d/snapTargets";
import { useEditorStore } from "../../store/editorStore";
import {
  requestBoxSelect,
  requestModal,
  requestSelectLinkedAtCursor,
  type ModalRequestKind,
} from "./three/modalBridge";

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
  { id: "merge", title: "Merge at Center", category: "Edit Mode", shortcut: "M", keywords: ["weld"], run: mergeSelectedAtCenter },
  { id: "delete", title: "Delete Elements", category: "Edit Mode", shortcut: "X", keywords: ["remove"], run: () => { if (!deleteSelectedMeshElements()) say("Nothing selected to delete"); } },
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
];

/** Operators that only make sense in one mode. */
const EDIT_ONLY = new Set([
  "extrude", "inset", "bevel", "loopCut", "subdivide", "subdivideSmooth", "trisToQuads", "triangulate", "selectTriangles", "selectQuads", "knife", "spin", "edgeSlide", "vertexSlide", "merge", "delete", "fill", "separate", "hide",
  "hideUnselected", "reveal", "proportional", "proportionalConnected", "selectLinkedPick", "selectLinked", "grow", "shrink",
]);
const OBJECT_ONLY = new Set(["joinObjects", "duplicateObjects"]);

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
