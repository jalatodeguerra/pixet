import { pixelEngine } from "../document/PixelEngine.ts";
import { useEditorStore } from "../../store/editorStore.ts";
import { buildPaddedTilesetAtlas } from "./tilesetAtlas.ts";

/**
 * Texture size (px) a material's UVs address: the Draw canvas, the padded tileset atlas or the
 * embedded image. Same resolution the UV drawer and the viewport use.
 */
export function resolveMaterialTextureSize(materialId: string | undefined): { width: number; height: number } {
  const st = useEditorStore.getState();
  const fallback = { width: Math.max(1, st.canvasWidth), height: Math.max(1, st.canvasHeight) };
  const mat = pixelEngine.model3d.materials.find((m) => m.id === materialId) ?? pixelEngine.model3d.materials[0];
  if (!mat) return fallback;
  const src = mat.source;
  if (src.kind === "tileset") {
    const ts = pixelEngine.tilesetRegistry.tilesets.find((t) => t.id === src.tilesetId) ?? pixelEngine.tileset;
    const atlas = buildPaddedTilesetAtlas(ts);
    return { width: atlas.width, height: atlas.height };
  }
  if (src.kind === "embedded") {
    return { width: Math.max(1, src.width), height: Math.max(1, src.height) };
  }
  return fallback;
}
