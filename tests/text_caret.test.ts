import test from "node:test";
import assert from "node:assert/strict";

import {
  applyCaretKey,
  backspaceAtCaret,
  caretColumn,
  caretLine,
  caretPixelOffset,
  clampCaret,
  deleteAtCaret,
  insertAtCaret,
  lineEnd,
  lineStart,
  moveLeft,
  moveRight,
  moveVertical,
} from "../src/engine/tools/textCaret.ts";

test("left / right move one character and stop at the ends", () => {
  assert.equal(moveLeft("abc", 2), 1);
  assert.equal(moveLeft("abc", 0), 0);
  assert.equal(moveRight("abc", 1), 2);
  assert.equal(moveRight("abc", 3), 3);
  // Out of range carets are clamped.
  assert.equal(moveLeft("abc", 99), 2);
  assert.equal(clampCaret("abc", -4), 0);
});

test("left / right step over a surrogate pair as one character", () => {
  const t = "a\u{1F600}b"; // emoji is two UTF-16 units
  assert.equal(moveRight(t, 1), 3);
  assert.equal(moveLeft(t, 3), 1);
  assert.equal(clampCaret(t, 2), 1);
  assert.deepEqual(backspaceAtCaret(t, 3), { text: "ab", caret: 1 });
  assert.deepEqual(deleteAtCaret(t, 1), { text: "ab", caret: 1 });
});

test("home / end go to the current line's start and end", () => {
  const t = "ab\ncdef\ng";
  assert.equal(lineStart(t, 5), 3);
  assert.equal(lineEnd(t, 5), 7);
  assert.equal(lineStart(t, 0), 0);
  assert.equal(lineEnd(t, 1), 2);
  assert.equal(lineStart(t, t.length), 8);
  assert.equal(lineEnd(t, t.length), t.length);
  assert.equal(applyCaretKey(t, 5, "Home")?.caret, 3);
  assert.equal(applyCaretKey(t, 5, "End")?.caret, 7);
});

test("up / down keep the column and clamp to shorter lines", () => {
  const t = "abcd\nx\nefgh";
  assert.equal(moveVertical(t, 3, 1), 6); // line 1 is "x": clamped to its end
  assert.equal(moveVertical(t, 6, 1, 3), 10); // sticky column 3 on the last line
  assert.equal(moveVertical(t, 10, -1, 3), 6);
  assert.equal(moveVertical(t, 6, -1, 3), 3);
  // First line up -> start, last line down -> end.
  assert.equal(moveVertical(t, 2, -1), 0);
  assert.equal(moveVertical(t, 8, 1), t.length);
  assert.equal(caretColumn(t, 8), 1);
  assert.equal(caretLine(t, 8), 2);
});

test("typing inserts at the caret", () => {
  assert.deepEqual(insertAtCaret("ac", 1, "b"), { text: "abc", caret: 2 });
  assert.deepEqual(insertAtCaret("", 0, "x"), { text: "x", caret: 1 });
  assert.deepEqual(insertAtCaret("ab", 2, "\n"), { text: "ab\n", caret: 3 });
});

test("backspace deletes before the caret, delete deletes after it", () => {
  assert.deepEqual(backspaceAtCaret("abc", 2), { text: "ac", caret: 1 });
  assert.deepEqual(backspaceAtCaret("abc", 0), { text: "abc", caret: 0 });
  assert.deepEqual(deleteAtCaret("abc", 1), { text: "ac", caret: 1 });
  assert.deepEqual(deleteAtCaret("abc", 3), { text: "abc", caret: 3 });
  // Joins lines.
  assert.deepEqual(backspaceAtCaret("a\nb", 2), { text: "ab", caret: 1 });
  assert.deepEqual(deleteAtCaret("a\nb", 1), { text: "ab", caret: 1 });
});

test("applyCaretKey ignores keys it does not own", () => {
  assert.equal(applyCaretKey("abc", 1, "a"), null);
  assert.equal(applyCaretKey("abc", 1, "Enter"), null);
});

test("caretPixelOffset uses glyph advance and line advance", () => {
  const m = { glyphWidth: 5, glyphHeight: 7, letterSpacing: 1, lineSpacing: 2 };
  assert.deepEqual(caretPixelOffset("ab\ncd", 0, m), { x: 0, y: 0 });
  assert.deepEqual(caretPixelOffset("ab\ncd", 2, m), { x: 12, y: 0 });
  assert.deepEqual(caretPixelOffset("ab\ncd", 4, m), { x: 6, y: 9 });
  assert.deepEqual(caretPixelOffset("ab\ncd", 5, m), { x: 12, y: 9 });
});
