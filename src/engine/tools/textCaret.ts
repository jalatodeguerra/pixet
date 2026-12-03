/**
 * Caret + editing logic for the Text tool's live session. Pure and DOM-free.
 *
 * The caret is a UTF-16 offset into the text (the same unit as a textarea's `selectionStart`), always
 * on a code point boundary. Lines are separated by "\n".
 */

export interface CaretEdit {
  text: string;
  caret: number;
}

export type CaretKey = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown" | "Home" | "End" | "Backspace" | "Delete";

/** Keeps the caret inside the text and off the middle of a surrogate pair. */
export function clampCaret(text: string, caret: number): number {
  let c = Math.max(0, Math.min(text.length, Math.round(Number.isFinite(caret) ? caret : text.length)));
  if (c > 0 && c < text.length && isLow(text.charCodeAt(c)) && isHigh(text.charCodeAt(c - 1))) c -= 1;
  return c;
}

function isHigh(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}
function isLow(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** Offset of the code point before / after `caret`. */
function prevOffset(text: string, caret: number): number {
  if (caret <= 0) return 0;
  return caret >= 2 && isLow(text.charCodeAt(caret - 1)) && isHigh(text.charCodeAt(caret - 2)) ? caret - 2 : caret - 1;
}
function nextOffset(text: string, caret: number): number {
  if (caret >= text.length) return text.length;
  return isHigh(text.charCodeAt(caret)) && caret + 1 < text.length && isLow(text.charCodeAt(caret + 1))
    ? caret + 2
    : caret + 1;
}

export function moveLeft(text: string, caret: number): number {
  return prevOffset(text, clampCaret(text, caret));
}

export function moveRight(text: string, caret: number): number {
  return nextOffset(text, clampCaret(text, caret));
}

/** Start offset of the line containing `caret`. */
export function lineStart(text: string, caret: number): number {
  const c = clampCaret(text, caret);
  return text.lastIndexOf("\n", c - 1) + 1;
}

/** End offset (before the line break) of the line containing `caret`. */
export function lineEnd(text: string, caret: number): number {
  const c = clampCaret(text, caret);
  const i = text.indexOf("\n", c);
  return i < 0 ? text.length : i;
}

/** Number of code points between `from` and `to` (from <= to). */
function codePointsBetween(text: string, from: number, to: number): number {
  return Array.from(text.slice(from, to)).length;
}

/** Offset `col` code points into the line starting at `start` (clamped to the line's end). */
function offsetAtColumn(text: string, start: number, col: number): number {
  const end = lineEnd(text, start);
  let o = start;
  for (let i = 0; i < col && o < end; i++) o = nextOffset(text, o);
  return Math.min(o, end);
}

/** Column (code points from the line start) of the caret. */
export function caretColumn(text: string, caret: number): number {
  const c = clampCaret(text, caret);
  return codePointsBetween(text, lineStart(text, c), c);
}

/** Line index (0-based) of the caret. */
export function caretLine(text: string, caret: number): number {
  const c = clampCaret(text, caret);
  let n = 0;
  for (let i = 0; i < c; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

/**
 * One line up / down, keeping the column (`goalColumn` keeps the original column across short lines).
 * On the first / last line the caret jumps to the start / end of the text, like most editors.
 */
export function moveVertical(text: string, caret: number, dir: -1 | 1, goalColumn?: number): number {
  const c = clampCaret(text, caret);
  const col = goalColumn ?? caretColumn(text, c);
  if (dir < 0) {
    const start = lineStart(text, c);
    if (start === 0) return 0;
    return offsetAtColumn(text, lineStart(text, start - 1), col);
  }
  const end = lineEnd(text, c);
  if (end >= text.length) return text.length;
  return offsetAtColumn(text, end + 1, col);
}

/** Inserts `str` at the caret. */
export function insertAtCaret(text: string, caret: number, str: string): CaretEdit {
  const c = clampCaret(text, caret);
  return { text: text.slice(0, c) + str + text.slice(c), caret: c + str.length };
}

/** Backspace: deletes the character before the caret. */
export function backspaceAtCaret(text: string, caret: number): CaretEdit {
  const c = clampCaret(text, caret);
  if (c === 0) return { text, caret: 0 };
  const p = prevOffset(text, c);
  return { text: text.slice(0, p) + text.slice(c), caret: p };
}

/** Delete: deletes the character after the caret. */
export function deleteAtCaret(text: string, caret: number): CaretEdit {
  const c = clampCaret(text, caret);
  if (c >= text.length) return { text, caret: c };
  const n = nextOffset(text, c);
  return { text: text.slice(0, c) + text.slice(n), caret: c };
}

/**
 * Applies a plain (unmodified) editing / navigation key. Returns null for other keys.
 * `goalColumn` is the sticky column for consecutive Up / Down presses.
 */
export function applyCaretKey(text: string, caret: number, key: string, goalColumn?: number): CaretEdit | null {
  switch (key) {
    case "ArrowLeft":
      return { text, caret: moveLeft(text, caret) };
    case "ArrowRight":
      return { text, caret: moveRight(text, caret) };
    case "ArrowUp":
      return { text, caret: moveVertical(text, caret, -1, goalColumn) };
    case "ArrowDown":
      return { text, caret: moveVertical(text, caret, 1, goalColumn) };
    case "Home":
      return { text, caret: lineStart(text, caret) };
    case "End":
      return { text, caret: lineEnd(text, caret) };
    case "Backspace":
      return backspaceAtCaret(text, caret);
    case "Delete":
      return deleteAtCaret(text, caret);
    default:
      return null;
  }
}

/** Pixel offset (from the text origin) of the caret for a fixed-advance bitmap font. */
export function caretPixelOffset(
  text: string,
  caret: number,
  metrics: { glyphWidth: number; glyphHeight: number; letterSpacing: number; lineSpacing: number }
): { x: number; y: number } {
  const advance = metrics.glyphWidth + Math.max(0, Math.round(metrics.letterSpacing));
  const lineAdvance = metrics.glyphHeight + Math.max(0, Math.round(metrics.lineSpacing));
  return { x: caretColumn(text, caret) * advance, y: caretLine(text, caret) * lineAdvance };
}
