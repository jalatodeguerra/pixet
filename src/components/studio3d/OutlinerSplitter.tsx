import { useRef, type RefObject } from "react";
import { clampOutlinerRatio, DEFAULT_OUTLINER_RATIO } from "../../engine/ui/panelLayout";

interface Props {
  /** The column the Outliner and Properties share; the ratio is measured against its height. */
  containerRef: RefObject<HTMLElement | null>;
  dragging: boolean;
  /** Live ratio while dragging. */
  onDrag: (ratio: number) => void;
  /** Final ratio when the pointer is released (persist), or null to reset to the default. */
  onCommit: (ratio: number | null) => void;
}

/** Horizontal drag handle between the Outliner and the Properties tabs. */
export function OutlinerSplitter({ containerRef, dragging, onDrag, onCommit }: Props) {
  const last = useRef<number | null>(null);
  const ratioAt = (clientY: number): number | null => {
    const r = containerRef.current?.getBoundingClientRect();
    if (!r || r.height <= 0) return null;
    return clampOutlinerRatio((clientY - r.top) / r.height);
  };
  return (
    <div
      className={`resizer-horizontal m3d-outliner-splitter ${dragging ? "dragging" : ""}`}
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize Outliner (double-click to reset)"
      title="Drag to resize the Outliner, double-click to reset"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        last.current = ratioAt(e.clientY);
        if (last.current !== null) onDrag(last.current);
      }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const r = ratioAt(e.clientY);
        if (r === null) return;
        last.current = r;
        onDrag(r);
      }}
      onPointerUp={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        e.currentTarget.releasePointerCapture(e.pointerId);
        const r = last.current;
        last.current = null;
        onCommit(r);
      }}
      onPointerCancel={() => {
        last.current = null;
        onCommit(null);
      }}
      onDoubleClick={() => onCommit(DEFAULT_OUTLINER_RATIO)}
    />
  );
}
