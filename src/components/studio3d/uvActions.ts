import { pixelEngine } from "../../engine/document/PixelEngine.ts";
import { useEditorStore } from "../../store/editorStore.ts";
import { requestViewAxes } from "./three/modalBridge.ts";
import { requireEditableMesh } from "../../engine/model3d/editMode.ts";
import {
  recordLastOperation,
  SMART_UV_DEFAULTS,
  UNWRAP_DEFAULTS,
  type LastOpKind,
  type LastOpParams,
} from "../../engine/model3d/lastOperation.ts";
import type { ElementSelection } from "../../engine/model3d/meshSelect.ts";
import { clonePolyMeshData } from "../../engine/model3d/Model3DEngine.ts";
import { mutateModel3D } from "../../engine/model3d/model3dActions.ts";
import { facesFromSelection } from "../../engine/model3d/quadOps.ts";
import type { ModelNode, PolyMeshData } from "../../engine/model3d/types.ts";
import { resolveMaterialTextureSize } from "../../engine/model3d/uvTexSize.ts";
import {
  cubeProjectUnwrap,
  followActiveQuads,
  markSeams,
  normalizeTexelDensity,
  packUvIslands,
  projectFromViewUnwrap,
  seamEdgesFromSelection,
  seamUnwrap,
  smartUvUnwrap,
  snapUvsToPixels,
  uvIslandFaceIds,
  weldUvs,
  activeSeamKeys,
  setSeams,
  type UnwrapContext,
  type UnwrapResult,
} from "../../engine/model3d/uvUnwrap.ts";

/**
 * Store-connected UV operators: the Edit Mode U menu (Cube Projection, Smart UV Project, Project
 * from View, Follow Active Quads, Unwrap), Mark / Clear Seam, and the UV drawer's Normalize Texel
 * Density / Snap to Pixels / Select Island / Weld. Every mutation goes through mutateModel3D.
 */

function say(message: string): void {
  useEditorStore.getState().setStatusMessage(message);
}

function currentSelection(nodeId: string): ElementSelection {
  const eng = pixelEngine.model3d;
  return {
    vertices: [...(eng.selectedVertices[nodeId] ?? [])],
    edges: (eng.selectedEdges[nodeId] ?? []).map(([a, b]): [number, number] => [a, b]),
    faces: [...(eng.selectedFaces[nodeId] ?? [])],
  };
}

interface UvTarget {
  node: ModelNode & { mesh: PolyMeshData };
  /** Faces to work on; null = every face (nothing selected). */
  faceIds: Set<string> | null;
  texW: number;
  texH: number;
}

/** Active mesh + the faces an UV operator should touch (selected faces, or every visible face). */
function uvTarget(source: "edit" | "drawer"): UvTarget | null {
  const node = requireEditableMesh();
  if (!node) return null;
  const eng = pixelEngine.model3d;
  const hidden = new Set(eng.hiddenFaces[node.id] ?? []);
  const sel = currentSelection(node.id);
  let ids: string[] | null;
  if (source === "drawer") ids = sel.faces.length > 0 ? sel.faces : null;
  else {
    const gran = eng.selectionGranularity;
    ids = gran === "object" ? null : facesFromSelection(node.mesh, gran, sel);
    const hasSel = sel.vertices.length + sel.edges.length + sel.faces.length > 0;
    if (hasSel && (!ids || ids.length === 0) && gran !== "object") {
      say("Select whole faces — no complete face is selected");
      return null;
    }
  }
  const pool = (ids ?? node.mesh.faces.map((f) => f.id)).filter((id) => !hidden.has(id));
  if (pool.length === 0) {
    say("Nothing to unwrap — every face is hidden");
    return null;
  }
  const first = node.mesh.faces.find((f) => f.id === pool[0]);
  const tex = resolveMaterialTextureSize(first?.materialId);
  return { node, faceIds: ids ? new Set(pool) : hidden.size > 0 ? new Set(pool) : null, texW: tex.width, texH: tex.height };
}

function unwrapCtx(t: UvTarget, margin: number): UnwrapContext {
  return { texW: t.texW, texH: t.texH, paddingPx: margin, scale: t.node.transform.scale };
}

function describe(res: UnwrapResult): string {
  const parts = [`${res.islandCount} island${res.islandCount === 1 ? "" : "s"}`, `${res.faceCount} face${res.faceCount === 1 ? "" : "s"}`];
  if (res.packScale < 0.999) parts.push(`shrunk to ${Math.round(res.packScale * 100)}% to fit`);
  return parts.join(", ");
}

function runProjection(
  label: string,
  lastKind: LastOpKind | null,
  params: LastOpParams,
  run: (mesh: PolyMeshData, t: UvTarget) => UnwrapResult
): void {
  const t = uvTarget("edit");
  if (!t) return;
  const sel = currentSelection(t.node.id);
  const gran = pixelEngine.model3d.selectionGranularity;
  let res: UnwrapResult | null = null;
  mutateModel3D(label, (m) => {
    const n = m.getNode(t.node.id);
    if (!n || n.kind !== "mesh" || !n.mesh) return;
    const mesh = clonePolyMeshData(n.mesh);
    res = run(mesh, t);
    m.updateNode(n.id, { mesh });
  });
  const done = res as UnwrapResult | null;
  if (!done || done.faceCount === 0) {
    say(`${label}: nothing to unwrap`);
    return;
  }
  if (lastKind) {
    recordLastOperation({ kind: lastKind, nodeId: t.node.id, params, label, granularity: gran, selection: sel });
  }
  say(`${label}: ${describe(done)}${done.overflow > 0 ? ` (${done.overflow} did not fit)` : ""}`);
}

export function cubeProjectionAction(): void {
  const params = { ...UNWRAP_DEFAULTS };
  runProjection("Cube Projection", "cubeProject", params, (mesh, t) =>
    cubeProjectUnwrap(mesh, t.faceIds, unwrapCtx(t, params.margin))
  );
}

export function smartUvProjectAction(): void {
  const params = { ...SMART_UV_DEFAULTS };
  runProjection("Smart UV Project", "smartUv", params, (mesh, t) =>
    smartUvUnwrap(mesh, t.faceIds, params.angle, unwrapCtx(t, params.margin))
  );
}

export function projectFromViewAction(): void {
  const node = requireEditableMesh();
  if (!node) return;
  const axes = requestViewAxes(node.id);
  if (!axes) {
    say("Project from View needs the 3D viewport");
    return;
  }
  runProjection("Project from View", null, {}, (mesh, t) =>
    projectFromViewUnwrap(mesh, t.faceIds, axes.right, axes.up, unwrapCtx(t, 1))
  );
}

export function seamUnwrapAction(): void {
  const params = { ...UNWRAP_DEFAULTS };
  const node = requireEditableMesh();
  if (node && activeSeamKeys(node.mesh).size === 0) {
    say("No seams marked — unwrapping the selection as one island (Ctrl+E > Mark Seam first to cut it open)");
  }
  runProjection("Unwrap", "seamUnwrap", params, (mesh, t) =>
    seamUnwrap(mesh, t.faceIds, unwrapCtx(t, params.margin))
  );
}

/** Follow Active Quads from the active (last selected) face, across the selected quads. */
export function followActiveQuadsAction(): void {
  const eng = pixelEngine.model3d;
  const node = requireEditableMesh();
  if (!node) return;
  const sel = currentSelection(node.id);
  const activeId = eng.selectionGranularity === "face" ? sel.faces[sel.faces.length - 1] : undefined;
  if (!activeId) {
    say("Follow Active Quads: select faces in Face mode — the last selected face is the active one");
    return;
  }
  const t = uvTarget("edit");
  if (!t) return;
  let placed = 0;
  let skipped = 0;
  mutateModel3D("Follow Active Quads", (m) => {
    const n = m.getNode(t.node.id);
    if (!n || n.kind !== "mesh" || !n.mesh) return;
    const mesh = clonePolyMeshData(n.mesh);
    const res = followActiveQuads(mesh, t.faceIds, activeId, {
      texW: t.texW,
      texH: t.texH,
      scale: n.transform.scale,
    });
    placed = res.placed;
    skipped = res.skipped;
    if (placed > 0) m.updateNode(n.id, { mesh });
  });
  if (placed === 0) say("Follow Active Quads needs the active face to be a quad");
  else
    say(
      `Follow Active Quads: ${placed} quad${placed === 1 ? "" : "s"} straightened${skipped > 0 ? `, ${skipped} not reachable (triangles or disconnected)` : ""}`
    );
}

/** Ctrl+E > Mark Seam / Clear Seam on the selected edges (vertex / face selections map to their edges). */
export function markSeamAction(mark: boolean): void {
  const node = requireEditableMesh();
  if (!node) return;
  const eng = pixelEngine.model3d;
  const edges = seamEdgesFromSelection(node.mesh, eng.selectionGranularity, currentSelection(node.id));
  if (edges.length === 0) {
    say(mark ? "Select edges to mark as seams" : "Select edges to clear seams from");
    return;
  }
  let changed = 0;
  mutateModel3D(mark ? "Mark Seam" : "Clear Seam", (m) => {
    const n = m.getNode(node.id);
    if (!n || n.kind !== "mesh" || !n.mesh) return;
    const mesh = clonePolyMeshData(n.mesh);
    changed = markSeams(mesh, edges, mark);
    if (changed > 0) m.updateNode(n.id, { mesh });
  });
  say(
    changed === 0
      ? mark
        ? "Those edges are already seams"
        : "No seams on the selected edges"
      : `${mark ? "Marked" : "Cleared"} ${changed} seam edge${changed === 1 ? "" : "s"}`
  );
}

export function clearAllSeamsAction(): void {
  const node = requireEditableMesh();
  if (!node) return;
  if (activeSeamKeys(node.mesh).size === 0) {
    say("No seams to clear");
    return;
  }
  mutateModel3D("Clear All Seams", (m) => {
    const n = m.getNode(node.id);
    if (!n || n.kind !== "mesh" || !n.mesh) return;
    const mesh = clonePolyMeshData(n.mesh);
    setSeams(mesh, []);
    m.updateNode(n.id, { mesh });
  });
  say("Cleared all seams");
}

/** Normalize Texel Density: scale every UV island to one texel per world pixel, then re-pack without overlap. */
export function normalizeTexelDensityAction(source: "edit" | "drawer" = "edit"): void {
  const t = uvTarget(source);
  if (!t) return;
  const ppu = Math.max(1, pixelEngine.model3d.pixelsPerUnit);
  let islands = 0;
  let overflow = 0;
  mutateModel3D("Normalize Texel Density", (m) => {
    const n = m.getNode(t.node.id);
    if (!n || n.kind !== "mesh" || !n.mesh) return;
    const mesh = clonePolyMeshData(n.mesh);
    islands = normalizeTexelDensity(mesh, t.faceIds, {
      pixelsPerUnit: ppu,
      scale: n.transform.scale,
    });
    if (islands > 0) {
      overflow = packUvIslands(mesh, t.faceIds, { texW: t.texW, texH: t.texH, paddingPx: 1, allowShrink: false }).overflow;
      m.updateNode(n.id, { mesh });
    }
  });
  say(
    islands === 0
      ? "Texel density is already uniform"
      : `Texel density set to ${ppu} texels per world unit on ${islands} island${islands === 1 ? "" : "s"}${overflow > 0 ? ` — ${overflow} did not fit the texture` : ""}`
  );
}

export function snapUvsToPixelsAction(source: "edit" | "drawer" = "edit"): void {
  const t = uvTarget(source);
  if (!t) return;
  let changed = 0;
  mutateModel3D("Snap UVs to Pixels", (m) => {
    const n = m.getNode(t.node.id);
    if (!n || n.kind !== "mesh" || !n.mesh) return;
    const mesh = clonePolyMeshData(n.mesh);
    changed = snapUvsToPixels(mesh, t.faceIds);
    if (changed > 0) m.updateNode(n.id, { mesh });
  });
  say(changed === 0 ? "UVs already sit on whole pixels" : `Snapped ${changed} UV corner${changed === 1 ? "" : "s"} to pixels`);
}

export function weldUvsAction(): void {
  const t = uvTarget("drawer");
  if (!t) return;
  if (!t.faceIds) {
    say("Select the faces whose UVs should be welded");
    return;
  }
  let moved = 0;
  mutateModel3D("Weld UVs", (m) => {
    const n = m.getNode(t.node.id);
    if (!n || n.kind !== "mesh" || !n.mesh) return;
    const mesh = clonePolyMeshData(n.mesh);
    moved = weldUvs(mesh, t.faceIds);
    if (moved > 0) m.updateNode(n.id, { mesh });
  });
  say(moved === 0 ? "No UV corners to weld" : `Welded ${moved} UV corner${moved === 1 ? "" : "s"}`);
}

/** L in the UV drawer: select the whole UV island of the active (last selected) face. */
export function selectUvIslandAction(): void {
  const eng = pixelEngine.model3d;
  const id = eng.activeNodeId;
  const node = id ? eng.getNode(id) : undefined;
  if (!node || node.kind !== "mesh" || !node.mesh) return;
  const sel = eng.selectedFaces[node.id] ?? [];
  if (sel.length === 0) {
    say("Select a face first, then press L to select its UV island");
    return;
  }
  const hidden = new Set(eng.hiddenFaces[node.id] ?? []);
  const out = new Set<string>();
  for (const f of sel) for (const i of uvIslandFaceIds(node.mesh, f)) if (!hidden.has(i)) out.add(i);
  eng.selectedFaces[node.id] = [...out];
  if (eng.selectionGranularity !== "object") eng.setSelectionGranularity("face");
  useEditorStore.getState().bumpModel3DVersion();
  say(`Selected UV island (${out.size} face${out.size === 1 ? "" : "s"})`);
}
