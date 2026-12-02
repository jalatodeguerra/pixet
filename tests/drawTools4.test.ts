import test from "node:test";
import assert from "node:assert/strict";

import { PixelBuffer, type RGBA } from "../src/engine/document/PixelBuffer.ts";
import {
  PIXEL_FONTS,
  fontCoverage,
  getGlyphRows,
  layoutText,
  outlineOfPixels,
  renderTextStamp,
} from "../src/engine/tools/pixelFont.ts";
import {
  computeOutlineEdit,
  findOpaqueRegion,
  type OutlineToolOptions,
} from "../src/engine/tools/outlineTool.ts";
import {
  replaceColorContiguous,
  replaceColorGlobal,
} from "../src/engine/tools/colorReplaceTool.ts";

const RED: RGBA = [255, 0, 0, 255];
const BLUE: RGBA = [0, 0, 255, 255];
const GREEN: RGBA = [0, 255, 0, 255];

function fillRect(buf: PixelBuffer, x0: number, y0: number, w: number, h: number, c: RGBA) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) buf.setPixel(x, y, c[0], c[1], c[2], c[3]);
  }
}

function alphaAt(buf: PixelBuffer, x: number, y: number) {
  return buf.getPixel(x, y)[3];
}

// --- fonts ---------------------------------------------------------------

test("both fonts cover all printable ASCII", () => {
  let all = "";
  for (let c = 0x20; c <= 0x7e; c++) all += String.fromCharCode(c);
  for (const f of PIXEL_FONTS) {
    assert.equal(fontCoverage(f.id), all, f.id);
  }
});

test("glyph rows have the font's declared cell size", () => {
  for (const f of PIXEL_FONTS) {
    for (const ch of fontCoverage(f.id)) {
      const rows = getGlyphRows(f.id, ch)!;
      assert.equal(rows.length, f.glyphHeight, `${f.id} '${ch}' height`);
      for (const r of rows) assert.equal(r.length, f.glyphWidth, `${f.id} '${ch}' width`);
    }
  }
});

test("tiny font folds lowercase to uppercase", () => {
  assert.deepEqual(getGlyphRows("tiny3x5", "a"), getGlyphRows("tiny3x5", "A"));
  assert.notDeepEqual(getGlyphRows("std5x7", "a"), getGlyphRows("std5x7", "A"));
});

test("layout: single glyph, spacing, and multiple lines", () => {
  const opts = { font: "tiny3x5", letterSpacing: 1, lineSpacing: 1 } as const;
  const one = layoutText("I", opts);
  assert.equal(one.width, 3);
  assert.equal(one.height, 5);
  // I = ### / .#. / .#. / .#. / ###
  assert.equal(one.pixels.length, 9);

  const two = layoutText("II", opts);
  assert.equal(two.width, 3 + 1 + 3);
  const spaced = layoutText("II", { ...opts, letterSpacing: 3 });
  assert.equal(spaced.width, 3 + 3 + 3);

  const lines = layoutText("I\nI", opts);
  assert.equal(lines.height, 5 + 1 + 5);
  assert.equal(lines.lines, 2);
  const lineGap = layoutText("I\nI", { ...opts, lineSpacing: 4 });
  assert.equal(lineGap.height, 5 + 4 + 5);
  assert.ok(lines.pixels.some((p) => p.y >= 6));
  assert.equal(lines.caretX, 4);
  assert.equal(lines.caretY, 6);
});

test("layout: empty text has no pixels and zero width", () => {
  const l = layoutText("", { font: "std5x7", letterSpacing: 1, lineSpacing: 1 });
  assert.equal(l.pixels.length, 0);
  assert.equal(l.width, 0);
});

test("std 5x7 letter H draws two stems and a bar", () => {
  const l = layoutText("H", { font: "std5x7", letterSpacing: 1, lineSpacing: 1 });
  assert.equal(l.pixels.length, 7 + 7 + 3);
  assert.ok(l.pixels.some((p) => p.x === 2 && p.y === 3));
});

test("text outline is an 8-connected halo that excludes the glyph", () => {
  const pts = [{ x: 5, y: 5 }];
  const ring = outlineOfPixels(pts);
  assert.equal(ring.length, 8);
  assert.ok(!ring.some((p) => p.x === 5 && p.y === 5));
  const stamp = renderTextStamp("I", 10, 20, {
    font: "tiny3x5",
    letterSpacing: 1,
    lineSpacing: 1,
    outline: true,
  });
  assert.ok(stamp.fill.every((p) => p.x >= 10 && p.y >= 20));
  assert.ok(stamp.outline.length > 0);
  const lit = new Set(stamp.fill.map((p) => `${p.x},${p.y}`));
  assert.ok(stamp.outline.every((p) => !lit.has(`${p.x},${p.y}`)));
  const off = renderTextStamp("I", 0, 0, {
    font: "tiny3x5",
    letterSpacing: 1,
    lineSpacing: 1,
    outline: false,
  });
  assert.equal(off.outline.length, 0);
});

// --- outline tool --------------------------------------------------------

const baseOpts: OutlineToolOptions = {
  placement: "outside",
  corners: true,
  regionConnectivity: 4,
  wholeLayer: false,
  color: RED,
};

test("outline outside a 2x2 square with corners gives a 4x4 ring", () => {
  const b = new PixelBuffer(8, 8);
  fillRect(b, 3, 3, 2, 2, BLUE);
  const out = computeOutlineEdit(b, 3, 3, baseOpts)!;
  assert.ok(out);
  let n = 0;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      if (alphaAt(out, x, y) > 0) n++;
    }
  }
  assert.equal(n, 16);
  assert.deepEqual(out.getPixel(2, 2), RED);
  assert.deepEqual(out.getPixel(3, 3), BLUE);
  // source untouched
  assert.equal(alphaAt(b, 2, 2), 0);
});

test("outline without corners skips diagonal corner pixels", () => {
  const b = new PixelBuffer(8, 8);
  fillRect(b, 3, 3, 2, 2, BLUE);
  const out = computeOutlineEdit(b, 3, 3, { ...baseOpts, corners: false })!;
  assert.equal(alphaAt(out, 2, 2), 0);
  assert.equal(alphaAt(out, 5, 5), 0);
  assert.deepEqual(out.getPixel(2, 3), RED);
  assert.deepEqual(out.getPixel(3, 2), RED);
});

test("outline inside recolors the border and keeps the core", () => {
  const b = new PixelBuffer(10, 10);
  fillRect(b, 2, 2, 5, 5, BLUE);
  const out = computeOutlineEdit(b, 3, 3, { ...baseOpts, placement: "inside" })!;
  assert.deepEqual(out.getPixel(2, 2), RED);
  assert.deepEqual(out.getPixel(6, 4), RED);
  assert.deepEqual(out.getPixel(4, 4), BLUE);
  assert.equal(alphaAt(out, 1, 1), 0);
});

test("outline only affects the clicked region unless whole layer", () => {
  const b = new PixelBuffer(16, 8);
  fillRect(b, 1, 3, 2, 2, BLUE);
  fillRect(b, 10, 3, 2, 2, BLUE);
  const one = computeOutlineEdit(b, 1, 3, baseOpts)!;
  assert.equal(alphaAt(one, 0, 2), 255);
  assert.equal(alphaAt(one, 9, 2), 0);
  const all = computeOutlineEdit(b, 1, 3, { ...baseOpts, wholeLayer: true })!;
  assert.equal(alphaAt(all, 0, 2), 255);
  assert.equal(alphaAt(all, 9, 2), 255);
});

test("outline never overwrites a neighbouring shape", () => {
  const b = new PixelBuffer(10, 6);
  fillRect(b, 1, 2, 2, 2, BLUE);
  fillRect(b, 4, 2, 2, 2, GREEN); // one gap pixel at x=3
  const out = computeOutlineEdit(b, 1, 2, baseOpts)!;
  assert.deepEqual(out.getPixel(4, 2), GREEN);
  assert.deepEqual(out.getPixel(3, 2), RED);
});

test("region connectivity: diagonal pixels join only with 8-way", () => {
  const b = new PixelBuffer(6, 6);
  b.setPixel(1, 1, 0, 0, 255, 255);
  b.setPixel(2, 2, 0, 0, 255, 255);
  const r4 = findOpaqueRegion(b, 1, 1, 4)!;
  const r8 = findOpaqueRegion(b, 1, 1, 8)!;
  assert.equal(r4[2 * 6 + 2], 0);
  assert.equal(r8[2 * 6 + 2], 1);
});

test("outline: transparent seed returns null; mask restricts writes", () => {
  const b = new PixelBuffer(8, 8);
  fillRect(b, 3, 3, 2, 2, BLUE);
  assert.equal(computeOutlineEdit(b, 0, 0, baseOpts), null);
  const mask = { contains: (x: number) => x >= 3 };
  const out = computeOutlineEdit(b, 3, 3, baseOpts, mask)!;
  assert.equal(alphaAt(out, 2, 3), 0);
  assert.equal(alphaAt(out, 5, 3), 255);
});

// --- color replace -------------------------------------------------------

test("global color replace hits all exact matches only", () => {
  const b = new PixelBuffer(4, 4);
  fillRect(b, 0, 0, 2, 2, BLUE);
  fillRect(b, 3, 3, 1, 1, BLUE);
  b.setPixel(2, 0, 0, 0, 250, 255);
  const out = replaceColorGlobal(b, BLUE, RED, 0);
  assert.deepEqual(out.getPixel(0, 0), RED);
  assert.deepEqual(out.getPixel(3, 3), RED);
  assert.deepEqual(out.getPixel(2, 0), [0, 0, 250, 255]);
});

test("tolerance widens the match", () => {
  const b = new PixelBuffer(4, 1);
  b.setPixel(0, 0, 0, 0, 255, 255);
  b.setPixel(1, 0, 0, 0, 250, 255);
  b.setPixel(2, 0, 0, 0, 200, 255);
  const out = replaceColorGlobal(b, BLUE, RED, 5);
  assert.deepEqual(out.getPixel(1, 0), RED);
  assert.deepEqual(out.getPixel(2, 0), [0, 0, 200, 255]);
});

test("contiguous replace leaves disconnected matches alone", () => {
  const b = new PixelBuffer(8, 4);
  fillRect(b, 0, 0, 2, 2, BLUE);
  fillRect(b, 5, 0, 2, 2, BLUE);
  const out = replaceColorContiguous(b, 0, 0, RED, 0, false);
  assert.deepEqual(out.getPixel(1, 1), RED);
  assert.deepEqual(out.getPixel(5, 0), BLUE);
});

test("contiguous replace: 4-way vs 8-way and mask", () => {
  const b = new PixelBuffer(4, 4);
  b.setPixel(0, 0, 0, 0, 255, 255);
  b.setPixel(1, 1, 0, 0, 255, 255);
  const four = replaceColorContiguous(b, 0, 0, RED, 0, false);
  assert.deepEqual(four.getPixel(1, 1), BLUE);
  const eight = replaceColorContiguous(b, 0, 0, RED, 0, true);
  assert.deepEqual(eight.getPixel(1, 1), RED);
  const masked = replaceColorContiguous(b, 0, 0, RED, 0, true, {
    contains: (x: number) => x === 0,
  });
  assert.deepEqual(masked.getPixel(0, 0), RED);
  assert.deepEqual(masked.getPixel(1, 1), BLUE);
});

test("contiguous tolerance is measured against the clicked color", () => {
  const b = new PixelBuffer(5, 1);
  for (let x = 0; x < 5; x++) b.setPixel(x, 0, 0, 0, 255 - x * 4, 255);
  // distances from seed: 0,4,8,12,16 -> tol 8 reaches x=2 only
  const out = replaceColorContiguous(b, 0, 0, RED, 8, false);
  assert.deepEqual(out.getPixel(2, 0), RED);
  assert.deepEqual(out.getPixel(3, 0), [0, 0, 243, 255]);
});

// --- keybindings / tool rail --------------------------------------------

import {
  ASEPRITE_KEYBINDINGS,
  PIXET_DEFAULT_KEYBINDINGS,
  resolveActionForChord,
} from "../src/engine/config/keybindings.ts";

test("new tools have unique chords in both presets", () => {
  for (const map of [PIXET_DEFAULT_KEYBINDINGS, ASEPRITE_KEYBINDINGS]) {
    const toolChords = Object.entries(map)
      .filter(([id, c]) => id.startsWith("tool.") && c)
      .map(([, c]) => c);
    assert.equal(new Set(toolChords).size, toolChords.length);
    assert.equal(resolveActionForChord("a", map), "tool.text");
    assert.equal(resolveActionForChord("shift+a", map), "tool.outline");
  }
  assert.equal(resolveActionForChord("r", PIXET_DEFAULT_KEYBINDINGS), "tool.colorReplace");
  assert.equal(resolveActionForChord("shift+r", ASEPRITE_KEYBINDINGS), "tool.colorReplace");
});
