// Pure geometry generators behind the sprite modifiers (spriteExtrude / spriteStack /
// spriteShape). Each takes the incoming flat card mesh (for its frame and material) plus the
// sprite pixels and returns a brand new PolyMeshData, or null when it would exceed `maxFaces`
// (or when there is nothing to build). UVs are in texel coordinates with v pointing down the
// image, matching the rest of the Model engine.
import { DEFAULT_MODEL3D_MATERIAL_ID } from "./Model3DEngine.ts";
import type {
  SpriteExtrudeModifier,
  SpriteExtrudeProfile,
  SpriteShapeModifier,
  SpriteStackModifier,
} from "./modifierTypes.ts";
import {
  buildCapsuleMesh,
  buildConeMesh,
  buildCylinderMesh,
  buildIcosphereMesh,
  buildPrismMesh,
  buildPyramidMesh,
  buildSphereMesh,
  buildWedgeMesh,
} from "./primitives.ts";
import type { SpriteLayerPixels, SpritePixels } from "./spritePixels.ts";
import type { PolyFace, PolyMeshData, Vec2, Vec3 } from "./types.ts";

/** Where the sprite sits in scene space: derived from the card's bounds. */
export interface CardFrame {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  zc: number;
  /** Scene units per sprite pixel horizontally / vertically. */
  sx: number;
  sy: number;
  materialId: string;
}

export function cardFrame(card: PolyMeshData, width: number, height: number): CardFrame {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let zs = 0;
  for (const v of card.vertices) {
    if (v[0] < minX) minX = v[0];
    if (v[0] > maxX) maxX = v[0];
    if (v[1] < minY) minY = v[1];
    if (v[1] > maxY) maxY = v[1];
    zs += v[2];
  }
  if (!Number.isFinite(minX) || maxX - minX < 1e-6 || maxY - minY < 1e-6) {
    minX = -width / 2;
    maxX = width / 2;
    minY = 0;
    maxY = height;
    zs = 0;
  }
  const n = Math.max(1, card.vertices.length);
  return {
    minX,
    maxX,
    minY,
    maxY,
    zc: zs / n,
    sx: (maxX - minX) / Math.max(1, width),
    sy: (maxY - minY) / Math.max(1, height),
    materialId: card.faces[0]?.materialId ?? DEFAULT_MODEL3D_MATERIAL_ID,
  };
}

function clean(n: number): number {
  const r = Math.round(n * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
}

class MeshBuilder {
  vertices: Vec3[] = [];
  faces: PolyFace[] = [];
  private keyed = new Map<string, number>();

  vertex(x: number, y: number, z: number): number {
    const cx = clean(x);
    const cy = clean(y);
    const cz = clean(z);
    const key = `${cx},${cy},${cz}`;
    const hit = this.keyed.get(key);
    if (hit !== undefined) return hit;
    const idx = this.vertices.length;
    this.vertices.push([cx, cy, cz]);
    this.keyed.set(key, idx);
    return idx;
  }

  /** Adds a quad; the winding is flipped when needed so its normal points along `hint`. */
  quad(id: string, pts: [Vec3, Vec3, Vec3, Vec3], uvs: [Vec2, Vec2, Vec2, Vec2], hint: Vec3, materialId: string): void {
    const e1: Vec3 = [pts[1][0] - pts[0][0], pts[1][1] - pts[0][1], pts[1][2] - pts[0][2]];
    const e2: Vec3 = [pts[3][0] - pts[0][0], pts[3][1] - pts[0][1], pts[3][2] - pts[0][2]];
    const nx = e1[1] * e2[2] - e1[2] * e2[1];
    const ny = e1[2] * e2[0] - e1[0] * e2[2];
    const nz = e1[0] * e2[1] - e1[1] * e2[0];
    const flip = nx * hint[0] + ny * hint[1] + nz * hint[2] < 0;
    const order = flip ? [0, 3, 2, 1] : [0, 1, 2, 3];
    this.faces.push({
      id,
      verts: order.map((i) => this.vertex(pts[i][0], pts[i][1], pts[i][2])),
      uvs: order.map((i): Vec2 => [clean(uvs[i][0]), clean(uvs[i][1])]),
      triSplit: "02",
      flatShading: true,
      materialId,
    });
  }

  done(): PolyMeshData {
    return { vertices: this.vertices, faces: this.faces };
  }
}

// ---------------------------------------------------------------------------
// Thickness (port of rotate3d buildThicknessMap, quantised to half pixels)
// ---------------------------------------------------------------------------

export function spriteOpaqueMask(px: SpritePixels, threshold: number): Uint8Array {
  const n = px.width * px.height;
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) mask[i] = px.rgba[i * 4 + 3] >= threshold ? 1 : 0;
  return mask;
}

/** Normalised per-pixel thickness in [0, 1]; transparent pixels are 0. */
export function buildSpriteThicknessMap(
  mask: Uint8Array,
  w: number,
  h: number,
  profile: SpriteExtrudeProfile,
  heightRgba: Uint8ClampedArray | undefined,
  depth: number
): Float32Array {
  const size = w * h;
  const map = new Float32Array(size);
  if (profile === "slab" || (profile === "heightmap" && !heightRgba)) {
    for (let i = 0; i < size; i++) map[i] = mask[i] ? 1 : 0;
    return map;
  }
  if (profile === "heightmap" && heightRgba) {
    for (let i = 0; i < size; i++) {
      if (!mask[i]) continue;
      const ha = heightRgba[i * 4 + 3];
      if (ha === 0) continue;
      const luma =
        (0.2126 * heightRgba[i * 4] + 0.7152 * heightRgba[i * 4 + 1] + 0.0722 * heightRgba[i * 4 + 2]) / 255;
      map[i] = luma * (ha / 255);
    }
    return map;
  }

  // 2-pass chamfer distance-to-transparent transform for "bevel" and "pillow".
  const INF = 1e6;
  const dist = new Float32Array(size);
  for (let i = 0; i < size; i++) dist[i] = mask[i] ? INF : 0;
  const DIAG = Math.SQRT2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let d = dist[i];
      if (d === 0) continue;
      const left = x > 0 ? dist[i - 1] : 0;
      const up = y > 0 ? dist[i - w] : 0;
      const upLeft = x > 0 && y > 0 ? dist[i - w - 1] : 0;
      const upRight = x + 1 < w && y > 0 ? dist[i - w + 1] : 0;
      if (left + 1 < d) d = left + 1;
      if (up + 1 < d) d = up + 1;
      if (upLeft + DIAG < d) d = upLeft + DIAG;
      if (upRight + DIAG < d) d = upRight + DIAG;
      dist[i] = d;
    }
  }
  let maxDist = 0;
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      let d = dist[i];
      if (d === 0) continue;
      const right = x + 1 < w ? dist[i + 1] : 0;
      const down = y + 1 < h ? dist[i + w] : 0;
      const downRight = x + 1 < w && y + 1 < h ? dist[i + w + 1] : 0;
      const downLeft = x > 0 && y + 1 < h ? dist[i + w - 1] : 0;
      if (right + 1 < d) d = right + 1;
      if (down + 1 < d) d = down + 1;
      if (downRight + DIAG < d) d = downRight + DIAG;
      if (downLeft + DIAG < d) d = downLeft + DIAG;
      dist[i] = d;
      if (d > maxDist) maxDist = d;
    }
  }
  if (maxDist <= 0) return map;
  if (profile === "bevel") {
    const bevelWidth = Math.max(1.5, Math.min(maxDist, Math.max(2, depth * 0.5)));
    for (let i = 0; i < size; i++) {
      const d = dist[i];
      if (d === 0) continue;
      map[i] = maxDist <= 1 ? 1 : Math.min(1, Math.max(0.05, d - 0.5) / bevelWidth);
    }
  } else {
    for (let i = 0; i < size; i++) {
      const d = dist[i];
      if (d === 0) continue;
      if (maxDist <= 1) {
        map[i] = 1;
      } else {
        const t = Math.min(1, Math.max(0.05, d - 0.5) / Math.max(1, maxDist - 0.5));
        const inv = 1 - t;
        map[i] = Math.sqrt(Math.max(0, 1 - inv * inv));
      }
    }
  }
  return map;
}

// ---------------------------------------------------------------------------
// Sprite Extrude
// ---------------------------------------------------------------------------

const EPS_UV = 0.01;

export function extrudeSprite(
  card: PolyMeshData,
  px: SpritePixels,
  m: SpriteExtrudeModifier,
  maxFaces: number
): PolyMeshData | null | undefined {
  const w = px.width;
  const h = px.height;
  if (w <= 0 || h <= 0) return undefined;
  const f = cardFrame(card, w, h);
  const mask = spriteOpaqueMask(px, m.alphaThreshold);
  const depth = Math.max(0, m.depthPx);

  // Per-pixel total thickness in pixels, quantised to half pixels (0 for depth 0).
  const thick = new Float32Array(w * h);
  if (depth > 0) {
    const t = buildSpriteThicknessMap(mask, w, h, m.profile, px.heightRgba, depth);
    for (let i = 0; i < thick.length; i++) {
      if (!mask[i]) continue;
      thick[i] = Math.max(0.5, Math.round(depth * t[i] * 2) / 2);
    }
  }
  const isOpaque = (c: number, r: number): boolean => c >= 0 && c < w && r >= 0 && r < h && mask[r * w + c] === 1;
  const T = (c: number, r: number): number => (isOpaque(c, r) ? thick[r * w + c] : -1);

  const b = new MeshBuilder();
  const mat = f.materialId;
  const X = (c: number): number => f.minX + c * f.sx;
  const Y = (r: number): number => f.maxY - r * f.sy;
  const Z = (t: number): number => f.zc + t * f.sx;
  const over = (): boolean => b.faces.length > maxFaces;

  const wall = (
    id: string,
    a: Vec3,
    bpt: Vec3,
    c: Vec3,
    d: Vec3,
    u0: number,
    u1: number,
    v: number,
    hint: Vec3
  ): void => {
    b.quad(id, [a, bpt, c, d], [[u0, v], [u1, v], [u1, v], [u0, v]], hint, mat);
  };

  for (let r = 0; r < h; r++) {
    let c = 0;
    while (c < w) {
      if (!isOpaque(c, r)) {
        c++;
        continue;
      }
      const t = T(c, r);
      let c1 = c + 1;
      while (c1 < w && isOpaque(c1, r) && T(c1, r) === t) c1++;
      const half = t / 2;
      const yT = Y(r);
      const yB = Y(r + 1);
      const x0 = X(c);
      const x1 = X(c1);
      // front (+Z) and back (-Z) faces over the run
      b.quad(
        `f-${r}-${c}`,
        [[x0, yB, Z(half)], [x1, yB, Z(half)], [x1, yT, Z(half)], [x0, yT, Z(half)]],
        [[c, r + 1], [c1, r + 1], [c1, r], [c, r]],
        [0, 0, 1],
        mat
      );
      if (depth > 0) {
        b.quad(
          `k-${r}-${c}`,
          [[x0, yB, Z(-half)], [x1, yB, Z(-half)], [x1, yT, Z(-half)], [x0, yT, Z(-half)]],
          [[c, r + 1], [c1, r + 1], [c1, r], [c, r]],
          [0, 0, -1],
          mat
        );
      }
      // left / right walls of the run (one row tall)
      if (depth > 0) {
        const sides: Array<{ nc: number; xw: number; hint: Vec3; tag: string; uc: number }> = [
          { nc: c - 1, xw: x0, hint: [-1, 0, 0], tag: "l", uc: c },
          { nc: c1, xw: x1, hint: [1, 0, 0], tag: "r", uc: c1 - 1 },
        ];
        for (const s of sides) {
          const tn = T(s.nc, r);
          const uv = s.uc + 0.5;
          const vv = r + 0.5;
          if (tn < 0) {
            wall(`w${s.tag}-${r}-${c}`, [s.xw, yB, Z(-half)], [s.xw, yB, Z(half)], [s.xw, yT, Z(half)], [s.xw, yT, Z(-half)], uv, uv, vv, s.hint);
          } else if (tn < t) {
            const hn = tn / 2;
            wall(`w${s.tag}f-${r}-${c}`, [s.xw, yB, Z(hn)], [s.xw, yB, Z(half)], [s.xw, yT, Z(half)], [s.xw, yT, Z(hn)], uv, uv, vv, s.hint);
            wall(`w${s.tag}k-${r}-${c}`, [s.xw, yB, Z(-half)], [s.xw, yB, Z(-hn)], [s.xw, yT, Z(-hn)], [s.xw, yT, Z(-half)], uv, uv, vv, s.hint);
          }
        }
      }
      if (over()) return null;
      c = c1;
    }
    if (depth > 0) {
      // top (r-1) and bottom (r+1) walls: merge columns with identical neighbour thickness.
      for (const dir of [-1, 1] as const) {
        let c = 0;
        while (c < w) {
          const t = T(c, r);
          const tn = T(c, r + dir);
          if (t < 0 || !(tn < t)) {
            c++;
            continue;
          }
          let c1 = c + 1;
          while (c1 < w && T(c1, r) === t && T(c1, r + dir) === tn) c1++;
          const yw = dir < 0 ? Y(r) : Y(r + 1);
          const x0 = X(c);
          const x1 = X(c1);
          const half = t / 2;
          const hint: Vec3 = [0, dir < 0 ? 1 : -1, 0];
          const u0 = c + EPS_UV;
          const u1 = c1 - EPS_UV;
          const vv = r + 0.5;
          const tag = dir < 0 ? "t" : "b";
          if (tn < 0) {
            wall(`w${tag}-${r}-${c}`, [x0, yw, Z(-half)], [x1, yw, Z(-half)], [x1, yw, Z(half)], [x0, yw, Z(half)], u0, u1, vv, hint);
          } else {
            const hn = tn / 2;
            wall(`w${tag}f-${r}-${c}`, [x0, yw, Z(hn)], [x1, yw, Z(hn)], [x1, yw, Z(half)], [x0, yw, Z(half)], u0, u1, vv, hint);
            wall(`w${tag}k-${r}-${c}`, [x0, yw, Z(-half)], [x1, yw, Z(-half)], [x1, yw, Z(-hn)], [x0, yw, Z(-hn)], u0, u1, vv, hint);
          }
          if (over()) return null;
          c = c1;
        }
      }
    }
  }
  if (b.faces.length === 0) return undefined;
  return b.done();
}

// ---------------------------------------------------------------------------
// Sprite Stack
// ---------------------------------------------------------------------------

export function stackSprite(
  card: PolyMeshData,
  layers: ReadonlyArray<SpriteLayerPixels>,
  m: SpriteStackModifier,
  maxFaces: number
): PolyMeshData | null | undefined {
  if (layers.length === 0) return undefined;
  const w = layers[0].width;
  const h = layers[0].height;
  const f = cardFrame(card, w, h);
  const b = new MeshBuilder();
  const spacing = Math.max(0.01, m.sliceSpacingPx) * f.sx;
  const zTop = f.zc - (h * f.sy) / 2;
  layers.forEach((layer, i) => {
    if (layer.width !== w || layer.height !== h) return;
    const mat = m.layerMaterials[layer.layerId] ?? f.materialId;
    const y = f.minY + i * spacing;
    for (let r = 0; r < h; r++) {
      let c = 0;
      while (c < w) {
        if (layer.rgba[(r * w + c) * 4 + 3] < m.alphaThreshold) {
          c++;
          continue;
        }
        let c1 = c + 1;
        while (c1 < w && layer.rgba[(r * w + c1) * 4 + 3] >= m.alphaThreshold) c1++;
        const x0 = f.minX + c * f.sx;
        const x1 = f.minX + c1 * f.sx;
        const z0 = zTop + r * f.sy;
        const z1 = zTop + (r + 1) * f.sy;
        b.quad(
          `s${i}-${r}-${c}`,
          [[x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]],
          [[c, r + 1], [c1, r + 1], [c1, r], [c, r]],
          [0, 1, 0],
          mat
        );
        c = c1;
      }
    }
  });
  if (b.faces.length > maxFaces) return null;
  return b.done();
}

// ---------------------------------------------------------------------------
// Sprite Shape
// ---------------------------------------------------------------------------

export function spriteOpaqueBox(
  px: SpritePixels,
  threshold: number
): { minU: number; maxU: number; minV: number; maxV: number } | null {
  let minU = px.width;
  let maxU = -1;
  let minV = px.height;
  let maxV = -1;
  for (let v = 0; v < px.height; v++) {
    for (let u = 0; u < px.width; u++) {
      if (px.rgba[(v * px.width + u) * 4 + 3] >= threshold) {
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
    }
  }
  return maxU < minU ? null : { minU, maxU, minV, maxV };
}

function clampSize(v: number, auto: number): number {
  const base = v > 0 ? v : auto > 0 ? auto : 1;
  return Math.max(1, Math.min(96, Math.round(base)));
}

function flatTriangle(sx: number, sy: number, mat: string): PolyMeshData {
  return {
    vertices: [
      [-sx / 2, 0, 0],
      [sx / 2, 0, 0],
      [0, sy, 0],
    ],
    faces: [{ id: "tri", verts: [0, 1, 2], uvs: [[0, 0], [0, 0], [0, 0]], flatShading: true, materialId: mat }],
  };
}

function flatCard(sx: number, sy: number, mat: string): PolyMeshData {
  return {
    vertices: [
      [-sx / 2, 0, 0],
      [sx / 2, 0, 0],
      [sx / 2, sy, 0],
      [-sx / 2, sy, 0],
    ],
    faces: [{ id: "card", verts: [0, 1, 2, 3], uvs: [[0, 0], [0, 0], [0, 0], [0, 0]], triSplit: "02", flatShading: true, materialId: mat }],
  };
}

export function shapeSprite(
  card: PolyMeshData,
  px: SpritePixels,
  m: SpriteShapeModifier,
  maxFaces: number
): PolyMeshData | null | undefined {
  const box = spriteOpaqueBox(px, m.alphaThreshold);
  if (!box) return undefined;
  const f = cardFrame(card, px.width, px.height);
  const boxW = box.maxU - box.minU + 1;
  const boxH = box.maxV - box.minV + 1;
  let sizeX = clampSize(m.sizeX, boxW);
  const sizeY = clampSize(m.sizeY, boxH);
  let sizeZ = clampSize(m.sizeZ, Math.min(sizeX, sizeY));
  if (m.shape === "sphere" || m.shape === "icosphere") {
    const d = Math.max(sizeX, sizeY);
    sizeX = d;
    sizeZ = d;
  }
  const sy = m.shape === "sphere" || m.shape === "icosphere" ? sizeX : sizeY;
  const mat = f.materialId;
  let mesh: PolyMeshData;
  switch (m.shape) {
    case "card":
      mesh = flatCard(sizeX, sy, mat);
      break;
    case "triangleCard":
      mesh = flatTriangle(sizeX, sy, mat);
      break;
    case "sphere":
    case "ellipsoid":
      mesh = buildSphereMesh(sizeX, sy, sizeZ, m.segments, m.rings, mat);
      break;
    case "icosphere":
      mesh = buildIcosphereMesh(sizeX, sy, sizeZ, mat);
      break;
    case "capsule":
      mesh = buildCapsuleMesh(sizeX, sy, sizeZ, m.segments, m.rings, mat);
      break;
    case "cylinder":
      mesh = buildCylinderMesh(sizeX, sy, sizeZ, m.segments, mat);
      break;
    case "cone":
      mesh = buildConeMesh(sizeX, sy, sizeZ, m.segments, mat);
      break;
    case "prism":
      mesh = buildPrismMesh(sizeX, sy, sizeZ, mat);
      break;
    case "pyramid":
      mesh = buildPyramidMesh(sizeX, sy, sizeZ, mat);
      break;
    case "wedge":
      mesh = buildWedgeMesh(sizeX, sy, sizeZ, mat);
      break;
  }
  if (mesh.faces.length > maxFaces) return null;

  const flipApex = m.apex === "down" && (m.shape === "cone" || m.shape === "pyramid" || m.shape === "triangleCard");

  // Planar projection along Z onto the sprite's opaque box: the front shows the sprite and the
  // back shows it mirrored (viewed from behind). Texels stay in pixel coordinates.
  const vertices: Vec3[] = mesh.vertices.map(([x, y, z]) => [x, flipApex ? sy - y : y, z]);
  const project = (v: Vec3): Vec2 => [
    box.minU + (v[0] / sizeX + 0.5) * boxW,
    box.maxV + 1 - (v[1] / sy) * boxH,
  ];
  const maxU = px.width - 1e-3;
  const maxV = px.height - 1e-3;
  const kept: PolyFace[] = [];
  for (const face of mesh.faces) {
    const verts = flipApex ? [...face.verts].reverse() : face.verts;
    const uvs = verts.map((vi) => project(vertices[vi]));
    if (m.clipToAlpha) {
      let cu = 0;
      let cv = 0;
      for (const uv of uvs) {
        cu += uv[0];
        cv += uv[1];
      }
      cu /= uvs.length;
      cv /= uvs.length;
      const tx = Math.max(0, Math.min(px.width - 1, Math.floor(Math.min(maxU, cu))));
      const ty = Math.max(0, Math.min(px.height - 1, Math.floor(Math.min(maxV, cv))));
      if (px.rgba[(ty * px.width + tx) * 4 + 3] < m.alphaThreshold) continue;
    }
    kept.push({
      id: face.id,
      verts: [...verts],
      uvs: uvs.map((uv): Vec2 => [clean(uv[0]), clean(uv[1])]),
      triSplit: verts.length === 4 ? "02" : undefined,
      flatShading: true,
      materialId: mat,
    });
  }
  if (kept.length === 0) return undefined;

  // Compact + place in scene space (centred on the card, base on the card's bottom).
  const remap = new Map<number, number>();
  const outVerts: Vec3[] = [];
  const cx = (f.minX + f.maxX) / 2;
  for (const face of kept) {
    face.verts = face.verts.map((vi) => {
      let ni = remap.get(vi);
      if (ni === undefined) {
        ni = outVerts.length;
        remap.set(vi, ni);
        const v = vertices[vi];
        outVerts.push([clean(cx + v[0] * f.sx), clean(f.minY + v[1] * f.sy), clean(f.zc + v[2] * f.sx)]);
      }
      return ni;
    });
  }
  return { vertices: outVerts, faces: kept };
}
