import { PixelBuffer, type RGBA } from "../document/PixelBuffer.ts";
import { applyOutlineFilter, type PixelMask } from "./filters.ts";

export interface OutlineToolOptions {
  placement: "outside" | "inside";
  /** Corners on: the outline also touches diagonal neighbours (8-connected). */
  corners: boolean;
  /** Connectivity used to find the clicked region. */
  regionConnectivity: 4 | 8;
  /** Ignore contiguity: outline every non-transparent pixel of the layer. */
  wholeLayer: boolean;
  color: RGBA;
}

const OFFSETS_4: readonly [number, number][] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];
const OFFSETS_8: readonly [number, number][] = [
  ...OFFSETS_4,
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
];

/**
 * Flood-fills the connected set of non-transparent pixels containing (x, y).
 * Returns a 0/1 mask, or null when the seed is out of bounds or transparent.
 */
export function findOpaqueRegion(
  buf: PixelBuffer,
  x: number,
  y: number,
  connectivity: 4 | 8
): Uint8Array | null {
  const w = buf.width;
  const h = buf.height;
  if (x < 0 || y < 0 || x >= w || y >= h) return null;
  const d = buf.data;
  if (d[(y * w + x) * 4 + 3] === 0) return null;
  const offsets = connectivity === 8 ? OFFSETS_8 : OFFSETS_4;
  const region = new Uint8Array(w * h);
  const stack: number[] = [y * w + x];
  region[y * w + x] = 1;
  while (stack.length > 0) {
    const cell = stack.pop()!;
    const cx = cell % w;
    const cy = (cell - cx) / w;
    for (const [dx, dy] of offsets) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const nc = ny * w + nx;
      if (region[nc] || d[nc * 4 + 3] === 0) continue;
      region[nc] = 1;
      stack.push(nc);
    }
  }
  return region;
}

/**
 * Computes a 1px outline for the region at (x, y) (or the whole layer) and
 * returns a new buffer, or null when there is nothing to outline. Reuses the
 * outline filter, restricted to the region so neighbouring shapes are not
 * touched: outside never overwrites existing pixels.
 */
export function computeOutlineEdit(
  buf: PixelBuffer,
  x: number,
  y: number,
  opts: OutlineToolOptions,
  mask?: PixelMask
): PixelBuffer | null {
  const w = buf.width;
  const h = buf.height;
  const src = buf.data;
  let region: Uint8Array | null;
  if (opts.wholeLayer) {
    region = new Uint8Array(w * h);
    let any = false;
    for (let i = 0; i < w * h; i++) {
      if (src[i * 4 + 3] > 0) {
        region[i] = 1;
        any = true;
      }
    }
    if (!any) return null;
  } else {
    region = findOpaqueRegion(buf, x, y, opts.regionConnectivity);
    if (!region) return null;
  }

  const regionBuf = new PixelBuffer(w, h);
  for (let i = 0; i < w * h; i++) {
    if (!region[i]) continue;
    regionBuf.data[i * 4] = src[i * 4];
    regionBuf.data[i * 4 + 1] = src[i * 4 + 1];
    regionBuf.data[i * 4 + 2] = src[i * 4 + 2];
    regionBuf.data[i * 4 + 3] = src[i * 4 + 3];
  }
  const outlined = applyOutlineFilter(
    regionBuf,
    {
      thickness: 1,
      connectivity: opts.corners ? 8 : 4,
      placement: opts.placement,
      mode: "solid",
      color: opts.color,
    },
    mask
  );

  const out = buf.clone();
  const dst = out.data;
  const o = outlined.data;
  let changed = false;
  for (let i = 0; i < w * h; i++) {
    const idx = i * 4;
    if (opts.placement === "outside") {
      if (region[i] || src[idx + 3] > 0 || o[idx + 3] === 0) continue;
    } else {
      if (!region[i]) continue;
      if (
        o[idx] === src[idx] &&
        o[idx + 1] === src[idx + 1] &&
        o[idx + 2] === src[idx + 2] &&
        o[idx + 3] === src[idx + 3]
      ) {
        continue;
      }
    }
    dst[idx] = o[idx];
    dst[idx + 1] = o[idx + 1];
    dst[idx + 2] = o[idx + 2];
    dst[idx + 3] = o[idx + 3];
    changed = true;
  }
  if (!changed) return null;
  out.markAllDirty();
  return out;
}
