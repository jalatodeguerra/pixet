import { useEffect, useLayoutEffect, useRef } from "react";
import { applyCaretKey, caretColumn } from "../../engine/tools/textCaret";
import type { TextSession } from "./useDrawPointer";

interface TextToolInputProps {
  session: TextSession;
  zoom: number;
  onChange: (text: string, caret: number) => void;
  /** The caret moved without the text changing. */
  onCaret: (caret: number) => void;
  onCommit: () => void;
}

/**
 * Invisible textarea that owns keyboard focus while the Text tool is editing.
 * Because it is an editable element, global tool shortcuts do not fire while
 * typing. Arrow keys, Home / End, Backspace and Delete edit around a caret that the live preview
 * draws; Esc commits; so does clicking anywhere outside the canvas and the
 * tool options bar.
 */
export function TextToolInput({
  session,
  zoom,
  onChange,
  onCaret,
  onCommit,
}: TextToolInputProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;

  /** Column Up / Down try to keep across short lines. */
  const goalColumnRef = useRef<number | undefined>(undefined);

  // Keep the textarea's own caret (used by IME / native shortcuts) on the session's caret.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.selectionStart !== session.caret || el.selectionEnd !== session.caret) {
      el.setSelectionRange(session.caret, session.caret);
    }
  }, [session.caret, session.text]);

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
      onChange={(e) => {
        goalColumnRef.current = undefined;
        onChange(e.target.value, e.target.selectionStart ?? e.target.value.length);
      }}
      onSelect={(e) => {
        const el = e.currentTarget;
        if (el.selectionStart === el.selectionEnd) onCaret(el.selectionStart);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        const el = e.currentTarget;
        const plain = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.nativeEvent.isComposing;
        if (plain && el.selectionStart === el.selectionEnd) {
          const vertical = e.key === "ArrowUp" || e.key === "ArrowDown";
          const goal = vertical ? goalColumnRef.current ?? caretColumn(el.value, el.selectionStart) : undefined;
          const next = applyCaretKey(el.value, el.selectionStart, e.key, goal);
          if (next) {
            e.preventDefault();
            goalColumnRef.current = vertical ? goal : undefined;
            if (next.text !== el.value) onChange(next.text, next.caret);
            else onCaret(next.caret);
            return;
          }
        }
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
