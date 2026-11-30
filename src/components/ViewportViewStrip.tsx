import { useEffect, useRef, useState } from "react";
import {
  Box,
  ChevronDown,
  Contrast,
  EyeOff,
  FlipHorizontal2,
  Grid2x2,
  Grid3x3,
  Infinity as InfinityIcon,
  LayoutGrid,
  Ruler,
} from "lucide-react";
import { useEditorStore } from "../store/editorStore";

/** Icon-only view toggles overlaid on the canvas (Blender viewport-header style). */
export function ViewportViewStrip() {
  const workspaceMode = useEditorStore((s) => s.workspaceMode);
  const tilesMode = useEditorStore((s) => s.tilesMode);
  const layers = useEditorStore((s) => s.layers);
  const activeLayerId = useEditorStore((s) => s.activeLayerId);
  const showGrid = useEditorStore((s) => s.showGrid);
  const toggleShowGrid = useEditorStore((s) => s.toggleShowGrid);
  const seamlessWrap = useEditorStore((s) => s.seamlessWrap);
  const toggleSeamlessWrap = useEditorStore((s) => s.toggleSeamlessWrap);
  const showTileGrid = useEditorStore((s) => s.showTileGrid);
  const toggleShowTileGrid = useEditorStore((s) => s.toggleShowTileGrid);
  const showIsoGrid = useEditorStore((s) => s.showIsoGrid);
  const toggleShowIsoGrid = useEditorStore((s) => s.toggleShowIsoGrid);
  const viewFlipH = useEditorStore((s) => s.viewFlipH);
  const toggleViewFlipH = useEditorStore((s) => s.toggleViewFlipH);
  const viewGrayscale = useEditorStore((s) => s.viewGrayscale);
  const toggleViewGrayscale = useEditorStore((s) => s.toggleViewGrayscale);
  const viewSilhouette = useEditorStore((s) => s.viewSilhouette);
  const toggleViewSilhouette = useEditorStore((s) => s.toggleViewSilhouette);
  const showRulers = useEditorStore((s) => s.showRulers);
  const toggleShowRulers = useEditorStore((s) => s.toggleShowRulers);
  const showCustomGrid = useEditorStore((s) => s.showCustomGrid);
  const toggleShowCustomGrid = useEditorStore((s) => s.toggleShowCustomGrid);
  const customGridW = useEditorStore((s) => s.customGridW);
  const customGridH = useEditorStore((s) => s.customGridH);
  const customGridOffsetX = useEditorStore((s) => s.customGridOffsetX);
  const customGridOffsetY = useEditorStore((s) => s.customGridOffsetY);
  const setCustomGridSize = useEditorStore((s) => s.setCustomGridSize);
  const setCustomGridOffset = useEditorStore((s) => s.setCustomGridOffset);

  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);

  const isDraw = workspaceMode === "draw";
  const isTileEdit = workspaceMode === "tiles" && tilesMode === "tile";
  if (!isDraw && !isTileEdit) return null;

  const activeLayer = layers.find((l) => l.id === activeLayerId);
  const showTileControls = isTileEdit || activeLayer?.kind === "tilemap";

  const btn = (
    on: boolean,
    onClick: () => void,
    title: string,
    icon: React.ReactNode
  ) => (
    <button
      type="button"
      className={`view-strip-btn ${on ? "active" : ""}`}
      title={title}
      aria-label={title}
      aria-pressed={on}
      onClick={onClick}
    >
      {icon}
    </button>
  );

  const num = (v: number, set: (n: number) => void, min: number, label: string) => (
    <label className="option-label" title={label}>
      <span>{label}</span>
      <input
        type="number"
        className="draw-axis-input"
        min={min}
        value={v}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) set(n);
        }}
      />
    </label>
  );

  return (
    <div
      className="viewport-view-strip"
      ref={rootRef}
      role="toolbar"
      aria-label="View options"
      onMouseDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      {btn(showGrid, toggleShowGrid, "Pixel Grid", <Grid3x3 size={14} />)}
      {btn(
        seamlessWrap,
        toggleSeamlessWrap,
        "Wrap: seamless tiling (3×3 view, wrap strokes)",
        <InfinityIcon size={14} />
      )}
      {showTileControls &&
        btn(showTileGrid, toggleShowTileGrid, "Tile Grid", <Grid2x2 size={14} />)}
      {btn(
        showIsoGrid,
        toggleShowIsoGrid,
        "Iso Grid (2:1 isometric; Shift+Line snaps to iso axis)",
        <Box size={14} />
      )}
      {isDraw && (
        <>
          <span className="view-strip-sep" />
          {btn(viewFlipH, toggleViewFlipH, "Flip View Horizontal (H)", <FlipHorizontal2 size={14} />)}
          {btn(viewGrayscale, toggleViewGrayscale, "Grayscale Value Check", <Contrast size={14} />)}
          {btn(viewSilhouette, toggleViewSilhouette, "Silhouette Check", <EyeOff size={14} />)}
          {btn(showRulers, toggleShowRulers, "Rulers & Guides", <Ruler size={14} />)}
          {btn(showCustomGrid, toggleShowCustomGrid, "Custom Grid (C-Grid)", <LayoutGrid size={14} />)}
          <span className="view-strip-sep" />
          <button
            type="button"
            className={`view-strip-btn view-strip-more ${open ? "active" : ""}`}
            title="Custom grid settings"
            aria-label="Custom grid settings"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            <ChevronDown size={13} />
          </button>
          {open && (
            <div className="view-strip-popover" role="dialog" aria-label="Custom grid settings">
              <div className="view-strip-popover-title">Custom Grid</div>
              <div className="view-strip-popover-row">
                {num(customGridW, (n) => setCustomGridSize(n, customGridH), 1, "W")}
                {num(customGridH, (n) => setCustomGridSize(customGridW, n), 1, "H")}
              </div>
              <div className="view-strip-popover-row">
                {num(customGridOffsetX, (n) => setCustomGridOffset(n, customGridOffsetY), 0, "OX")}
                {num(customGridOffsetY, (n) => setCustomGridOffset(customGridOffsetX, n), 0, "OY")}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
