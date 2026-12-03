// Pure layouts for the 3D viewport's quick menus: the mode-aware right-click
// context menu and the Shift+A Add menu. Entries name operators by id; the UI
// (ViewportPopupMenu.tsx) resolves ids against MODEL_OPERATORS. React-free so
// the layouts can be unit tested with `node --test`.
import type { SelectionGranularity } from "./types.ts";

export type QuickMenuEntry =
  | { kind: "op"; id: string }
  | { kind: "separator" }
  | { kind: "header"; label: string };

const op = (id: string): QuickMenuEntry => ({ kind: "op", id });
const sep: QuickMenuEntry = { kind: "separator" };
const header = (label: string): QuickMenuEntry => ({ kind: "header", label });

/** Granularity of the viewport selection: "object" is Object Mode. */
export type ContextMenuMode = SelectionGranularity;

const OBJECT_MENU: readonly QuickMenuEntry[] = [
  header("Object"),
  op("toggleEdit"),
  sep,
  op("grab"),
  op("rotate"),
  op("scale"),
  sep,
  op("duplicateObjects"),
  op("joinObjects"),
  sep,
  op("applyMenu"),
  op("originMenu"),
  sep,
  op("shadeSmooth"),
  op("shadeFlat"),
  sep,
  op("addMenu"),
  op("shadingMenu"),
  sep,
  op("deleteObjects"),
];

const VERTEX_MENU: readonly QuickMenuEntry[] = [
  header("Vertex"),
  op("extrude"),
  op("bevel"),
  op("merge"),
  op("fill"),
  sep,
  op("vertexSlide"),
  op("shrinkFatten"),
  op("subdivide"),
  sep,
  op("selectLinked"),
  op("selectNonManifold"),
  op("separate"),
  op("hide"),
  op("reveal"),
  sep,
  op("unwrapMenu"),
  sep,
  op("dissolveVertices"),
  op("delete"),
];

const EDGE_MENU: readonly QuickMenuEntry[] = [
  header("Edge"),
  op("extrude"),
  op("bevel"),
  op("loopCut"),
  op("edgeSlide"),
  op("fill"),
  sep,
  op("subdivide"),
  op("knife"),
  op("merge"),
  op("shrinkFatten"),
  sep,
  op("selectLinked"),
  op("selectBoundaryLoop"),
  op("selectNonManifold"),
  op("separate"),
  op("hide"),
  op("reveal"),
  sep,
  op("edgeMenu"),
  op("unwrapMenu"),
  sep,
  op("dissolveEdges"),
  op("delete"),
];

const FACE_MENU: readonly QuickMenuEntry[] = [
  header("Face"),
  op("extrude"),
  op("extrudeMenu"),
  op("inset"),
  op("bevel"),
  op("shrinkFatten"),
  sep,
  op("subdivide"),
  op("subdivideSmooth"),
  op("trisToQuads"),
  op("triangulate"),
  op("spin"),
  op("knife"),
  sep,
  op("shadeSmooth"),
  op("shadeFlat"),
  op("flipNormals"),
  op("recalcNormals"),
  sep,
  op("merge"),
  op("selectLinked"),
  op("selectBoundaryLoop"),
  op("separate"),
  op("hide"),
  op("reveal"),
  sep,
  op("unwrapMenu"),
  sep,
  op("dissolveFaces"),
  op("delete"),
];

/** Right-click menu for the current mode (Object Mode, or Edit Mode vertex / edge / face). */
export function contextMenuEntries(mode: ContextMenuMode): readonly QuickMenuEntry[] {
  switch (mode) {
    case "object":
      return OBJECT_MENU;
    case "vertex":
      return VERTEX_MENU;
    case "edge":
      return EDGE_MENU;
    case "face":
      return FACE_MENU;
  }
}

/** Every operator id the quick menus reference (the UI checks these exist). */
export function allContextMenuOperatorIds(): string[] {
  const ids = new Set<string>();
  for (const mode of ["object", "vertex", "edge", "face"] as const) {
    for (const e of contextMenuEntries(mode)) if (e.kind === "op") ids.add(e.id);
  }
  return [...ids];
}

/**
 * Drops separators that would sit at the top, bottom, right after a header, or
 * next to another separator (after unavailable entries were filtered out).
 */
export function tidyMenuEntries(entries: readonly QuickMenuEntry[]): QuickMenuEntry[] {
  const out: QuickMenuEntry[] = [];
  for (const e of entries) {
    if (e.kind === "separator") {
      const prev = out[out.length - 1];
      if (!prev || prev.kind !== "op") continue;
    }
    out.push(e);
  }
  while (out.length > 0 && out[out.length - 1].kind !== "op") out.pop();
  return out;
}

/** Keeps the popup inside the window: returns the top-left corner to use. */
export function clampMenuPosition(
  x: number,
  y: number,
  width: number,
  height: number,
  viewW: number,
  viewH: number,
  margin = 4
): [number, number] {
  const left = Math.max(margin, Math.min(x, viewW - width - margin));
  const top = Math.max(margin, Math.min(y, viewH - height - margin));
  return [left, top];
}
