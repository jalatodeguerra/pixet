import {
  trisToQuadsSelected,
  deselectAllElements,
  fillOrBridgeSelectedElements,
  growOrShrinkSelection,
  hideSelectedElements,
  invertElementSelection,
  isEditMode,
  joinSelectedObjects,
  recalculateNormalsSelected,
  revealHiddenElements,
  selectAllElements,
  selectLinkedFromSelection,
  separateSelectedElements,
  setEditGranularity,
  toggleEditMode,
  dissolveSelectedElements,
  type EditGranularity,
} from "../../engine/model3d/editMode";
import { useEditorStore } from "../../store/editorStore";
import { requestBoxSelect, type ModalRequestKind } from "./three/modalBridge";
import {
  deleteSelectedObjects,
  duplicateAndGrab,
  openAddMenu,
  openDeleteMenu,
  openExtrudeMenu,
  openMergeMenu,
  openOperatorSearch,
  openShadingMenu,
  startLinkedAtCursor,
  startModelModal,
  toggleProportionalConnected,
  toggleProportionalEditing,
  toggleSnapping,
} from "./modelOperators";

const DIGIT_GRANULARITY: Record<string, EditGranularity> = {
  "1": "vertex",
  "2": "edge",
  "3": "face",
};

function say(message: string): void {
  useEditorStore.getState().setStatusMessage(message);
}

function start(kind: ModalRequestKind): void {
  startModelModal(kind);
}

/**
 * Blender-style keymap for the Model sub-mode (Object Mode / Edit Mode).
 * Called from App.tsx's global keydown before the generic 3D shortcuts.
 * Returns true when the key was consumed. Text inputs are filtered by the caller.
 *
 *   Tab           Object <-> Edit Mode          1 / 2 / 3   vertex / edge / face (enters Edit Mode)
 *   G / R / S     modal grab / rotate / scale   B           box select
 *                 inside a modal: X / Y / Z axis, Shift+X/Y/Z plane lock (G, S), press an axis again =
 *                 Local (Edit Mode: Normal), a third time clears; hold Shift = 0.1x precision;
 *                 header: Transform Orientation, Pivot Point (incl. Individual Origins)
 *   E / I         extrude verts, edges or faces / inset faces   Ctrl+B   bevel
 *                 (bevel: wheel / PageUp / PageDown = segments 1..6)
 *   Ctrl+Right-click  extrude to cursor (vertex / edge select)
 *   Ctrl+R        interactive loop cut          M           Merge menu: At Center / First / Last,
 *                 (hover an edge, wheel / PageUp/PageDown / digits = cuts, click, slide, click)
 *                                                Collapse, By Distance (threshold in Last Operation)
 *   G G           edge slide (G again inside a grab)   Shift+V   vertex slide
 *   A / Alt+A     select all / none             Ctrl+I      invert selection
 *   X             Edit Mode: Delete menu (Vertices, Edges, Faces, Only Faces, Dissolve Vertices /
 *                 Edges / Faces); Object Mode: delete objects          F   fill / bridge
 *   Ctrl+X        dissolve the selection (by select mode; keeps faces tris / quads)
 *   Alt+S         Shrink / Fatten (move along vertex normals; mouse or typed value)
 *   Alt+E         Extrude menu: Extrude Faces Along Normals, Extrude Individual Faces
 *   Shift+N       recalculate normals outside   (Flip Normals, Shade Smooth / Flat, Face Orientation: F3 / menus)
 *   Shift+A       Add menu at the mouse         Z           shading menu at the mouse
 *   Right-click   mode-aware context menu (a right-drag still pans)
 *   P             separate selection            Ctrl+J      join objects (Object Mode)
 *   Shift+D       duplicate + grab (Esc keeps the duplicate; Object Mode duplicates objects)
 *   H / Shift+H   hide selected / unselected    Alt+H       reveal hidden
 *   Alt+J         tris to quads (selected faces, or the whole mesh; options in Last Operation)
 *   L             select linked under cursor    Ctrl+L      select linked from selection
 *   Ctrl+Numpad+  grow selection                Ctrl+Numpad-  shrink selection
 *   O / Alt+O     proportional editing on / off / connected only (Edit Mode; header: falloff)
 *                 during G / R / S: wheel or PageUp/PageDown = radius, O toggles, circle shows the radius
 *   Shift+Tab     snapping on / off (header magnet + target: Increment, Vertex, Edge, Face,
 *                 Edge Center; With: Closest, Center, Active); Ctrl held in a modal inverts it
 *   K             knife (Edit Mode): click points on the surface (they snap to vertices and edge
 *                 midpoints within 10 px; Ctrl disables snapping), C = 45 degree angle constraint,
 *                 Z = cut through hidden faces, Backspace removes the last point,
 *                 Enter / Space confirm, Esc / right-click cancel
 *   F3            operator search (also: Spin, Subdivide Smooth) (Edit / Object Mode operators, Enter runs)
 *
 * Mouse (Edit Mode): click selects, Shift+click toggles, Ctrl+click selects the shortest
 * path from the active element, Alt+click on an edge selects its loop (Face mode: the face loop through quads),
 * Ctrl+Alt+click on an edge selects its ring.
 * Ctrl+= / Ctrl+- stay app zoom, so grow / shrink are numpad-only.
 */
export function handleModelModeKeyDown(e: KeyboardEvent): boolean {
  const ctrl = e.ctrlKey || e.metaKey;
  const edit = isEditMode();

  if (e.key === "F3" && !ctrl && !e.altKey && !e.shiftKey) {
    e.preventDefault();
    if (!e.repeat) openOperatorSearch();
    return true;
  }

  if (e.key === "Tab" && e.shiftKey && !ctrl && !e.altKey) {
    e.preventDefault();
    if (!e.repeat) toggleSnapping();
    return true;
  }

  // Alt+O (e.code: Alt composes a different e.key on some layouts) toggles connected-only falloff.
  if (e.altKey && !ctrl && !e.shiftKey && e.code === "KeyO" && edit) {
    e.preventDefault();
    if (!e.repeat) toggleProportionalConnected();
    return true;
  }

  if (e.key === "Tab" && !ctrl && !e.altKey && !e.shiftKey) {
    e.preventDefault();
    if (!e.repeat) toggleEditMode();
    return true;
  }

  // Alt+A uses e.code because Alt composes a different e.key on some layouts.
  if (e.altKey && !ctrl && !e.shiftKey && e.code === "KeyA") {
    e.preventDefault();
    if (!e.repeat) deselectAllElements();
    return true;
  }

  // Alt+H reveals hidden geometry (e.code: Alt composes a different e.key on some layouts).
  if (e.altKey && !ctrl && !e.shiftKey && e.code === "KeyJ" && edit) {
    e.preventDefault();
    if (!e.repeat) trisToQuadsSelected();
    return true;
  }

  // Alt+S (Shrink / Fatten) and Alt+E (Extrude menu) use e.code for the same reason.
  if (e.altKey && !ctrl && !e.shiftKey && e.code === "KeyS" && edit) {
    e.preventDefault();
    if (!e.repeat) start("shrinkfatten");
    return true;
  }
  if (e.altKey && !ctrl && !e.shiftKey && e.code === "KeyE" && edit) {
    e.preventDefault();
    if (!e.repeat) openExtrudeMenu();
    return true;
  }

  if (e.altKey && !ctrl && !e.shiftKey && e.code === "KeyH" && edit) {
    e.preventDefault();
    if (!e.repeat) revealHiddenElements();
    return true;
  }

  if (e.shiftKey && !ctrl && !e.altKey) {
    const k = e.key.toLowerCase();
    if (k === "a") {
      e.preventDefault();
      if (!e.repeat) openAddMenu();
      return true;
    }
    if (k === "d") {
      e.preventDefault();
      if (!e.repeat) duplicateAndGrab();
      return true;
    }
    if (k === "v" && edit) {
      e.preventDefault();
      if (!e.repeat) start("vslide");
      return true;
    }
    if (k === "h" && edit) {
      e.preventDefault();
      if (!e.repeat) hideSelectedElements(true);
      return true;
    }
    if (k === "n" && edit) {
      e.preventDefault();
      if (!e.repeat) recalculateNormalsSelected();
      return true;
    }
    return false;
  }

  if (e.altKey || e.shiftKey) return false;

  const key = e.key.toLowerCase();

  if (ctrl && (e.code === "NumpadAdd" || e.code === "NumpadSubtract")) {
    e.preventDefault(); // also stops the browser zoom
    if (edit && !e.repeat) growOrShrinkSelection(e.code === "NumpadAdd" ? 1 : -1);
    return true;
  }

  if (ctrl) {
    if (key === "j") {
      e.preventDefault(); // browsers open Downloads on Ctrl+J
      if (!e.repeat) {
        if (edit) say("Join works in Object Mode — press Tab first");
        else joinSelectedObjects();
      }
      return true;
    }
    if (!edit) {
      // Ctrl+R is loop cut in Edit Mode; in Object Mode swallow it so muscle memory
      // never reloads the page.
      if (key === "r") {
        e.preventDefault();
        say("Loop cut works in Edit Mode — press Tab first");
        return true;
      }
      return false;
    }
    if (key === "b") {
      e.preventDefault();
      if (!e.repeat) start("bevel");
      return true;
    }
    if (key === "r") {
      e.preventDefault();
      if (!e.repeat) start("loopcut");
      return true;
    }
    if (key === "i") {
      e.preventDefault();
      if (!e.repeat) invertElementSelection();
      return true;
    }
    if (key === "l") {
      e.preventDefault();
      if (!e.repeat) selectLinkedFromSelection();
      return true;
    }
    if (key === "x") {
      e.preventDefault();
      if (!e.repeat) dissolveSelectedElements();
      return true;
    }
    return false;
  }

  const granularity = DIGIT_GRANULARITY[e.key];
  if (granularity) {
    e.preventDefault();
    if (!e.repeat) setEditGranularity(granularity);
    return true;
  }
  // "4" used to be Face select; Face is 3 now. Swallow it so it never reaches Draw shortcuts.
  if (e.key === "4") {
    e.preventDefault();
    return true;
  }

  switch (key) {
    case "g":
    case "r":
    case "s": {
      e.preventDefault();
      if (!e.repeat) start(key === "g" ? "grab" : key === "r" ? "rotate" : "scale");
      return true;
    }
    case "b": {
      e.preventDefault();
      if (!e.repeat) {
        const reason = requestBoxSelect();
        if (reason) say(reason);
      }
      return true;
    }
    case "a": {
      e.preventDefault();
      if (!e.repeat) selectAllElements();
      return true;
    }
    case "z": {
      e.preventDefault();
      if (!e.repeat) openShadingMenu();
      return true;
    }
    default:
      break;
  }

  if (!edit && key === "x") {
    e.preventDefault();
    if (!e.repeat) deleteSelectedObjects();
    return true;
  }

  if (!edit) {
    // E / I / M / X only act on geometry; in Object Mode they must not trigger gizmo or Draw shortcuts.
    if (key === "e" || key === "i" || key === "m" || key === "o" || key === "x" || key === "f" || key === "p" || key === "h" || key === "l") {
      e.preventDefault();
      return true;
    }
    return false;
  }

  switch (key) {
    case "e":
      e.preventDefault();
      if (!e.repeat) start("extrude");
      return true;
    case "i":
      e.preventDefault();
      if (!e.repeat) start("inset");
      return true;
    case "k":
      e.preventDefault();
      if (!e.repeat) start("knife");
      return true;
    case "o":
      e.preventDefault();
      if (!e.repeat) toggleProportionalEditing();
      return true;
    case "m":
      e.preventDefault();
      if (!e.repeat) openMergeMenu();
      return true;
    case "x":
      e.preventDefault();
      if (!e.repeat) openDeleteMenu();
      return true;
    case "f":
      e.preventDefault();
      if (!e.repeat) fillOrBridgeSelectedElements();
      return true;
    case "p":
      e.preventDefault();
      if (!e.repeat) separateSelectedElements();
      return true;
    case "h":
      e.preventDefault();
      if (!e.repeat) hideSelectedElements(false);
      return true;
    case "l":
      e.preventDefault();
      if (!e.repeat) startLinkedAtCursor();
      return true;
    default:
      return false;
  }
}
