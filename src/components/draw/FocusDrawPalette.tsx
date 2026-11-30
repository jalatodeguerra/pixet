import { ArrowLeftRight } from "lucide-react";
import { useEditorStore } from "../../store/editorStore";
import { DrawingToolRail } from "../ToolRail";

/**
 * Draw focus mode: the tool rail floats over the canvas' left edge and a color strip
 * (fg/bg swatches plus the palette) floats bottom-left. Click a palette swatch to set
 * the foreground color; right-click sets the background.
 */
export function FocusDrawPalette() {
  const primary = useEditorStore((s) => s.primaryColor);
  const secondary = useEditorStore((s) => s.secondaryColor);
  const palette = useEditorStore((s) => s.palette);
  const setPrimaryColor = useEditorStore((s) => s.setPrimaryColor);
  const setSecondaryColor = useEditorStore((s) => s.setSecondaryColor);
  const swapColors = useEditorStore((s) => s.swapColors);

  return (
    <>
      <div className="focus-tool-palette" data-testid="focus-tool-palette">
        <DrawingToolRail />
      </div>
      <div className="focus-color-strip" data-testid="focus-color-strip">
        <button
          type="button"
          className="focus-fgbg"
          title="Foreground / background (click to swap, X)"
          aria-label="Swap foreground and background colors"
          onClick={swapColors}
        >
          <span className="focus-fgbg-bg" style={{ background: secondary }} />
          <span className="focus-fgbg-fg" style={{ background: primary }} />
          <ArrowLeftRight size={9} className="focus-fgbg-icon" />
        </button>
        <div className="focus-swatches">
          {palette.map((c, i) => (
            <button
              key={`${c}-${i}`}
              type="button"
              className={`focus-swatch${c.toLowerCase() === primary.toLowerCase() ? " active" : ""}`}
              style={{ background: c }}
              title={`${c} (click: foreground, right-click: background)`}
              aria-label={`Set color ${c}`}
              onClick={() => setPrimaryColor(c)}
              onContextMenu={(e) => {
                e.preventDefault();
                setSecondaryColor(c);
              }}
            />
          ))}
        </div>
      </div>
    </>
  );
}
