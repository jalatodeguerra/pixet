import { useEffect, useRef } from "react";
import type { TextSession } from "./useDrawPointer";

interface TextToolInputProps {
  session: TextSession;
  zoom: number;
  onChange: (text: string) => void;
  onCommit: () => void;
}

/**
 * Invisible textarea that owns keyboard focus while the Text tool is editing.
 * Because it is an editable element, global tool shortcuts do not fire while
 * typing. Esc commits; so does clicking anywhere outside the canvas and the
 * tool options bar.
 */
export function TextToolInput({
  session,
  zoom,
  onChange,
  onCommit,
}: TextToolInputProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;

  useEffect(() => {
    const focus = () => ref.current?.focus({ preventScroll: true });
    focus();
    // The canvas mousedown that started this session moves focus afterwards.
    const t = window.setTimeout(focus, 30);
    return () => window.clearTimeout(t);
  }, [session.id]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest(".viewport-canvas") ||
        target.closest(".tool-options-bar") ||
        target === ref.current
      ) {
        return;
      }
      commitRef.current();
    };
    const onUp = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest(".viewport-canvas")) {
        window.setTimeout(() => ref.current?.focus({ preventScroll: true }), 0);
      }
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
    };
  }, []);

  return (
    <textarea
      ref={ref}
      className="text-tool-input"
      aria-label="Text tool input"
      style={{ left: session.x * zoom, top: session.y * zoom }}
      value={session.text}
      spellCheck={false}
      autoCapitalize="off"
      autoComplete="off"
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") {
          e.preventDefault();
          onCommit();
        } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          onCommit();
        }
      }}
    />
  );
}
