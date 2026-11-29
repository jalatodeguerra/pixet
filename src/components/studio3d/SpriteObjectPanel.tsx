import { useState } from "react";
import { ChevronDown, ChevronRight, RefreshCw } from "lucide-react";
import type { ModelNode } from "../../engine/model3d/types";
import { useEditorStore } from "../../store/editorStore";
import { refreshSprite, setSpriteSource } from "./spriteObjects";

/**
 * Self-contained "Sprite" inspector section. Only rendered for sprite objects (mesh nodes with
 * a `sprite` source); the generator parameters live in the modifier cards (ModifierPanel).
 */
export function SpriteObjectPanel({ node }: { node: ModelNode | null | undefined }) {
  const [open, setOpen] = useState(true);
  const layers = useEditorStore((s) => s.layers);
  const frames = useEditorStore((s) => s.frames);
  const currentFrame = useEditorStore((s) => s.currentFrame);
  if (!node || node.kind !== "mesh" || !node.sprite) return null;

  const source = node.sprite;
  const rasters = layers.filter(
    (l) => l.kind === "raster" && (!l.mapRole || l.mapRole === "albedo")
  );
  const chosen = source.layerIds && source.layerIds.length === 1 ? source.layerIds[0] : "";
  const frameValue = typeof source.frameIndex === "number" ? String(source.frameIndex) : "";

  return (
    <div className="m3d-section" data-testid="sprite-object-panel">
      <div className="m3d-section-header">
        <button
          type="button"
          className="m3d-mod-icon-btn"
          aria-label={open ? "Collapse Sprite section" : "Expand Sprite section"}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
        <span style={{ flex: 1 }}>Sprite</span>
        <button
          type="button"
          className="icon-action-btn"
          style={{ width: 20, height: 20 }}
          title="Refresh from Draw (updates layer textures and card size)"
          aria-label="Refresh sprite from Draw"
          onClick={() => refreshSprite(node.id)}
        >
          <RefreshCw size={12} />
        </button>
      </div>
      {open && (
        <>
          <label className="m3d-field-label">
            <span>Source</span>
            <select
              className="m3d-select"
              value={chosen}
              onChange={(e) =>
                setSpriteSource(node.id, {
                  ...source,
                  layerIds: e.target.value ? [e.target.value] : null,
                })
              }
            >
              <option value="">All visible layers</option>
              {rasters.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <label className="m3d-field-label">
            <span>Frame</span>
            <select
              className="m3d-select"
              value={frameValue}
              onChange={(e) =>
                setSpriteSource(node.id, {
                  ...source,
                  frameIndex: e.target.value === "" ? null : Number(e.target.value),
                })
              }
            >
              <option value="">Current frame ({currentFrame + 1})</option>
              {frames.map((f) => (
                <option key={f.id} value={f.index}>
                  Frame {f.index + 1}
                </option>
              ))}
            </select>
          </label>
          <span className="mode-hint">
            Pixels come from Draw and update live. Extrude, Stack and Shape are modifiers below.
          </span>
        </>
      )}
    </div>
  );
}
