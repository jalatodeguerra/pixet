import { exitEditMode, isEditMode } from "../../engine/model3d/editMode";
import { mutateModel3D } from "../../engine/model3d/model3dActions";
import {
  DEFAULT_IMPORT_OPTIONS,
  importSceneIntoEngine,
  type ImportResult,
  type ImportScalePreset,
  type ModelImportOptions,
} from "../../engine/model3d/modelImport";
import { useEditorStore } from "../../store/editorStore";
import {
  MODEL_IMPORT_ACCEPT,
  findModelFile,
  loadImportedScene,
} from "./three/modelImporter";
import { requestFrameSelection } from "./three/modalBridge";

/** User-adjustable import settings (shared by File menu, Shift+A, F3, drag and drop, sidebar). */
export interface ImportPrefs {
  scalePreset: ImportScalePreset;
  metersPerPixel: number;
  recombineQuads: boolean;
}

const prefs: ImportPrefs = {
  scalePreset: DEFAULT_IMPORT_OPTIONS.scalePreset,
  metersPerPixel: 1 / 16,
  recombineQuads: DEFAULT_IMPORT_OPTIONS.recombineQuads,
};

export function getImportPrefs(): ImportPrefs {
  return { ...prefs };
}

export function setImportPrefs(patch: Partial<ImportPrefs>): void {
  Object.assign(prefs, patch);
}

function say(message: string): void {
  useEditorStore.getState().setStatusMessage(message);
}

/** True for a file the importer can start from (used by drag and drop). */
export function isImportableModelFile(file: File): boolean {
  return /\.(glb|gltf|obj)$/i.test(file.name);
}

function describe(fileName: string, res: ImportResult): string {
  const s = res.stats;
  const parts = [`Imported ${fileName}: ${s.meshNodes} mesh${s.meshNodes === 1 ? "" : "es"}`];
  if (s.groupNodes > 0) parts.push(`${s.groupNodes} group${s.groupNodes === 1 ? "" : "s"}`);
  parts.push(`${s.faces} faces`);
  if (s.mergedQuads > 0) parts.push(`${s.mergedQuads} tri pairs joined to quads`);
  let msg = parts.join(", ");
  if (s.missingUvPolygons > 0) msg += ` · ${s.missingUvPolygons} face(s) without UVs (try Unwrap)`;
  if (s.droppedPolygons > 0) msg += ` · ${s.droppedPolygons} degenerate face(s) dropped`;
  if (res.warnings.length > 0) msg += ` · ${res.warnings.join(" ")}`;
  return msg;
}

/**
 * Imports a model into the low-poly 3D scene as one undo step, selects the new objects and
 * frames them. `files` is the model file plus optional companions (.bin, .mtl, textures).
 */
export async function importModelFiles(files: readonly File[]): Promise<boolean> {
  const found = findModelFile(files);
  if (!found) {
    say("Import 3D Model: pick a .glb, .gltf or .obj file");
    return false;
  }
  say(`Importing ${found.file.name}...`);
  try {
    const { scene, fileName } = await loadImportedScene(files);
    const st = useEditorStore.getState();
    if (st.workspaceMode !== "studio3d") st.setWorkspaceMode("studio3d");
    if (st.studio3d.workspaceKind !== "lowpoly3d") st.patchStudio3D({ workspaceKind: "lowpoly3d" });
    if (isEditMode()) exitEditMode();
    const options: ModelImportOptions = {
      scalePreset: prefs.scalePreset,
      metersPerPixel: prefs.metersPerPixel,
      recombineQuads: prefs.recombineQuads,
      defaultTexSize: {
        width: Math.max(1, st.canvasWidth),
        height: Math.max(1, st.canvasHeight),
      },
    };
    const res = mutateModel3D("Import 3D Model", (engine) => importSceneIntoEngine(engine, scene, options));
    if (res.nodeIds.length === 0) {
      say(`Import 3D Model: ${fileName} has no meshes${res.warnings.length ? ` · ${res.warnings.join(" ")}` : ""}`);
      return false;
    }
    say(describe(fileName, res));
    // The viewport rebuilds its scene on the version bump; frame once it has.
    window.setTimeout(() => requestFrameSelection(), 80);
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    say(`Import 3D Model failed: ${message}`);
    return false;
  }
}

/** Opens a file picker (multi-select: a .gltf plus its .bin / textures, or an .obj plus .mtl / textures). */
export function pickAndImportModel(): void {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.accept = MODEL_IMPORT_ACCEPT;
  input.setAttribute("data-testid", "m3d-import-input");
  input.onchange = () => {
    const files = Array.from(input.files ?? []);
    if (files.length > 0) void importModelFiles(files);
  };
  input.click();
}

/** Files dropped on the 3D viewport. Returns true when a model file was among them. */
export function importDroppedFiles(list: FileList | null): boolean {
  const files = Array.from(list ?? []);
  if (!files.some(isImportableModelFile)) return false;
  void importModelFiles(files);
  return true;
}

