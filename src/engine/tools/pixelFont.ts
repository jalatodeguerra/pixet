/**
 * Built-in bitmap pixel fonts for the Text tool. No external assets: glyph
 * data is embedded here. Pure functions, no DOM or store access.
 */

export type PixelFontId = "tiny3x5" | "std5x7";

export interface PixelFontInfo {
  id: PixelFontId;
  label: string;
  /** Glyph cell width in pixels. */
  glyphWidth: number;
  /** Glyph cell height in pixels (includes the descender row for 5x7). */
  glyphHeight: number;
}

export const PIXEL_FONTS: readonly PixelFontInfo[] = [
  { id: "tiny3x5", label: "Tiny 3x5", glyphWidth: 3, glyphHeight: 5 },
  { id: "std5x7", label: "Standard 5x7", glyphWidth: 5, glyphHeight: 8 },
];

export interface TextPoint {
  x: number;
  y: number;
}

export interface TextLayoutOptions {
  font: PixelFontId;
  /** Extra blank pixels between glyphs. */
  letterSpacing: number;
  /** Extra blank pixels between lines. */
  lineSpacing: number;
}

export interface TextLayout {
  /** Lit pixels relative to the text origin (top-left of the first glyph). */
  pixels: TextPoint[];
  width: number;
  height: number;
  /** Caret cell (top-left) at the end of the text, for the editing preview. */
  caretX: number;
  caretY: number;
  lines: number;
}

/** 3x5 caps font as "row/row/row/row/row". Lowercase folds to uppercase. */
const TINY_GLYPHS: Record<string, string> = {
  " ": "".padEnd(0),
  A: ".#./#.#/###/#.#/#.#",
  B: "##./#.#/##./#.#/##.",
  C: ".##/#../#../#../.##",
  D: "##./#.#/#.#/#.#/##.",
  E: "###/#../##./#../###",
  F: "###/#../##./#../#..",
  G: ".##/#../#.#/#.#/.##",
  H: "#.#/#.#/###/#.#/#.#",
  I: "###/.#./.#./.#./###",
  J: "..#/..#/..#/#.#/.#.",
  K: "#.#/#.#/##./#.#/#.#",
  L: "#../#../#../#../###",
  M: "#.#/###/###/#.#/#.#",
  N: "##./#.#/#.#/#.#/#.#",
  O: ".#./#.#/#.#/#.#/.#.",
  P: "##./#.#/##./#../#..",
  Q: ".#./#.#/#.#/##./.##",
  R: "##./#.#/##./#.#/#.#",
  S: ".##/#../.#./..#/##.",
  T: "###/.#./.#./.#./.#.",
  U: "#.#/#.#/#.#/#.#/###",
  V: "#.#/#.#/#.#/#.#/.#.",
  W: "#.#/#.#/###/###/#.#",
  X: "#.#/#.#/.#./#.#/#.#",
  Y: "#.#/#.#/.#./.#./.#.",
  Z: "###/..#/.#./#../###",
  "0": "###/#.#/#.#/#.#/###",
  "1": ".#./##./.#./.#./###",
  "2": "##./..#/.#./#../###",
  "3": "##./..#/.#./..#/##.",
  "4": "#.#/#.#/###/..#/..#",
  "5": "###/#../##./..#/##.",
  "6": ".##/#../###/#.#/###",
  "7": "###/..#/.#./.#./.#.",
  "8": "###/#.#/###/#.#/###",
  "9": "###/#.#/###/..#/##.",
  "!": ".#./.#./.#./.../.#.",
  '"': "#.#/#.#/.../.../...",
  "#": "#.#/###/#.#/###/#.#",
  $: ".##/##./.#./.##/##.",
  "%": "#.#/..#/.#./#../#.#",
  "&": ".#./#.#/.#./#.#/.##",
  "'": ".#./.#./.../.../...",
  "(": ".##/#../#../#../.##",
  ")": "##./..#/..#/..#/##.",
  "*": "#.#/.#./###/.#./#.#",
  "+": ".../.#./###/.#./...",
  ",": ".../.../.../.#./#..",
  "-": ".../.../###/.../...",
  ".": ".../.../.../.../.#.",
  "/": "..#/..#/.#./#../#..",
  ":": ".../.#./.../.#./...",
  ";": ".../.#./.../.#./#..",
  "<": "..#/.#./#../.#./..#",
  "=": ".../###/.../###/...",
  ">": "#../.#./..#/.#./#..",
  "?": "##./..#/.#./.../.#.",
  "@": ".#./#.#/###/#../.##",
  "[": "###/#../#../#../###",
  "\\": "#../#../.#./..#/..#",
  "]": "###/..#/..#/..#/###",
  "^": ".#./#.#/.../.../...",
  _: ".../.../.../.../###",
  "`": "#../.#./.../.../...",
  "{": ".##/.#./##./.#./.##",
  "|": ".#./.#./.#./.#./.#.",
  "}": "##./.#./.##/.#./##.",
  "~": ".../.##/##./.../...",
};

/**
 * Classic 5x7 ASCII font, 5 column bytes per glyph for chars 0x20..0x7E.
 * Bit 0 is the top row; bit 7 is the descender row (g j p q y , ;).
 */
const STD_COLUMNS: readonly (readonly number[])[] = [
  [0x00, 0x00, 0x00, 0x00, 0x00], // space
  [0x00, 0x00, 0x5f, 0x00, 0x00], // !
  [0x00, 0x07, 0x00, 0x07, 0x00], // "
  [0x14, 0x7f, 0x14, 0x7f, 0x14], // #
  [0x24, 0x2a, 0x7f, 0x2a, 0x12], // $
  [0x23, 0x13, 0x08, 0x64, 0x62], // %
  [0x36, 0x49, 0x56, 0x20, 0x50], // &
  [0x00, 0x05, 0x03, 0x00, 0x00], // '
  [0x00, 0x1c, 0x22, 0x41, 0x00], // (
  [0x00, 0x41, 0x22, 0x1c, 0x00], // )
  [0x2a, 0x1c, 0x7f, 0x1c, 0x2a], // *
  [0x08, 0x08, 0x3e, 0x08, 0x08], // +
  [0x00, 0xa0, 0x60, 0x00, 0x00], // ,
  [0x08, 0x08, 0x08, 0x08, 0x08], // -
  [0x00, 0x60, 0x60, 0x00, 0x00], // .
  [0x20, 0x10, 0x08, 0x04, 0x02], // /
  [0x3e, 0x51, 0x49, 0x45, 0x3e], // 0
  [0x00, 0x42, 0x7f, 0x40, 0x00], // 1
  [0x72, 0x49, 0x49, 0x49, 0x46], // 2
  [0x21, 0x41, 0x49, 0x4d, 0x33], // 3
  [0x18, 0x14, 0x12, 0x7f, 0x10], // 4
  [0x27, 0x45, 0x45, 0x45, 0x39], // 5
  [0x3c, 0x4a, 0x49, 0x49, 0x31], // 6
  [0x41, 0x21, 0x11, 0x09, 0x07], // 7
  [0x36, 0x49, 0x49, 0x49, 0x36], // 8
  [0x46, 0x49, 0x49, 0x29, 0x1e], // 9
  [0x00, 0x00, 0x14, 0x00, 0x00], // :
  [0x00, 0x80, 0x34, 0x00, 0x00], // ;
  [0x00, 0x08, 0x14, 0x22, 0x41], // <
  [0x14, 0x14, 0x14, 0x14, 0x14], // =
  [0x41, 0x22, 0x14, 0x08, 0x00], // >
  [0x02, 0x01, 0x59, 0x09, 0x06], // ?
  [0x3e, 0x41, 0x5d, 0x59, 0x4e], // @
  [0x7c, 0x12, 0x11, 0x12, 0x7c], // A
  [0x7f, 0x49, 0x49, 0x49, 0x36], // B
  [0x3e, 0x41, 0x41, 0x41, 0x22], // C
  [0x7f, 0x41, 0x41, 0x41, 0x3e], // D
  [0x7f, 0x49, 0x49, 0x49, 0x41], // E
  [0x7f, 0x09, 0x09, 0x09, 0x01], // F
  [0x3e, 0x41, 0x41, 0x51, 0x73], // G
  [0x7f, 0x08, 0x08, 0x08, 0x7f], // H
  [0x00, 0x41, 0x7f, 0x41, 0x00], // I
  [0x20, 0x40, 0x41, 0x3f, 0x01], // J
  [0x7f, 0x08, 0x14, 0x22, 0x41], // K
  [0x7f, 0x40, 0x40, 0x40, 0x40], // L
  [0x7f, 0x02, 0x1c, 0x02, 0x7f], // M
  [0x7f, 0x04, 0x08, 0x10, 0x7f], // N
  [0x3e, 0x41, 0x41, 0x41, 0x3e], // O
  [0x7f, 0x09, 0x09, 0x09, 0x06], // P
  [0x3e, 0x41, 0x51, 0x21, 0x5e], // Q
  [0x7f, 0x09, 0x19, 0x29, 0x46], // R
  [0x26, 0x49, 0x49, 0x49, 0x32], // S
  [0x01, 0x01, 0x7f, 0x01, 0x01], // T
  [0x3f, 0x40, 0x40, 0x40, 0x3f], // U
  [0x1f, 0x20, 0x40, 0x20, 0x1f], // V
  [0x3f, 0x40, 0x38, 0x40, 0x3f], // W
  [0x63, 0x14, 0x08, 0x14, 0x63], // X
  [0x07, 0x08, 0x70, 0x08, 0x07], // Y
  [0x61, 0x51, 0x49, 0x45, 0x43], // Z
  [0x00, 0x7f, 0x41, 0x41, 0x00], // [
  [0x02, 0x04, 0x08, 0x10, 0x20], // backslash
  [0x00, 0x41, 0x41, 0x7f, 0x00], // ]
  [0x04, 0x02, 0x01, 0x02, 0x04], // ^
  [0x40, 0x40, 0x40, 0x40, 0x40], // _
  [0x00, 0x01, 0x02, 0x04, 0x00], // `
  [0x20, 0x54, 0x54, 0x54, 0x78], // a
  [0x7f, 0x48, 0x44, 0x44, 0x38], // b
  [0x38, 0x44, 0x44, 0x44, 0x20], // c
  [0x38, 0x44, 0x44, 0x48, 0x7f], // d
  [0x38, 0x54, 0x54, 0x54, 0x18], // e
  [0x08, 0x7e, 0x09, 0x01, 0x02], // f
  [0x18, 0xa4, 0xa4, 0xa4, 0x7c], // g
  [0x7f, 0x08, 0x04, 0x04, 0x78], // h
  [0x00, 0x44, 0x7d, 0x40, 0x00], // i
  [0x40, 0x80, 0x84, 0x7d, 0x00], // j
  [0x7f, 0x10, 0x28, 0x44, 0x00], // k
  [0x00, 0x41, 0x7f, 0x40, 0x00], // l
  [0x7c, 0x04, 0x18, 0x04, 0x78], // m
  [0x7c, 0x08, 0x04, 0x04, 0x78], // n
  [0x38, 0x44, 0x44, 0x44, 0x38], // o
  [0xfc, 0x24, 0x24, 0x24, 0x18], // p
  [0x18, 0x24, 0x24, 0x18, 0xfc], // q
  [0x7c, 0x08, 0x04, 0x04, 0x08], // r
  [0x48, 0x54, 0x54, 0x54, 0x20], // s
  [0x04, 0x3f, 0x44, 0x40, 0x20], // t
  [0x3c, 0x40, 0x40, 0x20, 0x7c], // u
  [0x1c, 0x20, 0x40, 0x20, 0x1c], // v
  [0x3c, 0x40, 0x30, 0x40, 0x3c], // w
  [0x44, 0x28, 0x10, 0x28, 0x44], // x
  [0x1c, 0xa0, 0xa0, 0xa0, 0x7c], // y
  [0x44, 0x64, 0x54, 0x4c, 0x44], // z
  [0x00, 0x08, 0x36, 0x41, 0x00], // {
  [0x00, 0x00, 0x7f, 0x00, 0x00], // |
  [0x00, 0x41, 0x36, 0x08, 0x00], // }
  [0x08, 0x04, 0x08, 0x10, 0x08], // ~
];

type GlyphRows = readonly string[];

function parseTiny(spec: string): GlyphRows {
  const rows = spec === "" ? [] : spec.split("/");
  while (rows.length < 5) rows.push("...");
  return rows;
}

function stdRows(columns: readonly number[]): GlyphRows {
  const rows: string[] = [];
  for (let y = 0; y < 8; y++) {
    let r = "";
    for (let x = 0; x < 5; x++) r += (columns[x] >> y) & 1 ? "#" : ".";
    rows.push(r);
  }
  return rows;
}

const glyphCache = new Map<string, GlyphRows | null>();

/** Glyph as rows of "#"/"." for a character, or null when unsupported. */
export function getGlyphRows(font: PixelFontId, ch: string): GlyphRows | null {
  const key = `${font}:${ch}`;
  const hit = glyphCache.get(key);
  if (hit !== undefined) return hit;
  let rows: GlyphRows | null = null;
  const code = ch.length === 1 ? ch.charCodeAt(0) : -1;
  if (font === "tiny3x5") {
    const spec = TINY_GLYPHS[ch] ?? TINY_GLYPHS[ch.toUpperCase()];
    if (spec !== undefined) rows = parseTiny(spec);
  } else if (code >= 0x20 && code <= 0x7e) {
    rows = stdRows(STD_COLUMNS[code - 0x20]);
  }
  glyphCache.set(key, rows);
  return rows;
}

/** Characters (printable ASCII) the given font can draw. */
export function fontCoverage(font: PixelFontId): string {
  let out = "";
  for (let c = 0x20; c <= 0x7e; c++) {
    const ch = String.fromCharCode(c);
    if (getGlyphRows(font, ch)) out += ch;
  }
  return out;
}

export function getPixelFont(id: PixelFontId): PixelFontInfo {
  return PIXEL_FONTS.find((f) => f.id === id) ?? PIXEL_FONTS[0];
}

/** Lays out (possibly multi-line) text into lit pixels. */
export function layoutText(text: string, opts: TextLayoutOptions): TextLayout {
  const info = getPixelFont(opts.font);
  const letter = Math.max(0, Math.round(opts.letterSpacing));
  const line = Math.max(0, Math.round(opts.lineSpacing));
  const advance = info.glyphWidth + letter;
  const lineAdvance = info.glyphHeight + line;
  const lines = text.replace(/\r/g, "").split("\n");
  const pixels: TextPoint[] = [];
  let maxCols = 0;
  for (let li = 0; li < lines.length; li++) {
    const chars = Array.from(lines[li]);
    maxCols = Math.max(maxCols, chars.length);
    for (let ci = 0; ci < chars.length; ci++) {
      const rows = getGlyphRows(opts.font, chars[ci]);
      if (!rows) continue;
      const ox = ci * advance;
      const oy = li * lineAdvance;
      for (let y = 0; y < rows.length; y++) {
        const row = rows[y];
        for (let x = 0; x < row.length; x++) {
          if (row[x] === "#") pixels.push({ x: ox + x, y: oy + y });
        }
      }
    }
  }
  const lastChars = Array.from(lines[lines.length - 1]).length;
  return {
    pixels,
    width: maxCols > 0 ? maxCols * advance - letter : 0,
    height: lines.length * lineAdvance - line,
    caretX: lastChars * advance,
    caretY: (lines.length - 1) * lineAdvance,
    lines: lines.length,
  };
}

/** 8-connected 1px halo around a pixel set (excluding the set itself). */
export function outlineOfPixels(pixels: readonly TextPoint[]): TextPoint[] {
  const lit = new Set<string>();
  for (const p of pixels) lit.add(`${p.x},${p.y}`);
  const seen = new Set<string>();
  const out: TextPoint[] = [];
  for (const p of pixels) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const x = p.x + dx;
        const y = p.y + dy;
        const key = `${x},${y}`;
        if (lit.has(key) || seen.has(key)) continue;
        seen.add(key);
        out.push({ x, y });
      }
    }
  }
  return out;
}

export interface TextStampOptions extends TextLayoutOptions {
  outline: boolean;
}

export interface TextStamp {
  fill: TextPoint[];
  outline: TextPoint[];
}

/** Final pixel sets (fill + optional outline) placed at (originX, originY). */
export function renderTextStamp(
  text: string,
  originX: number,
  originY: number,
  opts: TextStampOptions
): TextStamp {
  const layout = layoutText(text, opts);
  const shift = (p: TextPoint): TextPoint => ({
    x: p.x + originX,
    y: p.y + originY,
  });
  const fill = layout.pixels.map(shift);
  const outline = opts.outline ? outlineOfPixels(layout.pixels).map(shift) : [];
  return { fill, outline };
}
