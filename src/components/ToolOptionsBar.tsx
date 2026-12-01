import {
  Brush,
  Check,
  FlipHorizontal2,
  FlipVertical2,
  Redo2,
  RotateCcw,
  RotateCw,
  Sparkles,
  Square,
  Undo2,
  X,
} from "lucide-react";
import { performRedo, performUndo } from "../engine/document/historyActions";
import {
  captureCustomBrushFromSelectionAction,
  deselectAll,
  transformSelectionOrCel,
} from "../engine/document/selectionActions";
import {
  cancelFreeTransformAction,
  commitFreeTransformAction,
  getFreeTransformSourceSize,
  updateFreeTransformAction,
} from "../engine/document/transformActions";
import {
  useEditorStore,
  type BrushShape,
  type DitherPattern,
  type GradientMode,
  type InkMode,
  type TransformAlgorithm,
} from "../store/editorStore";
import { DRAW_TOOL_BY_ID } from "./draw/drawTools";
import { PIXEL_FONTS } from "../engine/tools/pixelFont";
import { RigToolOptionsBar } from "./rig/RigToolOptionsBar";
import {
  NodesToolOptionsBarAsync,
  Studio3DToolOptionsBarAsync,
} from "./lazyWorkspaces";
import { SymmetryMenu } from "./draw/SymmetryMenu";
import { TileToolOptionsBar } from "./tiles/TileToolOptionsBar";

const DITHER_PATTERNS: Array<{ id: DitherPattern; label: string }> = [
  { id: "bayer2", label: "Bayer 2×2" },
  { id: "bayer4", label: "Bayer 4×4" },
  { id: "bayer8", label: "Bayer 8×8" },
  { id: "checker", label: "Checker" },
  { id: "diagL", label: "Diag \\" },
  { id: "diagR", label: "Diag /" },
  { id: "dots", label: "Dots" },
];

export function ToolOptionsBar() {
  const workspaceMode = useEditorStore((s) => s.workspaceMode);
  const tilesMode = useEditorStore((s) => s.tilesMode);
  const activeTool = useEditorStore((s) => s.activeTool);
  const brushSize = useEditorStore((s) => s.brushSize);
  const setBrushSize = useEditorStore((s) => s.setBrushSize);
  const brushShape = useEditorStore((s) => s.brushShape);
  const setBrushShape = useEditorStore((s) => s.setBrushShape);
  const brushOpacity = useEditorStore((s) => s.brushOpacity);
  const setBrushOpacity = useEditorStore((s) => s.setBrushOpacity);
  const inkMode = useEditorStore((s) => s.inkMode);
  const setInkMode = useEditorStore((s) => s.setInkMode);
  const customBrush = useEditorStore((s) => s.customBrush);
  const ditherPattern = useEditorStore((s) => s.ditherPattern);
  const setDitherPattern = useEditorStore((s) => s.setDitherPattern);
  const gradientMode = useEditorStore((s) => s.gradientMode);
  const setGradientMode = useEditorStore((s) => s.setGradientMode);
  const gradientDither = useEditorStore((s) => s.gradientDither);
  const setGradientDither = useEditorStore((s) => s.setGradientDither);
  const gradientPaletteSnap = useEditorStore((s) => s.gradientPaletteSnap);
  const toggleGradientPaletteSnap = useEditorStore(
    (s) => s.toggleGradientPaletteSnap
  );
  const fillTolerance = useEditorStore((s) => s.fillTolerance);
  const setFillTolerance = useEditorStore((s) => s.setFillTolerance);
  const fillDiagonal8 = useEditorStore((s) => s.fillDiagonal8);
  const toggleFillDiagonal8 = useEditorStore((s) => s.toggleFillDiagonal8);
  const fillSampleAllLayers = useEditorStore((s) => s.fillSampleAllLayers);
  const toggleFillSampleAllLayers = useEditorStore(
    (s) => s.toggleFillSampleAllLayers
  );
  const fillDitherPattern = useEditorStore((s) => s.fillDitherPattern);
  const setFillDitherPattern = useEditorStore((s) => s.setFillDitherPattern);
  const sprayRadius = useEditorStore((s) => s.sprayRadius);
  const setSprayRadius = useEditorStore((s) => s.setSprayRadius);
  const sprayDensity = useEditorStore((s) => s.sprayDensity);
  const setSprayDensity = useEditorStore((s) => s.setSprayDensity);
  const pixelPerfect = useEditorStore((s) => s.pixelPerfect);
  const togglePixelPerfect = useEditorStore((s) => s.togglePixelPerfect);
  const shapeFilled = useEditorStore((s) => s.shapeFilled);
  const toggleShapeFilled = useEditorStore((s) => s.toggleShapeFilled);
  const fillContiguous = useEditorStore((s) => s.fillContiguous);
  const toggleFillContiguous = useEditorStore((s) => s.toggleFillContiguous);
  const isoBoxHeight = useEditorStore((s) => s.isoBoxHeight);
  const setIsoBoxHeight = useEditorStore((s) => s.setIsoBoxHeight);
  const canUndo = useEditorStore((s) => s.canUndo);
  const canRedo = useEditorStore((s) => s.canRedo);
  const hasSelection = useEditorStore((s) => s.hasSelection);
  const freeTransformActive = useEditorStore((s) => s.freeTransformActive);
  const freeTransformState = useEditorStore((s) => s.freeTransformState);


  const showBrushShape =
    activeTool === "pencil" ||
    activeTool === "eraser" ||
    activeTool === "fillBrush" ||
    activeTool === "ditherBrush" ||
    activeTool === "shading";
  const showInkControls =
    activeTool === "pencil" ||
    activeTool === "fillBrush" ||
    activeTool === "ditherBrush";
  const showDitherSelector =
    activeTool === "ditherBrush" ||
    (showInkControls && inkMode === "dither");

  const showShapeFillToggle =
    activeTool === "rect" ||
    activeTool === "ellipse" ||
    activeTool === "polygon";
  const textFont = useEditorStore((s) => s.textFont);
  const setTextFont = useEditorStore((s) => s.setTextFont);
  const textLetterSpacing = useEditorStore((s) => s.textLetterSpacing);
  const setTextLetterSpacing = useEditorStore((s) => s.setTextLetterSpacing);
  const textLineSpacing = useEditorStore((s) => s.textLineSpacing);
  const setTextLineSpacing = useEditorStore((s) => s.setTextLineSpacing);
  const textOutline = useEditorStore((s) => s.textOutline);
  const toggleTextOutline = useEditorStore((s) => s.toggleTextOutline);
  const outlinePlacement = useEditorStore((s) => s.outlinePlacement);
  const setOutlinePlacement = useEditorStore((s) => s.setOutlinePlacement);
  const outlineCorners = useEditorStore((s) => s.outlineCorners);
  const toggleOutlineCorners = useEditorStore((s) => s.toggleOutlineCorners);
  const outlineRegion8 = useEditorStore((s) => s.outlineRegion8);
  const toggleOutlineRegion8 = useEditorStore((s) => s.toggleOutlineRegion8);
  const outlineWholeLayer = useEditorStore((s) => s.outlineWholeLayer);
  const toggleOutlineWholeLayer = useEditorStore(
    (s) => s.toggleOutlineWholeLayer
  );
  const colorReplaceScope = useEditorStore((s) => s.colorReplaceScope);
  const setColorReplaceScope = useEditorStore((s) => s.setColorReplaceScope);
  const colorReplaceTolerance = useEditorStore((s) => s.colorReplaceTolerance);
  const setColorReplaceTolerance = useEditorStore(
    (s) => s.setColorReplaceTolerance
  );
  const colorReplaceDiagonal8 = useEditorStore((s) => s.colorReplaceDiagonal8);
  const toggleColorReplaceDiagonal8 = useEditorStore(
    (s) => s.toggleColorReplaceDiagonal8
  );

  const showSelectionControls =
    hasSelection ||
    activeTool === "marquee" ||
    activeTool === "ellipseMarquee" ||
    activeTool === "lasso" ||
    activeTool === "polyLasso" ||
    activeTool === "wand" ||
    activeTool === "move";

  const isUtilityTool =
    activeTool === "text" ||
    activeTool === "outline" ||
    activeTool === "colorReplace";

  const showSymmetry = !(
    isUtilityTool ||
    activeTool === "eyedropper" ||
    activeTool === "marquee" ||
    activeTool === "ellipseMarquee" ||
    activeTool === "lasso" ||
    activeTool === "polyLasso" ||
    activeTool === "wand" ||
    activeTool === "move" ||
    activeTool === "tileStamp"
  );

  if (workspaceMode === "nodes") {
    return <NodesToolOptionsBarAsync />;
  }

  if (workspaceMode === "studio3d") {
    return <Studio3DToolOptionsBarAsync />;
  }

  if (workspaceMode === "rig") {
    return <RigToolOptionsBar />;
  }

  if (workspaceMode === "tiles" && tilesMode === "map") {
    return <TileToolOptionsBar />;
  }

  if (workspaceMode === "draw" && freeTransformActive && freeTransformState) {
    const srcSize = getFreeTransformSourceSize();
    const srcW = srcSize?.width ?? Math.max(1, freeTransformState.width);
    const srcH = srcSize?.height ?? Math.max(1, freeTransformState.height);
    return (
      <div className="tool-options-bar">
        <div className="options-group">
          <span
            className="option-label"
            style={{ fontWeight: 600, color: "var(--text-primary)" }}
          >
            Free Transform
          </span>
          <div className="option-divider" />

          <label className="option-label" title="Offset X">
            <span>X</span>
            <input
              type="number"
              className="draw-axis-input"
              step={1}
              value={Math.round(freeTransformState.x)}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) updateFreeTransformAction({ x: v });
              }}
            />
          </label>

          <label className="option-label" title="Offset Y">
            <span>Y</span>
            <input
              type="number"
              className="draw-axis-input"
              step={1}
              value={Math.round(freeTransformState.y)}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) updateFreeTransformAction({ y: v });
              }}
            />
          </label>

          <label className="option-label" title="Horizontal scale factor">
            <span>ScaleX</span>
            <input
              type="number"
              className="draw-axis-input"
              step={0.1}
              value={Number(freeTransformState.scaleX.toFixed(2))}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && Math.abs(v) >= 0.05) {
                  updateFreeTransformAction({
                    scaleX: v,
                    width: Math.max(1, Math.round(srcW * Math.abs(v))),
                  });
                }
              }}
            />
          </label>

          <label className="option-label" title="Vertical scale factor">
            <span>ScaleY</span>
            <input
              type="number"
              className="draw-axis-input"
              step={0.1}
              value={Number(freeTransformState.scaleY.toFixed(2))}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && Math.abs(v) >= 0.05) {
                  updateFreeTransformAction({
                    scaleY: v,
                    height: Math.max(1, Math.round(srcH * Math.abs(v))),
                  });
                }
              }}
            />
          </label>

          <label className="option-label" title="Rotation angle in degrees">
            <span>Angle°</span>
            <input
              type="number"
              className="draw-axis-input"
              step={1}
              value={Number(freeTransformState.rotationDeg.toFixed(1))}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) {
                  updateFreeTransformAction({ rotationDeg: v });
                }
              }}
            />
          </label>

          <label className="option-label" title="Resampling algorithm">
            <span>Resample</span>
            <select
              className="palette-select"
              style={{ flex: "0 0 auto", width: "auto" }}
              value={freeTransformState.algorithm}
              onChange={(e) =>
                updateFreeTransformAction({
                  algorithm: e.target.value as TransformAlgorithm,
                })
              }
            >
              <option value="nearest">Nearest</option>
              <option value="rotsprite">RotSprite</option>
              <option value="scale2x">Scale2x</option>
            </select>
          </label>

          <div className="option-divider" />

          <button
            type="button"
            className="toggle-chip active"
            onClick={() => commitFreeTransformAction()}
            title="Apply Free Transform (Enter)"
          >
            <Check size={12} />
            <span>Apply (Enter)</span>
          </button>

          <button
            type="button"
            className="toggle-chip"
            onClick={() => cancelFreeTransformAction()}
            title="Cancel Free Transform (Esc)"
          >
            <X size={12} />
            <span>Cancel (Esc)</span>
          </button>
        </div>

        <div className="mode-hint">
          Shift+Corner locks aspect · Shift+Rotate snaps 15° · Drag crosshair to move pivot
        </div>
      </div>
    );
  }

  return (
    <div className="tool-options-bar">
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

        <div className="option-divider" />

        <span
          className="option-label"
          style={{ textTransform: "capitalize", fontWeight: 600, color: "var(--text-primary)" }}
        >
          {DRAW_TOOL_BY_ID.get(activeTool)?.label ?? activeTool}
        </span>

        <div className="option-divider" />

        {activeTool !== "spray" && activeTool !== "gradient" && !isUtilityTool && (
          <label className="option-label">
            <span>Size</span>
            <input
              type="range"
              className="compact-range"
              min={1}
              max={64}
              value={brushSize}
              onChange={(e) => setBrushSize(Number(e.target.value))}
            />
            <span className="mono-value">{brushSize}px</span>
          </label>
        )}

        {showBrushShape && (
          <label className="option-label">
            <span>Shape</span>
            <select
              className="palette-select"
              style={{ flex: "0 0 auto", width: "auto" }}
              value={brushShape}
              onChange={(e) => setBrushShape(e.target.value as BrushShape)}
              title="Brush footprint shape"
            >
              <option value="circle">Circle</option>
              <option value="square">Square</option>
              <option value="diamond">Diamond</option>
              <option value="diagonalL">Diag \</option>
              <option value="diagonalR">Diag /</option>
              {customBrush && <option value="custom">Custom</option>}
            </select>
          </label>
        )}

        {showInkControls && (
          <>
            <label className="option-label">
              <span>Opacity</span>
              <input
                type="range"
                className="compact-range"
                style={{ width: 64 }}
                min={1}
                max={100}
                value={brushOpacity}
                onChange={(e) => setBrushOpacity(Number(e.target.value))}
              />
              <span className="mono-value">{brushOpacity}%</span>
            </label>

            {activeTool !== "ditherBrush" && (
              <label className="option-label">
                <span>Ink</span>
                <select
                  className="palette-select"
                  style={{ flex: "0 0 auto", width: "auto" }}
                  value={inkMode}
                  onChange={(e) => setInkMode(e.target.value as InkMode)}
                  title="Ink blending mode"
                >
                  <option value="simple">Simple</option>
                  <option value="alphaBlend">Alpha</option>
                  <option value="shadingRamp">Shading</option>
                  <option value="replaceColor">Replace</option>
                  <option value="lockAlpha">Lock α</option>
                  <option value="dither">Dither</option>
                </select>
              </label>
            )}
          </>
        )}

        {showDitherSelector && (
          <label className="option-label">
            <span>Dither</span>
            <select
              className="palette-select"
              style={{ flex: "0 0 auto", width: "auto" }}
              value={ditherPattern}
              onChange={(e) =>
                setDitherPattern(e.target.value as DitherPattern)
              }
              title="Ordered dither pattern"
            >
              {DITHER_PATTERNS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
        )}

        {activeTool === "spray" && (
          <>
            <label className="option-label">
              <span>Radius</span>
              <input
                type="range"
                className="compact-range"
                style={{ width: 64 }}
                min={1}
                max={32}
                value={sprayRadius}
                onChange={(e) => setSprayRadius(Number(e.target.value))}
              />
              <span className="mono-value">{sprayRadius}px</span>
            </label>
            <label className="option-label">
              <span>Density</span>
              <input
                type="range"
                className="compact-range"
                style={{ width: 64 }}
                min={1}
                max={100}
                value={sprayDensity}
                onChange={(e) => setSprayDensity(Number(e.target.value))}
              />
              <span className="mono-value">{sprayDensity}%</span>
            </label>
          </>
        )}

        {activeTool === "gradient" && (
          <>
            <label className="option-label">
              <span>Mode</span>
              <select
                className="palette-select"
                style={{ flex: "0 0 auto", width: "auto" }}
                value={gradientMode}
                onChange={(e) =>
                  setGradientMode(e.target.value as GradientMode)
                }
              >
                <option value="linear">Linear</option>
                <option value="radial">Radial</option>
              </select>
            </label>
            <label className="option-label">
              <span>Dither</span>
              <select
                className="palette-select"
                style={{ flex: "0 0 auto", width: "auto" }}
                value={gradientDither}
                onChange={(e) =>
                  setGradientDither(e.target.value as DitherPattern | "none")
                }
              >
                <option value="none">Smooth</option>
                {DITHER_PATTERNS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className={`toggle-chip ${gradientPaletteSnap ? "active" : ""}`}
              onClick={toggleGradientPaletteSnap}
              title="Snap gradient colors to active palette"
            >
              <span>Palette Snap</span>
            </button>
          </>
        )}

        {showBrushShape && (
        <button
          type="button"
          className={`toggle-chip ${pixelPerfect ? "active" : ""}`}
          onClick={togglePixelPerfect}
          title="Prevent L-shaped pixel corners while drawing"
        >
          <Sparkles size={12} />
          <span>Pixel-Perfect</span>
        </button>
        )}

        {showShapeFillToggle && (
          <button
            type="button"
            className={`toggle-chip ${shapeFilled ? "active" : ""}`}
            onClick={toggleShapeFilled}
            title="Toggle between Outline and Filled shape"
          >
            <Square size={12} fill={shapeFilled ? "currentColor" : "none"} />
            <span>{shapeFilled ? "Filled" : "Outline"}</span>
          </button>
        )}

        {(activeTool === "fill" || activeTool === "wand") && (
          <>
            <button
              type="button"
              className={`toggle-chip ${fillContiguous ? "active" : ""}`}
              onClick={toggleFillContiguous}
              title="Contiguous region vs global color match"
            >
              <span>{fillContiguous ? "Contiguous" : "Global"}</span>
            </button>
            <label className="option-label">
              <span>Tol</span>
              <input
                type="range"
                className="compact-range"
                style={{ width: 56 }}
                min={0}
                max={255}
                value={fillTolerance}
                onChange={(e) => setFillTolerance(Number(e.target.value))}
              />
              <span className="mono-value">{fillTolerance}</span>
            </label>
            <button
              type="button"
              className={`toggle-chip ${fillDiagonal8 ? "active" : ""}`}
              onClick={toggleFillDiagonal8}
              title="Include diagonal neighbors (8-way flood)"
            >
              <span>8-Way</span>
            </button>
            <button
              type="button"
              className={`toggle-chip ${fillSampleAllLayers ? "active" : ""}`}
              onClick={toggleFillSampleAllLayers}
              title="Sample composited visible layers instead of active cel only"
            >
              <span>All Layers</span>
            </button>
            {activeTool === "fill" && (
              <label className="option-label">
                <span>Dither</span>
                <select
                  className="palette-select"
                  style={{ flex: "0 0 auto", width: "auto" }}
                  value={fillDitherPattern}
                  onChange={(e) =>
                    setFillDitherPattern(
                      e.target.value as DitherPattern | "none"
                    )
                  }
                >
                  <option value="none">Solid</option>
                  {DITHER_PATTERNS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}

        {activeTool === "text" && (
          <>
            <label className="option-label">
              <span>Font</span>
              <select
                className="palette-select"
                style={{ flex: "0 0 auto", width: "auto" }}
                value={textFont}
                onChange={(e) =>
                  setTextFont(e.target.value as typeof textFont)
                }
              >
                {PIXEL_FONTS.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="option-label" title="Extra pixels between letters">
              <span>Letter</span>
              <input
                type="range"
                className="compact-range"
                style={{ width: 56 }}
                min={0}
                max={8}
                value={textLetterSpacing}
                onChange={(e) => setTextLetterSpacing(Number(e.target.value))}
              />
              <span className="mono-value">{textLetterSpacing}</span>
            </label>
            <label className="option-label" title="Extra pixels between lines">
              <span>Line</span>
              <input
                type="range"
                className="compact-range"
                style={{ width: 56 }}
                min={0}
                max={16}
                value={textLineSpacing}
                onChange={(e) => setTextLineSpacing(Number(e.target.value))}
              />
              <span className="mono-value">{textLineSpacing}</span>
            </label>
            <button
              type="button"
              className={`toggle-chip ${textOutline ? "active" : ""}`}
              onClick={toggleTextOutline}
              title="1px outline in the secondary color"
            >
              <span>Outline</span>
            </button>
            <span className="mode-hint">
              Click to place, type, Esc or click away to commit
            </span>
          </>
        )}

        {activeTool === "outline" && (
          <>
            <label className="option-label">
              <span>Place</span>
              <select
                className="palette-select"
                style={{ flex: "0 0 auto", width: "auto" }}
                value={outlinePlacement}
                onChange={(e) =>
                  setOutlinePlacement(e.target.value as typeof outlinePlacement)
                }
              >
                <option value="outside">Outside</option>
                <option value="inside">Inside</option>
              </select>
            </label>
            <button
              type="button"
              className={`toggle-chip ${outlineCorners ? "active" : ""}`}
              onClick={toggleOutlineCorners}
              title="Corners on: 8-connected outline including diagonals. Off: 4-connected."
            >
              <span>Corners</span>
            </button>
            <button
              type="button"
              className={`toggle-chip ${outlineRegion8 ? "active" : ""}`}
              onClick={toggleOutlineRegion8}
              title="Treat diagonally touching pixels as one region"
              disabled={outlineWholeLayer}
            >
              <span>8-Way Region</span>
            </button>
            <button
              type="button"
              className={`toggle-chip ${outlineWholeLayer ? "active" : ""}`}
              onClick={toggleOutlineWholeLayer}
              title="Outline every non-transparent pixel on the layer"
            >
              <span>Whole Layer</span>
            </button>
          </>
        )}

        {activeTool === "colorReplace" && (
          <>
            <label className="option-label">
              <span>Scope</span>
              <select
                className="palette-select"
                style={{ flex: "0 0 auto", width: "auto" }}
                value={colorReplaceScope}
                onChange={(e) =>
                  setColorReplaceScope(
                    e.target.value as typeof colorReplaceScope
                  )
                }
              >
                <option value="contiguous">Contiguous</option>
                <option value="layer">Layer</option>
                <option value="frames">All frames of layer</option>
                <option value="all">All layers &amp; frames</option>
              </select>
            </label>
            <label className="option-label">
              <span>Tol</span>
              <input
                type="range"
                className="compact-range"
                style={{ width: 56 }}
                min={0}
                max={255}
                value={colorReplaceTolerance}
                onChange={(e) =>
                  setColorReplaceTolerance(Number(e.target.value))
                }
              />
              <span className="mono-value">{colorReplaceTolerance}</span>
            </label>
            {colorReplaceScope === "contiguous" && (
              <button
                type="button"
                className={`toggle-chip ${colorReplaceDiagonal8 ? "active" : ""}`}
                onClick={toggleColorReplaceDiagonal8}
                title="Include diagonal neighbors"
              >
                <span>8-Way</span>
              </button>
            )}
          </>
        )}

        {showSelectionControls && (
          <>
            <div className="option-divider" />
            <button
              type="button"
              className="icon-action-btn"
              style={{ width: 24, height: 24 }}
              title="Flip Horizontal"
              onClick={() => transformSelectionOrCel("flipH")}
            >
              <FlipHorizontal2 size={13} />
            </button>
            <button
              type="button"
              className="icon-action-btn"
              style={{ width: 24, height: 24 }}
              title="Flip Vertical"
              onClick={() => transformSelectionOrCel("flipV")}
            >
              <FlipVertical2 size={13} />
            </button>
            <button
              type="button"
              className="icon-action-btn"
              style={{ width: 24, height: 24 }}
              title="Rotate 90° CCW"
              onClick={() => transformSelectionOrCel("rotateCCW")}
            >
              <RotateCcw size={13} />
            </button>
            <button
              type="button"
              className="icon-action-btn"
              style={{ width: 24, height: 24 }}
              title="Rotate 90° CW"
              onClick={() => transformSelectionOrCel("rotateCW")}
            >
              <RotateCw size={13} />
            </button>
            {hasSelection && (
              <>
                <button
                  type="button"
                  className="toggle-chip"
                  onClick={() => captureCustomBrushFromSelectionAction()}
                  title="Capture selection as Custom Brush (Ctrl+B)"
                >
                  <Brush size={12} />
                  <span>Capture Brush (Ctrl+B)</span>
                </button>
                <button
                  type="button"
                  className="toggle-chip"
                  onClick={deselectAll}
                  title="Deselect (Ctrl+D)"
                >
                  <X size={12} />
                  <span>Deselect</span>
                </button>
              </>
            )}
          </>
        )}

        <div className="option-divider" />

        {showSymmetry && <SymmetryMenu />}

        {activeTool === "isoBox" && (
          <label className="option-label">
            <span>Height Z</span>
            <input
              type="range"
              className="compact-range"
              style={{ width: 64 }}
              min={2}
              max={24}
              value={isoBoxHeight}
              onChange={(e) => setIsoBoxHeight(Number(e.target.value))}
            />
            <span className="mono-value">{isoBoxHeight}px</span>
          </label>
        )}
      </div>

    </div>
  );
}
