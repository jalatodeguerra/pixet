import { PixelBuffer, type RGBA } from "../document/PixelBuffer.ts";
import { applyColorReplace, type PixelMask } from "./filters.ts";

export type ColorReplaceScope = "contiguous" | "layer" | "frames" | "all";

/** Chebyshev distance over RGBA, matching the Color Replace filter. */
export function colorDistance(
  data: Uint8ClampedArray,
  idx: number,
  c: RGBA
): number {
  return Math.max(
    Math.abs(data[idx] - c[0]),
    Math.abs(data[idx + 1] - c[1]),
    Math.abs(data[idx + 2] - c[2]),
    Math.abs(data[idx + 3] - c[3])
  );
}

/** Replaces every pixel within `tolerance` of `from` (whole buffer). */
export function replaceColorGlobal(
  buf: PixelBuffer,
  from: RGBA,
  to: RGBA,
  tolerance: number,
  mask?: PixelMask
): PixelBuffer {
  return applyColorReplace(buf, { fromRgba: from, toRgba: to, tolerance }, mask);
}

/**
 * Replaces the connected region around (x, y) whose pixels are within
 * `tolerance` of the clicked pixel's color. Distance is measured against the
 * clicked color (not neighbours) so tolerance cannot creep.
 */
export function replaceColorContiguous(
  buf: PixelBuffer,
  x: number,
  y: number,
  to: RGBA,
  tolerance: number,
  diagonal8: boolean,
  mask?: PixelMask
): PixelBuffer {
  const out = buf.clone();
  const w = out.width;
  const h = out.height;
  if (x < 0 || y < 0 || x >= w || y >= h) return out;
  const d = out.data;
  const seed = buf.getPixel(x, y);
  const tol = Math.max(0, tolerance);
  const visited = new Uint8Array(w * h);
  const stack: number[] = [y * w + x];
  visited[y * w + x] = 1;
  const offsets: [number, number][] = diagonal8
    ? [
        [0, -1],
        [1, 0],
        [0, 1],
        [-1, 0],
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ]
    : [
        [0, -1],
        [1, 0],
        [0, 1],
        [-1, 0],
      ];
  const src = buf.data;
  while (stack.length > 0) {
    const cell = stack.pop()!;
    const cx = cell % w;
    const cy = (cell - cx) / w;
    if (!mask || mask.contains(cx, cy)) {
      d[cell * 4] = to[0];
      d[cell * 4 + 1] = to[1];
      d[cell * 4 + 2] = to[2];
      d[cell * 4 + 3] = to[3];
    }
    for (const [dx, dy] of offsets) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const nc = ny * w + nx;
      if (visited[nc]) continue;
      visited[nc] = 1;
      if (colorDistance(src, nc * 4, seed) <= tol) stack.push(nc);
    }
  }
  out.markAllDirty();
  return out;
}
