import { create } from "zustand";

/** Quick menus that open over the 3D viewport at the mouse. */
export type ViewportPopupKind = "context" | "add" | "shading" | "delete" | "merge" | "extrude" | "apply" | "origin" | "unwrap" | "edgeMenu";

interface ViewportPopupState {
  popup: { kind: ViewportPopupKind; x: number; y: number } | null;
  open: (kind: ViewportPopupKind, x: number, y: number) => void;
  close: () => void;
}

export const useViewportPopup = create<ViewportPopupState>((set) => ({
  popup: null,
  open: (kind, x, y) => set({ popup: { kind, x, y } }),
  close: () => set({ popup: null }),
}));

/** Last mouse position over the 3D viewport, and the viewport's rect (for keyboard-opened menus). */
let lastPointer: [number, number] | null = null;
let stageEl: HTMLElement | null = null;

export function trackViewportPointer(x: number, y: number, stage: HTMLElement | null): void {
  lastPointer = [x, y];
  if (stage) stageEl = stage;
}

export function registerViewportStage(stage: HTMLElement | null): void {
  stageEl = stage;
}

/**
 * Opens a quick menu where the mouse is (Shift+A, Z, F3-launched entries).
 * Falls back to the viewport center when the mouse is not over the viewport.
 */
export function openViewportPopupAtMouse(kind: ViewportPopupKind): void {
  const rect = stageEl?.getBoundingClientRect();
  let x: number;
  let y: number;
  if (
    lastPointer &&
    (!rect ||
      (lastPointer[0] >= rect.left &&
        lastPointer[0] <= rect.right &&
        lastPointer[1] >= rect.top &&
        lastPointer[1] <= rect.bottom))
  ) {
    [x, y] = lastPointer;
  } else if (rect) {
    x = rect.left + rect.width / 2;
    y = rect.top + rect.height / 2;
  } else {
    x = window.innerWidth / 2;
    y = window.innerHeight / 2;
  }
  useViewportPopup.getState().open(kind, x, y);
}
