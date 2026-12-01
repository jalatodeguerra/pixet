import {
  isLayerEffectivelyLocked,
  useEditorStore,
} from "../../store/editorStore.ts";
import type { RGBA } from "./PixelBuffer.ts";
import { pixelEngine } from "./PixelEngine.ts";
import { syncHistoryAndCelState } from "./historyActions.ts";

export interface PixelStampGroup {
  pixels: readonly { x: number; y: number }[];
  color: RGBA;
}

/**
 * Writes pixel groups (drawn in order, later groups on top) onto a layer's
 * cel as ONE undo step. Respects the active selection and alpha lock.
 */
export function commitPixelStamp(
  label: string,
  layerId: string,
  frameIndex: number,
  groups: readonly PixelStampGroup[]
): boolean {
  const state = useEditorStore.getState();
  const layer = state.layers.find((l) => l.id === layerId);
  if (!layer || layer.kind !== "raster") {
    state.setStatusMessage(`${label}: layer is no longer available`);
    return false;
  }
  if (isLayerEffectivelyLocked(state.layers, layer.id)) {
    state.setStatusMessage(`Layer "${layer.name}" is locked`);
    return false;
  }
  const owner = pixelEngine.resolveCelFrame(layerId, frameIndex);
  const cel = pixelEngine.getOrCreateCel(layerId, owner);
  const sel = pixelEngine.selection;
  const mask = sel && !sel.isEmpty() ? sel : null;

  pixelEngine.history.beginTransaction(layerId, owner, label);
  for (const group of groups) {
    for (const p of group.pixels) {
      if (p.x < 0 || p.y < 0 || p.x >= cel.width || p.y >= cel.height) continue;
      if (mask && !mask.contains(p.x, p.y)) continue;
      pixelEngine.history.capturePixelTile(cel, p.x, p.y);
      cel.setPixel(
        p.x,
        p.y,
        group.color[0],
        group.color[1],
        group.color[2],
        group.color[3],
        layer.alphaLock
      );
    }
  }
  if (pixelEngine.history.commitTransaction(cel)) {
    syncHistoryAndCelState(layerId, owner);
    pixelEngine.emitChange();
    state.setStatusMessage(`Applied ${label}`);
    return true;
  }
  pixelEngine.history.cancelTransaction();
  return false;
}
