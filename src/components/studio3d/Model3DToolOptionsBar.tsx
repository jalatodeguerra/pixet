import { Redo2, Undo2 } from "lucide-react";
import { performRedo, performUndo } from "../../engine/document/historyActions";
import {
  STUDIO3D_FLAT_MODES,
  getStudio3DFlatMode,
  studio3DFlatModePatch,
} from "../../engine/model3d/studio3dModes";
import { pixelEngine } from "../../engine/document/PixelEngine";
import { mutateModel3D } from "../../engine/model3d/model3dActions";
import { useEditorStore } from "../../store/editorStore";

const SNAP_OPTIONS = [0.25, 0.5, 1, 4, 16] as const;

/** The single flat 3D Studio mode switcher (sprite views and low-poly modes). */
export function Studio3DModeSwitcher() {
  const flat = useEditorStore((s) =>
    getStudio3DFlatMode({
      workspaceKind: s.studio3d.workspaceKind,
      mode: s.studio3d.mode,
      subMode: s.studio3d.subMode,
    })
  );
  const patchStudio3D = useEditorStore((s) => s.patchStudio3D);
  // Re-render when bones are added or removed so Rig Preview enables itself.
  useEditorStore((s) => s.rigVersion);
  const hasBones = pixelEngine.rig.bones.length > 0;

  return (
    <div
      className="m3d-submode-strip"
      role="tablist"
      aria-label="3D Studio Mode"
    >
      {STUDIO3D_FLAT_MODES.map((m) => {
        const needsBones = m.id === "rigPreview" && !hasBones;
        return (
          <button
            key={m.id}
            type="button"
            role="tab"
            aria-selected={flat === m.id}
            disabled={needsBones}
            title={needsBones ? "Add bones in the Rig workspace first" : m.hint}
            className={`m3d-submode-btn${flat === m.id ? " active" : ""}${m.id === "model" ? " group-start" : ""}`}
            onClick={() => patchStudio3D(studio3DFlatModePatch(m.id))}
          >
            {m.label}
          </button>
        );
      })}
    </div>
  );
}

/** Undo / Redo icon pair shared by the 3D Studio options rows. */
export function Studio3DUndoRedo() {
  const canUndo = useEditorStore((s) => s.canUndo);
  const canRedo = useEditorStore((s) => s.canRedo);
  return (
    <div className="options-group">
      <button
        type="button"
        className="icon-action-btn"
        style={{ width: 24, height: 24 }}
        title="Undo (Ctrl+Z)"
        disabled={!canUndo}
        onClick={performUndo}
      >
        <Undo2 size={13} />
      </button>
      <button
        type="button"
        className="icon-action-btn"
        style={{ width: 24, height: 24 }}
        title="Redo (Ctrl+Shift+Z)"
        disabled={!canRedo}
        onClick={performRedo}
      >
        <Redo2 size={13} />
      </button>
    </div>
  );
}

/** One 28px row: undo/redo | mode tabs | Snap | PPU. */
export function Model3DToolOptionsBar() {
  const studio3d = useEditorStore((s) => s.studio3d);
  const patchStudio3D = useEditorStore((s) => s.patchStudio3D);
  const model3dVersion = useEditorStore((s) => s.model3dVersion);
  void model3dVersion;

  const ppu = pixelEngine.model3d.pixelsPerUnit;

  return (
    <div className="tool-options-bar m3d-options-row">
      <Studio3DUndoRedo />

      <div className="option-divider" />

      <Studio3DModeSwitcher />

      <div className="option-divider" />

      <div className="options-group">
        <span className="option-label">Snap</span>
        <select
          className="m3d-select"
          value={studio3d.snapPx}
          onChange={(e) =>
            patchStudio3D({ snapPx: Number(e.target.value) || 1 })
          }
          aria-label="Grid Snap Pixels"
        >
          {SNAP_OPTIONS.map((v) => (
            <option key={v} value={v}>
              {v} px
            </option>
          ))}
        </select>

        <span className="option-label">PPU</span>
        <select
          className="m3d-select"
          value={ppu}
          onChange={(e) => {
            const next = Number(e.target.value) || 16;
            mutateModel3D(`Set PPU ${next}`, (eng) => {
              eng.setPixelsPerUnit(next);
            });
          }}
          aria-label="Pixels Per Unit"
        >
          <option value={8}>8 px/m</option>
          <option value={16}>16 px/m</option>
          <option value={32}>32 px/m</option>
        </select>
      </div>
    </div>
  );
}
