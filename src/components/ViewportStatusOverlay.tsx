import { pixelEngine } from "../engine/document/PixelEngine";
import { formatCellFlags } from "../engine/tiles/overlayGeometry";
import { useEditorStore } from "../store/editorStore";

export function ViewportStatusOverlay({
  panned,
  onCenter,
}: {
  panned: boolean;
  onCenter: () => void;
}) {
  const cursorPos = useEditorStore((s) => s.cursorPos);
  const zoom = useEditorStore((s) => s.zoom);
  const colorMode = useEditorStore((s) => s.colorMode);
  const frames = useEditorStore((s) => s.frames);
  const currentFrame = useEditorStore((s) => s.currentFrame);
  const layers = useEditorStore((s) => s.layers);
  const activeLayerId = useEditorStore((s) => s.activeLayerId);
  const zoomIsFit = useEditorStore((s) => s.zoomIsFit);
  const fitZoomToWindow = useEditorStore((s) => s.fitZoomToWindow);
  const workspaceMode = useEditorStore((s) => s.workspaceMode);
  const rigMode = useEditorStore((s) => s.rigMode);
  const rigVersion = useEditorStore((s) => s.rigVersion);
  const selectedBoneId = useEditorStore((s) => s.selectedBoneId);
  const hoveredTileCell = useEditorStore((s) => s.hoveredTileCell);
  const activeTileId = useEditorStore((s) => s.activeTileId);
  const activeTilesetIndex = useEditorStore((s) => s.activeTilesetIndex);
  const tileBrushFlags = useEditorStore((s) => s.tileBrushFlags);

  const activeFrame = frames[currentFrame] ?? frames[0];
  const activeLayer = layers.find((l) => l.id === activeLayerId);

  // Rig status: bound to rigVersion so every mutateRig() refresh is reflected.
  void rigVersion;
  const rigBone =
    workspaceMode === "rig" && selectedBoneId
      ? (pixelEngine.rig.bones.find((b) => b.id === selectedBoneId) ?? null)
      : null;
  let rigAngle = 0;
  let rigWorldX = 0;
  let rigWorldY = 0;
  if (rigBone) {
    if (rigMode === "setup") {
      rigAngle = rigBone.rotationDeg;
      const rest = pixelEngine.rig.computeWorldTransforms(
        currentFrame,
        "rest",
        false
      );
      const world = rest.get(rigBone.id);
      rigWorldX = world?.x ?? 0;
      rigWorldY = world?.y ?? 0;
    } else {
      rigAngle = pixelEngine.rig.getBonePoseAtFrame(
        rigBone.id,
        currentFrame,
        true
      ).rotationDeg;
      const posed = pixelEngine.rig.computeWorldTransforms(
        currentFrame,
        "pose",
        true
      );
      const world = posed.get(rigBone.id);
      rigWorldX = world?.x ?? 0;
      rigWorldY = world?.y ?? 0;
    }
  }
  const activeConstraintCount = pixelEngine.rig.constraints.filter(
    (constraint) => constraint.enabled !== false && constraint.mix > 0
  ).length;

  return (
    <div className="viewport-status-overlay" aria-label="Canvas status">
      <button
        type="button"
        className={`vso-zoom ${zoomIsFit ? "is-fit" : ""}`}
        title="Click to fit to window (Ctrl+0)"
        onClick={fitZoomToWindow}
      >
        {zoom * 100}%
      </button>
      {panned && (
        <button
          type="button"
          className="vso-zoom"
          title="Center the canvas"
          onClick={onCenter}
        >
          Center
        </button>
      )}
      <span title="Cursor position (pixels)">
        {cursorPos ? `x ${cursorPos.x} y ${cursorPos.y}` : "x -- y --"}
      </span>
      <span title="Color mode">{colorMode}</span>
      <span title={activeFrame ? `${activeFrame.durationMs}ms` : undefined}>
        F{currentFrame + 1}/{frames.length}
      </span>
      {workspaceMode === "rig" && rigBone ? (
        <span title="Selected bone">
          {rigBone.name} {Math.round(rigAngle)}° ({Math.round(rigWorldX)},{" "}
          {Math.round(rigWorldY)}) C{activeConstraintCount}
        </span>
      ) : workspaceMode === "tiles" ? (
        <span title="Tile cell / active tile">
          {hoveredTileCell
            ? `cell ${hoveredTileCell.col},${hoveredTileCell.row}`
            : "cell --"}{" "}
          {pixelEngine.tilesetRegistry.get(activeTilesetIndex)?.name ??
            pixelEngine.tileset.name}{" "}
          {activeTileId > 0 ? `#${activeTileId}` : "empty"}
          {formatCellFlags(tileBrushFlags) ? ` ${formatCellFlags(tileBrushFlags)}` : ""}
        </span>
      ) : activeLayer ? (
        <span title="Active layer">{activeLayer.name}</span>
      ) : null}
    </div>
  );
}
