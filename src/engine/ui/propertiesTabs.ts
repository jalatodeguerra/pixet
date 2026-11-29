// Blender-style Properties editor tab model for the 3D Studio low-poly
// sidebar. Pure and React-free so it can be unit tested with `node --test`.
import type { Model3DSubMode } from "../model3d/types.ts";

export type PropertiesTabId =
  | "tool"
  | "scene"
  | "object"
  | "modifiers"
  | "sprite"
  | "data"
  | "material"
  | "animation"
  | "output";

/** Display order of the tab strip (top to bottom). */
export const PROPERTIES_TAB_ORDER: readonly PropertiesTabId[] = [
  "tool",
  "scene",
  "object",
  "modifiers",
  "sprite",
  "data",
  "material",
  "animation",
  "output",
];

export const PROPERTIES_TAB_LABELS: Record<PropertiesTabId, string> = {
  tool: "Tool",
  scene: "Scene",
  object: "Object",
  modifiers: "Modifiers",
  sprite: "Sprite",
  data: "Data",
  material: "Material",
  animation: "Animation",
  output: "Output",
};

/** Tab strip gaps, mirroring Blender's grouped icon columns. */
export const PROPERTIES_TAB_GROUPS: readonly (readonly PropertiesTabId[])[] = [
  ["tool"],
  ["scene"],
  ["object", "modifiers", "sprite", "data", "material"],
  ["animation", "output"],
];

export const DEFAULT_PROPERTIES_TAB: Record<Model3DSubMode, PropertiesTabId> = {
  model: "object",
  tile: "tool",
  uv: "data",
  paint: "tool",
  animate: "animation",
  bake: "output",
};

export interface PropertiesNodeInfo {
  kind: string;
  sprite?: unknown;
}

export interface PropertiesContext {
  subMode: Model3DSubMode;
  node: PropertiesNodeInfo | null | undefined;
}

export function isPropertiesTabId(v: unknown): v is PropertiesTabId {
  return typeof v === "string" && (PROPERTIES_TAB_ORDER as readonly string[]).includes(v);
}

export function isPropertiesTabVisible(
  tab: PropertiesTabId,
  ctx: PropertiesContext
): boolean {
  const { subMode, node } = ctx;
  switch (tab) {
    case "tool":
      return subMode === "model" || subMode === "tile" || subMode === "paint";
    case "scene":
      return subMode === "model";
    case "object":
      return true;
    case "modifiers":
      return subMode === "model" && !!node && (node.kind === "mesh" || node.kind === "cuboid");
    case "sprite":
      return subMode === "model" && !!node && !!node.sprite;
    case "data":
      if (subMode === "uv") return true;
      return subMode === "model" && !!node && (node.kind === "mesh" || node.kind === "cuboid");
    case "material":
      return subMode === "uv";
    case "animation":
      return subMode === "animate";
    case "output":
      return subMode === "bake";
  }
}

export function visiblePropertiesTabs(ctx: PropertiesContext): PropertiesTabId[] {
  return PROPERTIES_TAB_ORDER.filter((t) => isPropertiesTabVisible(t, ctx));
}

/**
 * Pick the tab to show: the remembered one for the sub-mode, else the
 * sub-mode default, falling back to the first visible tab when that one is
 * hidden for the current selection.
 */
export function resolvePropertiesTab(
  ctx: PropertiesContext,
  remembered?: PropertiesTabId | null
): PropertiesTabId {
  const visible = visiblePropertiesTabs(ctx);
  if (remembered && visible.includes(remembered)) return remembered;
  const def = DEFAULT_PROPERTIES_TAB[ctx.subMode];
  if (def && visible.includes(def)) return def;
  return visible[0] ?? "object";
}

// ---------------------------------------------------------------------------
// Persisted state (part of the panel layout)

export interface PropertiesPrefs {
  /** Last chosen tab per sub-mode. */
  tabs: Partial<Record<Model3DSubMode, PropertiesTabId>>;
  /** Collapsed section ids; only `true` entries are stored. */
  collapsed: Record<string, true>;
}

export function createDefaultPropertiesPrefs(): PropertiesPrefs {
  return { tabs: {}, collapsed: {} };
}

const SUB_MODES: readonly Model3DSubMode[] = [
  "model",
  "tile",
  "uv",
  "paint",
  "animate",
  "bake",
];

/** Tolerant parser: missing/invalid input (old saved layouts) yields defaults. */
export function sanitizePropertiesPrefs(raw: unknown): PropertiesPrefs {
  const out = createDefaultPropertiesPrefs();
  if (!raw || typeof raw !== "object") return out;
  const src = raw as { tabs?: unknown; collapsed?: unknown };
  if (src.tabs && typeof src.tabs === "object") {
    for (const m of SUB_MODES) {
      const v = (src.tabs as Record<string, unknown>)[m];
      if (isPropertiesTabId(v)) out.tabs[m] = v;
    }
  }
  if (src.collapsed && typeof src.collapsed === "object") {
    for (const [k, v] of Object.entries(src.collapsed)) {
      if (v === true && k.length > 0 && k.length <= 80) out.collapsed[k] = true;
    }
  }
  return out;
}

export function setPropertiesTab(
  prefs: PropertiesPrefs,
  subMode: Model3DSubMode,
  tab: PropertiesTabId
): PropertiesPrefs {
  if (prefs.tabs[subMode] === tab) return prefs;
  return { ...prefs, tabs: { ...prefs.tabs, [subMode]: tab } };
}

export function toggleSectionCollapsed(
  prefs: PropertiesPrefs,
  sectionId: string
): PropertiesPrefs {
  const collapsed = { ...prefs.collapsed };
  if (collapsed[sectionId]) delete collapsed[sectionId];
  else collapsed[sectionId] = true;
  return { ...prefs, collapsed };
}
