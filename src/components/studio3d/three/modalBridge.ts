/**
 * Tiny React-free bridge between global keyboard handling (App.tsx) and the
 * three.js viewport, which owns the camera and therefore the modal operators
 * (G/R/S, E extrude, I inset, Ctrl+B bevel) and box select (B).
 *
 * The viewport registers handlers while mounted. Each start function returns
 * null when the operator started, or a user-facing reason string when it could
 * not (shown in the status bar by the caller).
 */

export type ModalRequestKind =
  | "grab"
  | "rotate"
  | "scale"
  | "inset"
  | "bevel"
  | "extrude"
  | "loopcut"
  | "slide"
  | "vslide"
  | "knife"
  | "shrinkfatten"
  | "extrudenormals"
  | "extrudeindividual";

export interface ModalBridgeHandlers {
  startModal(kind: ModalRequestKind): string | null;
  startBoxSelect(): string | null;
  /** C: brush-style circle select in Edit Mode. */
  startCircleSelect(): string | null;
  /** True while a modal operator or box select owns the keyboard and pointer. */
  isActive(): boolean;
}

let handlers: ModalBridgeHandlers | null = null;

/** Registers the viewport's handlers; returns an unregister function. */
export function registerModalBridge(next: ModalBridgeHandlers): () => void {
  handlers = next;
  return () => {
    if (handlers === next) handlers = null;
  };
}

export function requestModal(kind: ModalRequestKind): string | null {
  if (!handlers) return "Open the 3D viewport to use modal tools";
  return handlers.startModal(kind);
}

export function requestBoxSelect(): string | null {
  if (!handlers) return "Open the 3D viewport to use box select";
  return handlers.startBoxSelect();
}

export function requestCircleSelect(): string | null {
  if (!handlers) return "Open the 3D viewport to use circle select";
  return handlers.startCircleSelect();
}

export function isModalActive(): boolean {
  return handlers?.isActive() ?? false;
}

/** Pointer-dependent Edit Mode actions that need the viewport's camera and raycaster. */
export interface EditBridgeHandlers {
  /** L: select everything linked to the element under the cursor; null on success, else a reason. */
  selectLinkedAtCursor(): string | null;
  /** Frames the selected objects (or the whole scene) in the camera. */
  frameSelection(): void;
  /** Camera right / up directions expressed in the node's mesh space (Project from View); null when unknown. */
  getViewAxes(nodeId: string): { right: [number, number, number]; up: [number, number, number] } | null;
}

let editHandlers: EditBridgeHandlers | null = null;

export function registerEditBridge(next: EditBridgeHandlers): () => void {
  editHandlers = next;
  return () => {
    if (editHandlers === next) editHandlers = null;
  };
}

/** Frames the selection in the viewport; false when no 3D viewport is mounted. */
export function requestFrameSelection(): boolean {
  if (!editHandlers) return false;
  editHandlers.frameSelection();
  return true;
}

export function requestSelectLinkedAtCursor(): string | null {
  if (!editHandlers) return "Open the 3D viewport to use select linked";
  return editHandlers.selectLinkedAtCursor();
}

/** The camera's right / up axes in a node's mesh space, or null when no viewport is mounted. */
export function requestViewAxes(
  nodeId: string
): { right: [number, number, number]; up: [number, number, number] } | null {
  return editHandlers ? editHandlers.getViewAxes(nodeId) : null;
}
