import { Film, MoreHorizontal } from "lucide-react";
import { HeaderMenu, MenuItem } from "./ViewportHeader";
import {
  ROTATE3D_CAMERA_PRESETS,
  type Render3DPass,
  type Rotate3DCameraPreset,
} from "../../engine/tools/rotate3d";
import { isFlatShapeKind, spriteShapeLabel } from "../../engine/tools/shapes3d";
import { useEditorStore, type Studio3DZoom } from "../../store/editorStore";
import {
  applyStudio3DCameraPreset,
  applyStudio3DToCurrentFrameAction,
  bakeStudio3DTurntableAction,
  exportStudio3DPassPngAction,
  setStudio3DGridMode,
  STUDIO3D_SIDE_PRESET,
} from "./studio3dActions";
import {
  Model3DToolOptionsBar,
  Studio3DModeSwitcher,
  Studio3DUndoRedo,
} from "./Model3DToolOptionsBar";

const PASS_OPTIONS: readonly { id: Render3DPass; label: string }[] = [
  { id: "lit", label: "Lit" },
  { id: "normal", label: "Normal" },
  { id: "height", label: "Height" },
  { id: "depth", label: "Depth" },
];

const CAMERA_PRESETS: readonly Rotate3DCameraPreset[] = [
  ROTATE3D_CAMERA_PRESETS.front,
  STUDIO3D_SIDE_PRESET,
  ROTATE3D_CAMERA_PRESETS.threeQuarterL,
  ROTATE3D_CAMERA_PRESETS.threeQuarterR,
  ROTATE3D_CAMERA_PRESETS.iso2to1,
  ROTATE3D_CAMERA_PRESETS.topDown,
];

const ZOOM_OPTIONS: readonly Studio3DZoom[] = ["auto", 2, 4, 6, 8];

const GRID_LABELS = {
  perspective: "3D",
  isometric: "Iso",
  none: "Off",
} as const;

function zoomLabel(z: Studio3DZoom): string {
  return z === "auto" ? "Auto" : `${z}×`;
}

export function Studio3DToolOptionsBar() {
  const studio3d = useEditorStore((s) => s.studio3d);
  const patchStudio3D = useEditorStore((s) => s.patchStudio3D);

  if (studio3d.workspaceKind === "lowpoly3d") {
    return <Model3DToolOptionsBar />;
  }

  return (
    <div className="tool-options-bar">
      <Studio3DUndoRedo />
      <div className="option-divider" />
      <Studio3DModeSwitcher />

      {studio3d.mode === "extruded" && (
        <>
          <div className="option-divider" />
          <div className="options-group">
            <span className="option-label">Shape</span>
            <span className="mono-value" title="Sprite-to-3D primitive">
              {spriteShapeLabel(studio3d.shape)}
            </span>
            <button
              type="button"
              className={`mini-btn ${studio3d.shapeClipToAlpha ? "active" : ""}`}
              title="Clip the solid to the sprite alpha (emboss)"
              disabled={isFlatShapeKind(studio3d.shape)}
              onClick={() =>
                patchStudio3D({
                  shapeClipToAlpha: !studio3d.shapeClipToAlpha,
                })
              }
            >
              Clip
            </button>
          </div>
        </>
      )}

      <div className="option-divider" />

      <div className="options-group studio3d-compact-menus">
        <HeaderMenu label={`Grid: ${GRID_LABELS[studio3d.gridMode]}`} title="Grid, axes and stage" fixed>
          {() => (
            <>
              {(["perspective", "isometric", "none"] as const).map((g) => (
                <MenuItem
                  key={g}
                  label={GRID_LABELS[g]}
                  checked={studio3d.gridMode === g}
                  onClick={() => setStudio3DGridMode(g)}
                />
              ))}
              <div role="separator" style={{ height: 1, margin: "3px 4px", background: "var(--border-subtle)" }} />
              <MenuItem
                label="Axes"
                checked={studio3d.showAxes}
                onClick={() => patchStudio3D({ showAxes: !studio3d.showAxes })}
              />
              <MenuItem
                label="Stage"
                checked={studio3d.showFloorStage}
                onClick={() => patchStudio3D({ showFloorStage: !studio3d.showFloorStage })}
              />
            </>
          )}
        </HeaderMenu>
        <HeaderMenu label="Camera" title="Camera presets" fixed>
          {(close) =>
            CAMERA_PRESETS.map((preset) => (
              <MenuItem
                key={preset.id}
                label={preset.label}
                onClick={() => {
                  applyStudio3DCameraPreset(preset);
                  close();
                }}
              />
            ))
          }
        </HeaderMenu>
        <HeaderMenu label={`Zoom: ${zoomLabel(studio3d.previewZoom)}`} title="Preview zoom" fixed>
          {(close) =>
            ZOOM_OPTIONS.map((z) => (
              <MenuItem
                key={String(z)}
                label={zoomLabel(z)}
                checked={studio3d.previewZoom === z}
                onClick={() => {
                  patchStudio3D({ previewZoom: z });
                  close();
                }}
              />
            ))
          }
        </HeaderMenu>
        <HeaderMenu
          label={`Pass: ${PASS_OPTIONS.find((p) => p.id === studio3d.renderPass)?.label ?? "Lit"}`}
          title="Render pass"
          fixed
        >
          {(close) =>
            PASS_OPTIONS.map((p) => (
              <MenuItem
                key={p.id}
                label={p.label}
                checked={studio3d.renderPass === p.id}
                onClick={() => {
                  patchStudio3D({ renderPass: p.id });
                  close();
                }}
              />
            ))
          }
        </HeaderMenu>
      </div>

      <div className="options-group" style={{ marginLeft: "auto" }}>
        <HeaderMenu label={<MoreHorizontal size={12} />} title="More output actions" align="right" fixed>
          {(close) => (
            <>
              <MenuItem
                label="Export pass as PNG"
                onClick={() => {
                  close();
                  exportStudio3DPassPngAction();
                }}
              />
              <MenuItem
                label="Apply to current frame"
                onClick={() => {
                  close();
                  applyStudio3DToCurrentFrameAction();
                }}
              />
            </>
          )}
        </HeaderMenu>
        <button
          type="button"
          className="export-cta"
          onClick={bakeStudio3DTurntableAction}
        >
          <Film size={12} />
          <span>Bake Turntable</span>
        </button>
      </div>
    </div>
  );
}
