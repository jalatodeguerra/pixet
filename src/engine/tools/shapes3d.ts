/**
 * Pure shape core for the sprite-to-3D shape library.
 *
 * Everything here is React-free, DOM-free and Three-free: it is the analytic
 * geometry the CPU ray marcher in `rotate3d.ts` queries per pixel. Shapes are
 * convex closed surfaces expressed either as an intersection of half-spaces
 * (polyhedra) or as an analytic quadric (sphere / ellipsoid / capsule), so a
 * camera ray is resolved in closed form instead of being marched.
 *
 * Coordinates are the renderer's local sprite space: `x` right, `y` down,
 * `z` toward the viewer, origin at the sprite centre, all dimensions in sprite
 * pixels. Sprite texel coordinates are `u = x + (W-1)/2`, `v = y + (H-1)/2`.
 */

function clampNum(value: number, lo: number, hi: number): number {
  return value < lo ? lo : value > hi ? hi : value;
}

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** Top-level shape identifiers, matching the plan's twelve primitives. */
export const SPRITE_SHAPE_KINDS: readonly SpriteShapeKind[] = [
  "slab",
  "card",
  "triangleCard",
  "sphere",
  "ellipsoid",
  "icosphere",
  "capsule",
  "cylinder",
  "cone",
  "prism",
  "pyramid",
  "wedge",
];

export type SpriteShapeKind =
  | "slab"
  | "card"
  | "triangleCard"
  | "sphere"
  | "ellipsoid"
  | "icosphere"
  | "capsule"
  | "cylinder"
  | "cone"
  | "prism"
  | "pyramid"
  | "wedge";

export type SurfaceRegion = "front" | "back" | "side" | "cap" | "base";

export interface SpriteShapeOptions {
  kind: SpriteShapeKind;
  /** Sprite pixels; 0 = auto from the opaque bounds (resolved by normalize). */
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  segments: number;
  rings: number;
  subdiv: 0 | 1;
  apex: "up" | "down";
  slope: number;
  caps: boolean;
  facetShading: boolean;
  mapping: "wrap" | "decal";
  clipToAlpha: boolean;
}

export interface SpriteShapeFormat {
  width: number;
  height: number;
}

export interface SpriteOpaqueBox {
  minU: number;
  maxU: number;
  minV: number;
  maxV: number;
}

export interface SpriteShapeCatalogEntry {
  kind: SpriteShapeKind;
  label: string;
  group: "Flat" | "Round" | "Angular";
  defaults: Partial<SpriteShapeOptions>;
}

export interface SpriteShapePreset {
  id: string;
  label: string;
  kind: SpriteShapeKind;
  options: Partial<SpriteShapeOptions>;
}

export interface SpriteShapeParamFlags {
  /** Size X / Y / Z rows (hidden for the slab, which uses Thickness). */
  size: boolean;
  segments: boolean;
  rings: boolean;
  subdiv: boolean;
  apex: boolean;
  slope: boolean;
  caps: boolean;
  mapping: boolean;
  /** Slab depth profile + height-map layer rows. */
  profile: boolean;
  /** Side-face layer pickers (only meaningful for decal mapping). */
  sideSources: boolean;
}

export interface ShapeBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface ShapeHit {
  /** Parameter along the ray direction (which callers normalize). */
  t: number;
  /** Boundary face index, or -1 for a smooth (unfaceted) surface. */
  face: number;
}

export interface ShapeSurface {
  readonly kind: SpriteShapeKind;
  readonly bounds: ShapeBounds;
  /** Number of discrete boundary faces (0 for a smooth quadric). */
  readonly faceCount: number;
  /** Convex half-space / quadric interior test (local px, y down). */
  inside(x: number, y: number, z: number): boolean;
  /** Exact first-hit parameter along a local-space ray, or null. */
  intersect(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number
  ): ShapeHit | null;
  /** Index of the boundary face owning a (near-)surface point; -1 when smooth. */
  faceAt(x: number, y: number, z: number): number;
  faceNormal(face: number, out: [number, number, number]): void;
  /** Smooth normal when `facetShading === false`; facet normal otherwise. */
  normalAt(x: number, y: number, z: number, out: [number, number, number]): void;
  /** Interpolated normal, ignoring facet quantisation (used by normal passes). */
  smoothNormalAt(
    x: number,
    y: number,
    z: number,
    out: [number, number, number]
  ): void;
  /** Sprite texel coordinates for `mapping === "wrap"`; null for decal shapes. */
  surfaceUv(x: number, y: number, z: number): [number, number] | null;
  faceRegion(face: number): SurfaceRegion;
}

export const SPRITE_SHAPE_MIN_SIZE = 1;
export const SPRITE_SHAPE_MAX_SIZE = 96;
export const SPRITE_SHAPE_MIN_SEGMENTS = 3;
export const SPRITE_SHAPE_MAX_SEGMENTS = 24;
export const SPRITE_SHAPE_MIN_RINGS = 2;
export const SPRITE_SHAPE_MAX_RINGS = 16;

export const SPRITE_SHAPE_DEFAULTS: Readonly<SpriteShapeOptions> = {
  kind: "slab",
  sizeX: 0,
  sizeY: 0,
  sizeZ: 0,
  segments: 12,
  rings: 8,
  subdiv: 0,
  apex: "up",
  slope: 0.5,
  caps: true,
  facetShading: true,
  mapping: "decal",
  clipToAlpha: false,
};

/** The twelve primitives, grouped for the sidebar picker. */
export const SPRITE_SHAPE_CATALOG: ReadonlyArray<SpriteShapeCatalogEntry> = [
  {
    kind: "slab",
    label: "Slab (Extruded Sprite)",
    group: "Flat",
    defaults: { mapping: "decal", clipToAlpha: false },
  },
  {
    kind: "card",
    label: "Card / Plane",
    group: "Flat",
    defaults: { mapping: "decal", clipToAlpha: false },
  },
  {
    kind: "triangleCard",
    label: "Triangle Card",
    group: "Flat",
    defaults: { mapping: "decal", clipToAlpha: false, apex: "up" },
  },
  {
    kind: "sphere",
    label: "Sphere",
    group: "Round",
    defaults: { segments: 12, rings: 8, mapping: "wrap", facetShading: true },
  },
  {
    kind: "ellipsoid",
    label: "Ellipsoid",
    group: "Round",
    defaults: { segments: 12, rings: 8, mapping: "wrap", facetShading: true },
  },
  {
    kind: "icosphere",
    label: "Icosphere",
    group: "Round",
    defaults: { subdiv: 0, mapping: "wrap", facetShading: true },
  },
  {
    kind: "capsule",
    label: "Capsule",
    group: "Round",
    defaults: { segments: 10, rings: 4, mapping: "wrap", facetShading: true },
  },
  {
    kind: "cylinder",
    label: "Cylinder",
    group: "Angular",
    defaults: { segments: 12, caps: true, mapping: "wrap", facetShading: true },
  },
  {
    kind: "cone",
    label: "Cone",
    group: "Angular",
    defaults: {
      segments: 12,
      apex: "up",
      caps: true,
      mapping: "wrap",
      facetShading: true,
    },
  },
  {
    kind: "prism",
    label: "Prism (N-Gon)",
    group: "Angular",
    defaults: { segments: 6, caps: true, mapping: "wrap", facetShading: true },
  },
  {
    kind: "pyramid",
    label: "Pyramid",
    group: "Angular",
    defaults: {
      segments: 4,
      apex: "up",
      mapping: "wrap",
      facetShading: true,
    },
  },
  {
    kind: "wedge",
    label: "Wedge / Ramp",
    group: "Angular",
    defaults: { slope: 0.5, mapping: "wrap", facetShading: true },
  },
];

/** Quick-start presets; they are plain catalog defaults, no extra CSS/state. */
export const SPRITE_SHAPE_PRESETS: ReadonlyArray<SpriteShapePreset> = [
  {
    id: "pixelSphere12",
    label: "Pixel Sphere 12",
    kind: "sphere",
    options: { segments: 12, rings: 8, facetShading: true, mapping: "wrap" },
  },
  {
    id: "lowPolyCapsule8",
    label: "Low-Poly Capsule 8",
    kind: "capsule",
    options: { segments: 8, rings: 3, facetShading: true, mapping: "wrap" },
  },
  {
    id: "gemPrism6",
    label: "Gem (Prism 6)",
    kind: "prism",
    options: { segments: 6, caps: true, facetShading: true, mapping: "wrap" },
  },
  {
    id: "card",
    label: "Card",
    kind: "card",
    options: { mapping: "decal", clipToAlpha: false },
  },
];

/**
 * Flat `Studio3DState` field names for the shape library. The store keeps the
 * settings flat (like every other 3D field), the renderer receives them as a
 * `SpriteShapeOptions` through `spriteShapeOptionsFromStore()`.
 */
export interface SpriteShapeStoreFields {
  shape: SpriteShapeKind;
  shapeAutoSize: boolean;
  shapeSizeX: number;
  shapeSizeY: number;
  shapeSizeZ: number;
  shapeSegments: number;
  shapeRings: number;
  shapeSubdiv: 0 | 1;
  shapeApex: "up" | "down";
  shapeSlope: number;
  shapeCaps: boolean;
  shapeFacetShading: boolean;
  shapeMapping: "wrap" | "decal";
  shapeClipToAlpha: boolean;
}

export type SpriteShapeStorePatch = Partial<SpriteShapeStoreFields>;

/** Store defaults: slab keeps today's look until a shape is picked. */
export const SPRITE_SHAPE_STORE_DEFAULTS: Readonly<SpriteShapeStoreFields> = {
  shape: "slab",
  shapeAutoSize: true,
  shapeSizeX: 0,
  shapeSizeY: 0,
  shapeSizeZ: 0,
  shapeSegments: 12,
  shapeRings: 8,
  shapeSubdiv: 0,
  shapeApex: "up",
  shapeSlope: 0.5,
  shapeCaps: true,
  shapeFacetShading: true,
  shapeMapping: "wrap",
  shapeClipToAlpha: false,
};

function clampSizeField(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0; // 0 = auto from the opaque sprite bounds
  }
  return clampNum(
    Math.round(value),
    SPRITE_SHAPE_MIN_SIZE,
    SPRITE_SHAPE_MAX_SIZE
  );
}

/**
 * Clamps the shape store fields (sidebar edits, presets, restored snapshots).
 * Only the keys present in the patch are returned, so a patch never resets
 * unrelated fields. Sizes keep `0` as "auto".
 */
export function clampSpriteShapeFields(
  patch: SpriteShapeStorePatch
): SpriteShapeStorePatch {
  const out: SpriteShapeStorePatch = {};
  if (patch.shape !== undefined) {
    out.shape = isSpriteShapeKind(patch.shape) ? patch.shape : "slab";
  }
  if (patch.shapeAutoSize !== undefined) {
    out.shapeAutoSize = patch.shapeAutoSize === true;
  }
  if (patch.shapeSizeX !== undefined) out.shapeSizeX = clampSizeField(patch.shapeSizeX);
  if (patch.shapeSizeY !== undefined) out.shapeSizeY = clampSizeField(patch.shapeSizeY);
  if (patch.shapeSizeZ !== undefined) out.shapeSizeZ = clampSizeField(patch.shapeSizeZ);
  if (patch.shapeSegments !== undefined) {
    out.shapeSegments = clampNum(
      Math.round(finiteOr(patch.shapeSegments, 12)),
      SPRITE_SHAPE_MIN_SEGMENTS,
      SPRITE_SHAPE_MAX_SEGMENTS
    );
  }
  if (patch.shapeRings !== undefined) {
    out.shapeRings = clampNum(
      Math.round(finiteOr(patch.shapeRings, 8)),
      SPRITE_SHAPE_MIN_RINGS,
      SPRITE_SHAPE_MAX_RINGS
    );
  }
  if (patch.shapeSubdiv !== undefined) {
    out.shapeSubdiv = patch.shapeSubdiv === 1 ? 1 : 0;
  }
  if (patch.shapeApex !== undefined) {
    out.shapeApex = patch.shapeApex === "down" ? "down" : "up";
  }
  if (patch.shapeSlope !== undefined) {
    out.shapeSlope = clampNum(finiteOr(patch.shapeSlope, 0.5), 0, 1);
  }
  if (patch.shapeCaps !== undefined) out.shapeCaps = patch.shapeCaps === true;
  if (patch.shapeFacetShading !== undefined) {
    out.shapeFacetShading = patch.shapeFacetShading === true;
  }
  if (patch.shapeMapping !== undefined) {
    out.shapeMapping = patch.shapeMapping === "decal" ? "decal" : "wrap";
  }
  if (patch.shapeClipToAlpha !== undefined) {
    out.shapeClipToAlpha = patch.shapeClipToAlpha === true;
  }
  return out;
}

/**
 * Maps the flat store fields onto renderer options. Sizes left at `0` stay
 * auto; the slab keeps `extrudeDepth` as its Size Z alias, exactly as today.
 */
export function spriteShapeOptionsFromStore(
  fields: SpriteShapeStoreFields,
  extrudeDepth: number
): Partial<SpriteShapeOptions> {
  const auto = fields.shapeAutoSize === true;
  return {
    kind: fields.shape,
    sizeX: auto ? 0 : fields.shapeSizeX,
    sizeY: auto ? 0 : fields.shapeSizeY,
    sizeZ:
      fields.shape === "slab"
        ? extrudeDepth
        : auto
          ? 0
          : fields.shapeSizeZ,
    segments: fields.shapeSegments,
    rings: fields.shapeRings,
    subdiv: fields.shapeSubdiv,
    apex: fields.shapeApex,
    slope: fields.shapeSlope,
    caps: fields.shapeCaps,
    facetShading: fields.shapeFacetShading,
    mapping: fields.shapeMapping,
    clipToAlpha: fields.shapeClipToAlpha,
  };
}

/** Inverse of the mapping above, used by presets and restored snapshots. */
export function spriteShapeStorePatchFromOptions(
  options: Partial<SpriteShapeOptions>
): SpriteShapeStorePatch {
  const patch: SpriteShapeStorePatch = {};
  if (options.kind !== undefined) patch.shape = options.kind;
  if (options.sizeX !== undefined) patch.shapeSizeX = options.sizeX;
  if (options.sizeY !== undefined) patch.shapeSizeY = options.sizeY;
  if (options.sizeZ !== undefined) patch.shapeSizeZ = options.sizeZ;
  if (options.segments !== undefined) patch.shapeSegments = options.segments;
  if (options.rings !== undefined) patch.shapeRings = options.rings;
  if (options.subdiv !== undefined) patch.shapeSubdiv = options.subdiv;
  if (options.apex !== undefined) patch.shapeApex = options.apex;
  if (options.slope !== undefined) patch.shapeSlope = options.slope;
  if (options.caps !== undefined) patch.shapeCaps = options.caps;
  if (options.facetShading !== undefined) {
    patch.shapeFacetShading = options.facetShading;
  }
  if (options.mapping !== undefined) patch.shapeMapping = options.mapping;
  if (options.clipToAlpha !== undefined) {
    patch.shapeClipToAlpha = options.clipToAlpha;
  }
  return clampSpriteShapeFields(patch);
}

/**
 * Undo/redo payload for the shape settings: a clamped, self-contained copy of
 * the fourteen flat fields (restore with `spriteShapeStorePatchFromSnapshot`).
 */
export function serializeSpriteShapeStoreState(
  fields: SpriteShapeStoreFields
): SpriteShapeStoreFields {
  return {
    ...SPRITE_SHAPE_STORE_DEFAULTS,
    ...clampSpriteShapeFields(fields),
  };
}

/** Payload of an undo snapshot as a store patch (clamped again on restore). */
export function spriteShapeStorePatchFromSnapshot(
  snapshot: SpriteShapeStoreFields
): SpriteShapeStorePatch {
  return clampSpriteShapeFields(serializeSpriteShapeStoreState(snapshot));
}

/** Catalog entries grouped for the sidebar picker, in catalog order. */
export interface SpriteShapeGroup {
  group: "Flat" | "Round" | "Angular";
  entries: ReadonlyArray<SpriteShapeCatalogEntry>;
}

export function spriteShapeGroups(): SpriteShapeGroup[] {
  const groups: Array<"Flat" | "Round" | "Angular"> = [
    "Flat",
    "Round",
    "Angular",
  ];
  return groups.map((group) => ({
    group,
    entries: SPRITE_SHAPE_CATALOG.filter((entry) => entry.group === group),
  }));
}

export function isSpriteShapeKind(value: unknown): value is SpriteShapeKind {
  return (
    typeof value === "string" &&
    (SPRITE_SHAPE_KINDS as readonly string[]).includes(value)
  );
}

export function spriteShapeLabel(kind: SpriteShapeKind): string {
  const entry = SPRITE_SHAPE_CATALOG.find((item) => item.kind === kind);
  return entry ? entry.label : kind;
}

export function spriteShapeCatalogDefaults(
  kind: SpriteShapeKind
): Partial<SpriteShapeOptions> {
  const entry = SPRITE_SHAPE_CATALOG.find((item) => item.kind === kind);
  return entry ? entry.defaults : {};
}

/** True for the shapes that are a flat, two-sided plane (decal only). */
export function isFlatShapeKind(kind: SpriteShapeKind): boolean {
  return kind === "slab" || kind === "card" || kind === "triangleCard";
}

/** Which sidebar rows a kind owns (pure, drives UI gating). */
export function shapeParamFlags(kind: SpriteShapeKind): SpriteShapeParamFlags {
  const flat = isFlatShapeKind(kind);
  return {
    size: kind !== "slab",
    segments:
      kind === "sphere" ||
      kind === "ellipsoid" ||
      kind === "capsule" ||
      kind === "cylinder" ||
      kind === "cone" ||
      kind === "prism" ||
      kind === "pyramid",
    rings: kind === "sphere" || kind === "ellipsoid" || kind === "capsule",
    subdiv: kind === "icosphere",
    apex: kind === "triangleCard" || kind === "cone" || kind === "pyramid",
    slope: kind === "wedge",
    caps: kind === "cylinder" || kind === "cone" || kind === "prism",
    mapping: kind !== "slab",
    profile: kind === "slab",
    sideSources:
      flat ||
      kind === "prism" ||
      kind === "wedge" ||
      kind === "pyramid" ||
      kind === "cylinder",
  };
}

/**
 * Clamp + fill defaults. Zero-size inputs resolve against the opaque sprite
 * box (1 px when the sprite has no opaque pixels, so the renderer keeps its
 * early-out). This is the single clamp point: the render loop never clamps.
 */
export function normalizeSpriteShape(
  raw: Partial<SpriteShapeOptions> | undefined,
  opaque: SpriteOpaqueBox,
  format: SpriteShapeFormat
): SpriteShapeOptions {
  const kind = isSpriteShapeKind(raw?.kind) ? raw.kind : "slab";
  const flat = isFlatShapeKind(kind);
  const catalogDefaults = spriteShapeCatalogDefaults(kind);

  if (format.width <= 0 || format.height <= 0) {
    return {
      ...SPRITE_SHAPE_DEFAULTS,
      ...catalogDefaults,
      kind,
      sizeX: 1,
      sizeY: 1,
      sizeZ: 1,
      mapping: "decal",
      clipToAlpha: false,
    };
  }

  const autoW = opaque.maxU >= opaque.minU ? opaque.maxU - opaque.minU + 1 : 0;
  const autoH = opaque.maxV >= opaque.minV ? opaque.maxV - opaque.minV + 1 : 0;
  const clampSize = (value: number | undefined, auto: number): number => {
    const base =
      typeof value === "number" && Number.isFinite(value) && value > 0
        ? value
        : auto > 0
          ? auto
          : 1;
    return clampNum(
      Math.round(base),
      SPRITE_SHAPE_MIN_SIZE,
      SPRITE_SHAPE_MAX_SIZE
    );
  };

  const sizeX = clampSize(raw?.sizeX, autoW);
  const sizeY = clampSize(raw?.sizeY, autoH);
  const sizeZ = clampSize(raw?.sizeZ, Math.min(sizeX, sizeY));

  const segments = clampNum(
    Math.round(finiteOr(raw?.segments, catalogDefaults.segments ?? 12)),
    SPRITE_SHAPE_MIN_SEGMENTS,
    SPRITE_SHAPE_MAX_SEGMENTS
  );
  const rings = clampNum(
    Math.round(finiteOr(raw?.rings, catalogDefaults.rings ?? 8)),
    SPRITE_SHAPE_MIN_RINGS,
    SPRITE_SHAPE_MAX_RINGS
  );

  const mapping: "wrap" | "decal" = flat
    ? "decal"
    : raw?.mapping === "decal"
      ? "decal"
      : "wrap";

  return {
    kind,
    sizeX,
    sizeY,
    sizeZ,
    segments,
    rings,
    subdiv: raw?.subdiv === 1 ? 1 : 0,
    apex: raw?.apex === "down" ? "down" : "up",
    slope: clampNum(finiteOr(raw?.slope, catalogDefaults.slope ?? 0.5), 0, 1),
    caps:
      typeof raw?.caps === "boolean"
        ? raw.caps
        : catalogDefaults.caps !== false,
    facetShading:
      typeof raw?.facetShading === "boolean"
        ? raw.facetShading
        : catalogDefaults.facetShading !== false,
    mapping,
    clipToAlpha: flat ? false : raw?.clipToAlpha === true,
  };
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

const INSIDE_EPS = 1e-4;
const PARALLEL_EPS = 1e-9;

interface PlaneFace {
  nx: number;
  ny: number;
  nz: number;
  /** Inside when n·p <= d. */
  d: number;
  region: SurfaceRegion;
  uAxis: 0 | 1 | 2;
  vAxis: 0 | 1 | 2;
  /** Barycentric UV triangle for icosphere cells (shape-space, 0..1 UVs). */
  tri?: Readonly<
    [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ]
  >;
}

interface SurfaceContext {
  width: number;
  height: number;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  snap: number;
}

function axisSize(ctx: SurfaceContext, axis: 0 | 1 | 2): number {
  const size = axis === 0 ? ctx.sizeX : axis === 1 ? ctx.sizeY : ctx.sizeZ;
  return size > 0 ? size : 1;
}

function axisCoord(axis: 0 | 1 | 2, x: number, y: number, z: number): number {
  return axis === 0 ? x : axis === 1 ? y : z;
}

function snapValue(value: number, step: number): number {
  return Math.round(value / step) * step;
}

/** Picks the two body axes that best describe a planar face with normal n. */
function pickFaceAxes(nx: number, ny: number, nz: number): {
  uAxis: 0 | 1 | 2;
  vAxis: 0 | 1 | 2;
} {
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const az = Math.abs(nz);
  if (ax >= ay && ax >= az) return { uAxis: 2, vAxis: 1 };
  if (ay >= ax && ay >= az) return { uAxis: 0, vAxis: 2 };
  return { uAxis: 0, vAxis: 1 };
}

/** Builds a normalized outward plane face from three of its vertices. */
function planeFromPoints(
  p0: readonly [number, number, number],
  p1: readonly [number, number, number],
  p2: readonly [number, number, number],
  region: SurfaceRegion,
  interior: readonly [number, number, number]
): PlaneFace | null {
  const abx = p1[0] - p0[0];
  const aby = p1[1] - p0[1];
  const abz = p1[2] - p0[2];
  const acx = p2[0] - p0[0];
  const acy = p2[1] - p0[1];
  const acz = p2[2] - p0[2];
  let nx = aby * acz - abz * acy;
  let ny = abz * acx - abx * acz;
  let nz = abx * acy - aby * acx;
  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-12) return null;
  nx /= len;
  ny /= len;
  nz /= len;
  const outward =
    nx * (p0[0] - interior[0]) +
      ny * (p0[1] - interior[1]) +
      nz * (p0[2] - interior[2]) >=
    0;
  if (!outward) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  const axes = pickFaceAxes(nx, ny, nz);
  return {
    nx,
    ny,
    nz,
    d: nx * p0[0] + ny * p0[1] + nz * p0[2],
    region,
    uAxis: axes.uAxis,
    vAxis: axes.vAxis,
  };
}

function barycentricUv(
  face: PlaneFace,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number
): [number, number] | null {
  const tri = face.tri;
  if (!tri) return null;
  const ax = tri[0];
  const ay = tri[1];
  const az = tri[2];
  const bx = tri[3];
  const by = tri[4];
  const bz = tri[5];
  const cx = tri[6];
  const cy = tri[7];
  const cz = tri[8];
  const v0x = bx - ax;
  const v0y = by - ay;
  const v0z = bz - az;
  const v1x = cx - ax;
  const v1y = cy - ay;
  const v1z = cz - az;
  const v2x = x - ax;
  const v2y = y - ay;
  const v2z = z - az;
  const d00 = v0x * v0x + v0y * v0y + v0z * v0z;
  const d01 = v0x * v1x + v0y * v1y + v0z * v1z;
  const d11 = v1x * v1x + v1y * v1y + v1z * v1z;
  const d20 = v2x * v0x + v2y * v0y + v2z * v0z;
  const d21 = v2x * v1x + v2y * v1y + v2z * v1z;
  const denom = d00 * d11 - d01 * d01;
  if (Math.abs(denom) < 1e-12) return null;
  const wb = (d11 * d20 - d01 * d21) / denom;
  const wc = (d00 * d21 - d01 * d20) / denom;
  const wa = 1 - wb - wc;
  const u = wa * tri[9] + wb * tri[10] + wc * tri[11];
  const v = wa * tri[12] + wb * tri[13] + wc * tri[14];
  return [clampNum(u, 0, 1) * width, clampNum(v, 0, 1) * height];
}

/** Convex polyhedron as an intersection of normalized half-spaces. */
function convexFromPlanes(
  kind: SpriteShapeKind,
  faces: PlaneFace[],
  bounds: ShapeBounds,
  ctx: SurfaceContext
): ShapeSurface {
  const count = faces.length;

  const inside = (x: number, y: number, z: number): boolean => {
    for (let i = 0; i < count; i++) {
      const f = faces[i];
      if (f.nx * x + f.ny * y + f.nz * z > f.d + INSIDE_EPS) return false;
    }
    return true;
  };

  const faceAt = (x: number, y: number, z: number): number => {
    let best = -1;
    let bestValue = -Infinity;
    for (let i = 0; i < count; i++) {
      const f = faces[i];
      const value = f.nx * x + f.ny * y + f.nz * z - f.d;
      if (value > bestValue) {
        bestValue = value;
        best = i;
      }
    }
    return best;
  };

  const intersect = (
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number
  ): ShapeHit | null => {
    let tEnter = -Infinity;
    let tExit = Infinity;
    let enterFace = -1;
    for (let i = 0; i < count; i++) {
      const f = faces[i];
      const denom = f.nx * dx + f.ny * dy + f.nz * dz;
      const num = f.d - (f.nx * ox + f.ny * oy + f.nz * oz);
      if (denom > -PARALLEL_EPS && denom < PARALLEL_EPS) {
        if (num < -INSIDE_EPS) return null;
        continue;
      }
      const t = num / denom;
      if (denom < 0) {
        if (t > tEnter) {
          tEnter = t;
          enterFace = i;
        }
      } else if (t < tExit) {
        tExit = t;
      }
      if (tEnter > tExit) return null;
    }
    if (tExit < 0) return null;
    const t = tEnter > 0 ? tEnter : 0;
    return { t, face: t > 0 ? enterFace : -1 };
  };

  const faceNormal = (
    face: number,
    out: [number, number, number]
  ): void => {
    if (face < 0 || face >= count) {
      out[0] = 0;
      out[1] = 0;
      out[2] = 1;
      return;
    }
    const f = faces[face];
    out[0] = f.nx;
    out[1] = f.ny;
    out[2] = f.nz;
  };

  const normalAt = (
    x: number,
    y: number,
    z: number,
    out: [number, number, number]
  ): void => {
    faceNormal(faceAt(x, y, z), out);
  };

  const faceRegion = (face: number): SurfaceRegion =>
    face >= 0 && face < count ? faces[face].region : "side";

  const surfaceUv = (
    x: number,
    y: number,
    z: number
  ): [number, number] | null => {
    const face = faceAt(x, y, z);
    if (face < 0) return null;
    const f = faces[face];
    const triUv = barycentricUv(f, x, y, z, ctx.width, ctx.height);
    if (triUv) return triUv;
    const su = axisSize(ctx, f.uAxis);
    const sv = axisSize(ctx, f.vAxis);
    const u = (axisCoord(f.uAxis, x, y, z) / su + 0.5) * ctx.width;
    const v = (axisCoord(f.vAxis, x, y, z) / sv + 0.5) * ctx.height;
    return [clampNum(u, 0, ctx.width), clampNum(v, 0, ctx.height)];
  };

  return {
    kind,
    bounds,
    faceCount: count,
    inside,
    intersect,
    faceAt,
    faceNormal,
    normalAt,
    smoothNormalAt: normalAt,
    surfaceUv,
    faceRegion,
  };
}

function makeBounds(
  hx: number,
  hy: number,
  hz: number
): ShapeBounds {
  return {
    minX: -hx,
    maxX: hx,
    minY: -hy,
    maxY: hy,
    minZ: -hz,
    maxZ: hz,
  };
}

/** Sphere / ellipsoid: analytic ray-quadric plus optional facet normals. */
function ellipsoidSurface(
  kind: SpriteShapeKind,
  rx: number,
  ry: number,
  rz: number,
  segments: number,
  rings: number,
  facetShading: boolean,
  ctx: SurfaceContext
): ShapeSurface {
  const invRx = rx > 0 ? 1 / rx : 0;
  const invRy = ry > 0 ? 1 / ry : 0;
  const invRz = rz > 0 ? 1 / rz : 0;
  const facetCount = facetShading ? segments * rings : 0;
  const facetNormals = new Float64Array(facetCount * 3);

  const facetIndexAt = (x: number, y: number, z: number): number => {
    const sx = snapValue(x, ctx.snap);
    const sy = snapValue(y, ctx.snap);
    const sz = snapValue(z, ctx.snap);
    const ex = sx * invRx;
    const ey = sy * invRy;
    const ez = sz * invRz;
    const len = Math.hypot(ex, ey, ez);
    if (len < 1e-9) return -1;
    const nx = ex / len;
    const ny = ey / len;
    const nz = ez / len;
    const theta = Math.atan2(nx, nz);
    const az = theta < 0 ? theta + Math.PI * 2 : theta;
    const i = clampNum(
      Math.floor((az / (Math.PI * 2)) * segments),
      0,
      segments - 1
    );
    const j = clampNum(
      Math.floor(((Math.asin(clampNum(ny, -1, 1)) + Math.PI / 2) / Math.PI) * rings),
      0,
      rings - 1
    );
    return j * segments + i;
  };

  if (facetShading) {
    for (let j = 0; j < rings; j++) {
      const lat = -Math.PI / 2 + ((j + 0.5) / rings) * Math.PI;
      const cosLat = Math.cos(lat);
      const sinLat = Math.sin(lat);
      for (let i = 0; i < segments; i++) {
        const az = ((i + 0.5) / segments) * Math.PI * 2;
        const px = cosLat * Math.sin(az) * rx;
        const py = sinLat * ry;
        const pz = cosLat * Math.cos(az) * rz;
        let nx = px * invRx * invRx;
        let ny = py * invRy * invRy;
        let nz = pz * invRz * invRz;
        if (rx === ry && ry === rz) {
          nx = cosLat * Math.sin(az);
          ny = sinLat;
          nz = cosLat * Math.cos(az);
        }
        const len = Math.hypot(nx, ny, nz);
        const idx = (j * segments + i) * 3;
        if (len < 1e-9) {
          facetNormals[idx] = 0;
          facetNormals[idx + 1] = 0;
          facetNormals[idx + 2] = 1;
        } else {
          facetNormals[idx] = nx / len;
          facetNormals[idx + 1] = ny / len;
          facetNormals[idx + 2] = nz / len;
        }
      }
    }
  }

  const inside = (x: number, y: number, z: number): boolean => {
    const ex = x * invRx;
    const ey = y * invRy;
    const ez = z * invRz;
    return ex * ex + ey * ey + ez * ez <= 1 + INSIDE_EPS;
  };

  const intersect = (
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number
  ): ShapeHit | null => {
    const ex = ox * invRx;
    const ey = oy * invRy;
    const ez = oz * invRz;
    const fx = dx * invRx;
    const fy = dy * invRy;
    const fz = dz * invRz;
    const a = fx * fx + fy * fy + fz * fz;
    if (a < PARALLEL_EPS) return null;
    const b = 2 * (ex * fx + ey * fy + ez * fz);
    const c = ex * ex + ey * ey + ez * ez - 1;
    const disc = b * b - 4 * a * c;
    if (disc < 0) return null;
    const sq = Math.sqrt(disc);
    const t0 = (-b - sq) / (2 * a);
    const t1 = (-b + sq) / (2 * a);
    if (t1 < 0) return null;
    const t = t0 > 0 ? t0 : 0;
    const hx = ox + t * dx;
    const hy = oy + t * dy;
    const hz = oz + t * dz;
    return { t, face: facetShading ? facetIndexAt(hx, hy, hz) : -1 };
  };

  const smoothNormal = (
    x: number,
    y: number,
    z: number,
    out: [number, number, number]
  ): void => {
    const nx = x * invRx * invRx;
    const ny = y * invRy * invRy;
    const nz = z * invRz * invRz;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) {
      out[0] = 0;
      out[1] = 0;
      out[2] = 1;
      return;
    }
    out[0] = nx / len;
    out[1] = ny / len;
    out[2] = nz / len;
  };

  const faceNormal = (face: number, out: [number, number, number]): void => {
    if (face < 0 || face >= facetCount) {
      out[0] = 0;
      out[1] = 0;
      out[2] = 1;
      return;
    }
    const idx = face * 3;
    out[0] = facetNormals[idx];
    out[1] = facetNormals[idx + 1];
    out[2] = facetNormals[idx + 2];
  };

  const surfaceUv = (
    x: number,
    y: number,
    z: number
  ): [number, number] => {
    const u = (Math.atan2(x, z) / (Math.PI * 2) + 0.5) * ctx.width;
    const v = (y / (2 * ry) + 0.5) * ctx.height;
    return [
      clampNum(u, 0, Math.max(0, ctx.width - 1e-4)),
      clampNum(v, 0.5, Math.max(0.5, ctx.height - 0.5)),
    ];
  };

  return {
    kind,
    bounds: makeBounds(rx, ry, rz),
    faceCount: facetCount,
    inside,
    intersect,
    faceAt: (x, y, z) => (facetShading ? facetIndexAt(x, y, z) : -1),
    faceNormal,
    normalAt: (x, y, z, out) => {
      if (!facetShading) {
        smoothNormal(x, y, z, out);
        return;
      }
      faceNormal(facetIndexAt(x, y, z), out);
    },
    smoothNormalAt: smoothNormal,
    surfaceUv,
    faceRegion: () => "side",
  };
}

/** Capsule: cylinder of length 2L plus two hemispheres, all of radius r. */
function capsuleSurface(
  r: number,
  halfLength: number,
  segments: number,
  rings: number,
  facetShading: boolean,
  ctx: SurfaceContext
): ShapeSurface {
  const L = Math.max(0, halfLength);
  const bands = Math.max(2, rings * 2);
  const facetCount = facetShading ? segments * bands : 0;
  const facetNormals = new Float64Array(facetCount * 3);
  const scratch = new Float64Array(8);

  const facetIndexAt = (x: number, y: number, z: number): number => {
    const sx = snapValue(x, ctx.snap);
    const sy = snapValue(y, ctx.snap);
    const sz = snapValue(z, ctx.snap);
    const az = Math.atan2(sx, sz);
    const theta = az < 0 ? az + Math.PI * 2 : az;
    const i = clampNum(
      Math.floor((theta / (Math.PI * 2)) * segments),
      0,
      segments - 1
    );
    const span = 2 * (L + r);
    const t = span > 0 ? (sy + L + r) / span : 0.5;
    const j = clampNum(Math.floor(t * bands), 0, bands - 1);
    return j * segments + i;
  };

  const capsuleNormal = (
    x: number,
    y: number,
    z: number,
    out: [number, number, number]
  ): void => {
    const cy = clampNum(y, -L, L);
    let nx = x;
    let ny = y - cy;
    let nz = z;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) {
      nx = 0;
      ny = y < 0 ? -1 : 1;
      nz = 0;
    } else {
      nx /= len;
      ny /= len;
      nz /= len;
    }
    out[0] = nx;
    out[1] = ny;
    out[2] = nz;
  };

  if (facetShading) {
    const span = 2 * (L + r);
    const tmp: [number, number, number] = [0, 0, 0];
    for (let j = 0; j < bands; j++) {
      const yc = -L - r + ((j + 0.5) / bands) * span;
      let radial: number;
      if (yc < -L) {
        radial = Math.sqrt(Math.max(0, r * r - (yc + L) * (yc + L)));
      } else if (yc > L) {
        radial = Math.sqrt(Math.max(0, r * r - (yc - L) * (yc - L)));
      } else {
        radial = r;
      }
      for (let i = 0; i < segments; i++) {
        const az = ((i + 0.5) / segments) * Math.PI * 2;
        const px = Math.sin(az) * radial;
        const pz = Math.cos(az) * radial;
        capsuleNormal(px, yc, pz, tmp);
        const idx = (j * segments + i) * 3;
        facetNormals[idx] = tmp[0];
        facetNormals[idx + 1] = tmp[1];
        facetNormals[idx + 2] = tmp[2];
      }
    }
  }

  const inside = (x: number, y: number, z: number): boolean => {
    const cy = clampNum(y, -L, L);
    const dy = y - cy;
    return x * x + dy * dy + z * z <= r * r + INSIDE_EPS;
  };

  const pushRoots = (
    a: number,
    b: number,
    c: number,
    offset: number
  ): number => {
    if (Math.abs(a) < PARALLEL_EPS) return 0;
    const disc = b * b - 4 * a * c;
    if (disc < 0) return 0;
    const sq = Math.sqrt(disc);
    let n = 0;
    scratch[offset + n++] = (-b - sq) / (2 * a);
    if (sq > 1e-12) scratch[offset + n++] = (-b + sq) / (2 * a);
    return n;
  };

  const intersect = (
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number
  ): ShapeHit | null => {
    // Side cylinder x^2 + z^2 = r^2
    let candidates = 0;
    const aCyl = dx * dx + dz * dz;
    const bCyl = 2 * (ox * dx + oz * dz);
    const cCyl = ox * ox + oz * oz - r * r;
    candidates += pushRoots(aCyl, bCyl, cCyl, candidates);
    // Two cap spheres
    let offset = candidates;
    for (let c = 0; c < 2; c++) {
      const capY = c === 0 ? -L : L;
      const sy = oy - capY;
      offset += pushRoots(
        dx * dx + dy * dy + dz * dz,
        2 * (ox * dx + sy * dy + oz * dz),
        ox * ox + sy * sy + oz * oz - r * r,
        offset
      );
    }
    candidates = offset;

    let bestT = Infinity;
    for (let i = 0; i < candidates; i++) {
      const t = scratch[i];
      if (!(t >= 0) || t >= bestT) continue;
      if (inside(ox + t * dx, oy + t * dy, oz + t * dz)) {
        bestT = t;
      }
    }
    if (bestT === Infinity) {
      if (inside(ox, oy, oz)) return { t: 0, face: -1 };
      return null;
    }
    const hx = ox + bestT * dx;
    const hy = oy + bestT * dy;
    const hz = oz + bestT * dz;
    return { t: bestT, face: facetShading ? facetIndexAt(hx, hy, hz) : -1 };
  };

  const faceNormal = (face: number, out: [number, number, number]): void => {
    if (face < 0 || face >= facetCount) {
      out[0] = 0;
      out[1] = 0;
      out[2] = 1;
      return;
    }
    const idx = face * 3;
    out[0] = facetNormals[idx];
    out[1] = facetNormals[idx + 1];
    out[2] = facetNormals[idx + 2];
  };

  const surfaceUv = (x: number, y: number, z: number): [number, number] => {
    const u = (Math.atan2(x, z) / (Math.PI * 2) + 0.5) * ctx.width;
    const span = 2 * (L + r);
    const v = (span > 0 ? (y + L + r) / span : 0.5) * ctx.height;
    return [
      clampNum(u, 0, Math.max(0, ctx.width - 1e-4)),
      clampNum(v, 0.5, Math.max(0.5, ctx.height - 0.5)),
    ];
  };

  return {
    kind: "capsule",
    bounds: makeBounds(r, L + r, r),
    faceCount: facetCount,
    inside,
    intersect,
    faceAt: (x, y, z) => (facetShading ? facetIndexAt(x, y, z) : -1),
    faceNormal,
    normalAt: (x, y, z, out) => {
      if (!facetShading) {
        capsuleNormal(x, y, z, out);
        return;
      }
      faceNormal(facetIndexAt(x, y, z), out);
    },
    smoothNormalAt: capsuleNormal,
    surfaceUv,
    faceRegion: () => "side",
  };
}

interface PolyPoint {
  x: number;
  z: number;
}

function polygonCrossSection(
  segments: number,
  rx: number,
  rz: number
): PolyPoint[] {
  const points: PolyPoint[] = [];
  for (let i = 0; i < segments; i++) {
    const angle = (i / segments) * Math.PI * 2;
    points.push({ x: Math.cos(angle) * rx, z: Math.sin(angle) * rz });
  }
  return points;
}

function addCapFaces(
  faces: PlaneFace[],
  halfY: number,
  region: SurfaceRegion,
  includeCaps: boolean
): void {
  if (!includeCaps) return;
  faces.push({
    nx: 0,
    ny: 1,
    nz: 0,
    d: halfY,
    region,
    uAxis: 0,
    vAxis: 2,
  });
  faces.push({
    nx: 0,
    ny: -1,
    nz: 0,
    d: halfY,
    region,
    uAxis: 0,
    vAxis: 2,
  });
}

/** N-gon prism / cylinder: side planes from the cross-section plus ±Y caps. */
function extrudedPolygonSurface(
  kind: SpriteShapeKind,
  segments: number,
  rx: number,
  rz: number,
  halfY: number,
  caps: boolean,
  regionCap: SurfaceRegion,
  ctx: SurfaceContext
): ShapeSurface {
  const points = polygonCrossSection(segments, rx, rz);
  const faces: PlaneFace[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const len = Math.hypot(ex, ez);
    if (len < 1e-9) continue;
    let nx = ez / len;
    let nz = -ex / len;
    const mx = (a.x + b.x) / 2;
    const mz = (a.z + b.z) / 2;
    if (nx * mx + nz * mz < 0) {
      nx = -nx;
      nz = -nz;
    }
    const axes = pickFaceAxes(nx, 0, nz);
    faces.push({
      nx,
      ny: 0,
      nz,
      d: nx * a.x + nz * a.z,
      region: "side",
      uAxis: axes.uAxis,
      vAxis: 1,
    });
  }
  addCapFaces(faces, halfY, regionCap, caps);
  return convexFromPlanes(
    kind,
    faces,
    makeBounds(rx, halfY, rz),
    ctx
  );
}

/** Cone / pyramid: N-gon base plus an apex on the ±Y axis. */
function apexSolidSurface(
  kind: SpriteShapeKind,
  segments: number,
  rx: number,
  rz: number,
  halfY: number,
  apex: "up" | "down",
  caps: boolean,
  baseRegion: SurfaceRegion,
  ctx: SurfaceContext
): ShapeSurface {
  // "up" means the apex points to -Y (sprite space has y down).
  const apexY = apex === "up" ? -halfY : halfY;
  const baseY = -apexY;
  const points = polygonCrossSection(segments, rx, rz);
  const faces: PlaneFace[] = [];
  const interior: [number, number, number] = [0, 0, 0];

  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const face = planeFromPoints(
      [a.x, baseY, a.z],
      [b.x, baseY, b.z],
      [0, apexY, 0],
      "side",
      interior
    );
    if (face) faces.push(face);
  }

  if (caps) {
    faces.push({
      nx: 0,
      ny: baseY > 0 ? 1 : -1,
      nz: 0,
      d: halfY,
      region: baseRegion,
      uAxis: 0,
      vAxis: 2,
    });
  }

  return convexFromPlanes(kind, faces, makeBounds(rx, halfY, rz), ctx);
}

/** Right triangular prism / ramp, matching `primitives.ts` wedge. */
function wedgeSurface(
  slope: number,
  halfX: number,
  halfY: number,
  halfZ: number,
  ctx: SurfaceContext
): ShapeSurface {
  const bottom = halfY;
  const top = halfY - 2 * halfY * clampNum(slope, 0, 1);

  // Right triangular prism with the ramp rising from the front-bottom edge
  // (+Z, y = bottom) to the back-top edge (-Z, y = top); sprite y points down.
  const A: [number, number, number] = [-halfX, bottom, halfZ];
  const B: [number, number, number] = [halfX, bottom, halfZ];
  const C: [number, number, number] = [halfX, bottom, -halfZ];
  const D: [number, number, number] = [-halfX, bottom, -halfZ];
  const E: [number, number, number] = [halfX, top, -halfZ];
  const F: [number, number, number] = [-halfX, top, -halfZ];
  const interior: [number, number, number] = [
    0,
    (2 * bottom + top) / 3,
    -halfZ / 3,
  ];

  const faces: PlaneFace[] = [];
  const add = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    region: SurfaceRegion
  ): void => {
    const face = planeFromPoints(p0, p1, p2, region, interior);
    if (face) faces.push(face);
  };
  add(A, B, C, "base"); // bottom (+Y)
  add(C, D, F, "back"); // back (-Z)
  add(A, B, F, "side"); // slope
  add(A, D, F, "side"); // left (-X)
  add(B, C, E, "side"); // right (+X)

  const minY = Math.min(top, bottom);
  const maxY = Math.max(top, bottom);
  return convexFromPlanes(
    "wedge",
    faces,
    {
      minX: -halfX,
      maxX: halfX,
      minY,
      maxY,
      minZ: -halfZ,
      maxZ: halfZ,
    },
    ctx
  );
}

/** Golden-ratio icosahedron, optionally subdivided once into 80 faces. */
function icosahedronSurface(
  rx: number,
  ry: number,
  rz: number,
  subdiv: 0 | 1,
  facetShading: boolean,
  ctx: SurfaceContext
): ShapeSurface {
  const t = (1 + Math.sqrt(5)) / 2;
  const invLen = 1 / Math.hypot(1, t);
  const baseDirs: ReadonlyArray<readonly [number, number, number]> = [
    [-1, t, 0],
    [1, t, 0],
    [-1, -t, 0],
    [1, -t, 0],
    [0, -1, t],
    [0, 1, t],
    [0, -1, -t],
    [0, 1, -t],
    [t, 0, -1],
    [t, 0, 1],
    [-t, 0, -1],
    [-t, 0, 1],
  ];
  const dirs: Array<[number, number, number]> = baseDirs.map(
    ([x, y, z]): [number, number, number] => [
      x * invLen,
      y * invLen,
      z * invLen,
    ]
  );
  const baseTris: ReadonlyArray<readonly [number, number, number]> = [
    [0, 11, 5],
    [0, 5, 1],
    [0, 1, 7],
    [0, 7, 10],
    [0, 10, 11],
    [1, 5, 9],
    [5, 11, 4],
    [11, 10, 2],
    [10, 7, 6],
    [7, 1, 8],
    [3, 9, 4],
    [3, 4, 2],
    [3, 2, 6],
    [3, 6, 8],
    [3, 8, 9],
    [4, 9, 5],
    [2, 4, 11],
    [6, 2, 10],
    [8, 6, 7],
    [9, 8, 1],
  ];

  let tris: Array<[number, number, number]> = baseTris.map(
    (tri): [number, number, number] => [tri[0], tri[1], tri[2]]
  );
  if (subdiv === 1) {
    const midCache = new Map<string, number>();
    const midpoint = (a: number, b: number): number => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      const cached = midCache.get(key);
      if (cached !== undefined) return cached;
      const pa = dirs[a];
      const pb = dirs[b];
      const mx = pa[0] + pb[0];
      const my = pa[1] + pb[1];
      const mz = pa[2] + pb[2];
      const len = Math.hypot(mx, my, mz);
      const idx = dirs.length;
      dirs.push([mx / len, my / len, mz / len]);
      midCache.set(key, idx);
      return idx;
    };
    const next: Array<[number, number, number]> = [];
    for (const [a, b, c] of tris) {
      const ab = midpoint(a, b);
      const bc = midpoint(b, c);
      const ca = midpoint(c, a);
      next.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
    }
    tris = next;
  }

  const cols = subdiv === 1 ? 10 : 5;
  const rows = subdiv === 1 ? 8 : 4;
  const faces: PlaneFace[] = [];
  const cellCount = cols * rows;

  const scaled = (index: number): [number, number, number] => [
    dirs[index][0] * rx,
    dirs[index][1] * ry,
    dirs[index][2] * rz,
  ];

  for (let f = 0; f < tris.length; f++) {
    const [ia, ib, ic] = tris[f];
    const pa = scaled(ia);
    const pb = scaled(ib);
    const pc = scaled(ic);
    const abx = pb[0] - pa[0];
    const aby = pb[1] - pa[1];
    const abz = pb[2] - pa[2];
    const acx = pc[0] - pa[0];
    const acy = pc[1] - pa[1];
    const acz = pc[2] - pa[2];
    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-12) continue;
    nx /= len;
    ny /= len;
    nz /= len;
    const cx = (pa[0] + pb[0] + pc[0]) / 3;
    const cy = (pa[1] + pb[1] + pc[1]) / 3;
    const cz = (pa[2] + pb[2] + pc[2]) / 3;
    if (nx * cx + ny * cy + nz * cz < 0) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }

    // One UV cell per face on a cols x rows grid, with the triangle mapped to
    // three corners of the cell (barycentric corner mapping).
    const cell = f % cellCount;
    const col = cell % cols;
    const row = Math.floor(cell / cols);
    const u0 = (col + 0.08) / cols;
    const v0 = (row + 0.08) / rows;
    const u1 = (col + 0.92) / cols;
    const v1 = (row + 0.92) / rows;
    const tri: PlaneFace["tri"] = [
      pa[0],
      pa[1],
      pa[2],
      pb[0],
      pb[1],
      pb[2],
      pc[0],
      pc[1],
      pc[2],
      u1,
      v0,
      u0,
      v1,
      u1,
      v1,
    ];

    const axes = pickFaceAxes(nx, ny, nz);
    faces.push({
      nx,
      ny,
      nz,
      d: nx * pa[0] + ny * pa[1] + nz * pa[2],
      region: "side",
      uAxis: axes.uAxis,
      vAxis: axes.vAxis,
      tri,
    });
  }

  const solid = convexFromPlanes(
    "icosphere",
    faces,
    makeBounds(rx, ry, rz),
    ctx
  );
  if (facetShading) return solid;
  // Smooth shading: interpolate the ellipsoid normal from the hit position.
  const invRx = rx > 0 ? 1 / rx : 0;
  const invRy = ry > 0 ? 1 / ry : 0;
  const invRz = rz > 0 ? 1 / rz : 0;
  const smoothNormal = (
    x: number,
    y: number,
    z: number,
    out: [number, number, number]
  ): void => {
    const nx = x * invRx * invRx;
    const ny = y * invRy * invRy;
    const nz = z * invRz * invRz;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) {
      out[0] = 0;
      out[1] = 0;
      out[2] = 1;
      return;
    }
    out[0] = nx / len;
    out[1] = ny / len;
    out[2] = nz / len;
  };
  return {
    ...solid,
    faceCount: 0,
    faceAt: () => -1,
    normalAt: smoothNormal,
    smoothNormalAt: smoothNormal,
    faceNormal: (face, out) => solid.faceNormal(face, out),
    faceRegion: (face) => solid.faceRegion(face),
    surfaceUv: (x, y, z) => solid.surfaceUv(x, y, z),
    bounds: solid.bounds,
    kind: solid.kind,
    inside: solid.inside,
    intersect: solid.intersect,
  };
}

/** Flat rectangle / triangle card at z = 0, two-sided. */
function flatCardSurface(
  kind: "card" | "triangleCard",
  halfX: number,
  halfY: number,
  apex: "up" | "down"
): ShapeSurface {
  const inTriangle = (x: number, y: number): boolean => {
    // Wide base on one horizontal edge, apex centred on the opposite edge.
    const baseY = apex === "up" ? halfY : -halfY;
    const apexY = -baseY;
    const t = (y - baseY) / (apexY - baseY);
    if (t < 0 || t > 1) return false;
    return Math.abs(x) <= halfX * (1 - t) + 1e-6;
  };
  const inside2d = (x: number, y: number): boolean =>
    Math.abs(x) <= halfX + INSIDE_EPS &&
    Math.abs(y) <= halfY + INSIDE_EPS &&
    (kind === "card" || inTriangle(x, y));

  const bounds: ShapeBounds = {
    minX: -halfX,
    maxX: halfX,
    minY: -halfY,
    maxY: halfY,
    minZ: 0,
    maxZ: 0,
  };

  return {
    kind,
    bounds,
    faceCount: 2,
    inside: (x, y, z) => Math.abs(z) <= INSIDE_EPS && inside2d(x, y),
    intersect: (ox, oy, oz, dx, dy, dz) => {
      if (Math.abs(dz) < 1e-6) return null;
      const t = -oz / dz;
      if (t < 0) return null;
      const hx = ox + t * dx;
      const hy = oy + t * dy;
      if (!inside2d(hx, hy)) return null;
      return { t, face: dz < 0 ? 0 : 1 };
    },
    faceAt: (_x, _y, z) => (z >= 0 ? 0 : 1),
    faceNormal: (face, out) => {
      out[0] = 0;
      out[1] = 0;
      out[2] = face === 1 ? -1 : 1;
    },
    normalAt: (_x, _y, z, out) => {
      out[0] = 0;
      out[1] = 0;
      out[2] = z >= 0 ? 1 : -1;
    },
    smoothNormalAt: (_x, _y, z, out) => {
      out[0] = 0;
      out[1] = 0;
      out[2] = z >= 0 ? 1 : -1;
    },
    surfaceUv: () => null,
    faceRegion: (face) => (face === 1 ? "back" : "front"),
  };
}

/**
 * Builds the analytic surface for a normalized shape. The geometry is centred
 * on the sprite centre and expressed in local sprite pixels.
 */
export function buildShapeSurface(
  shape: SpriteShapeOptions,
  format: SpriteShapeFormat,
  sampleScale: number
): ShapeSurface {
  const ctx: SurfaceContext = {
    width: Math.max(1, format.width),
    height: Math.max(1, format.height),
    sizeX: Math.max(1, shape.sizeX),
    sizeY: Math.max(1, shape.sizeY),
    sizeZ: Math.max(1, shape.sizeZ),
    snap: 1 / Math.max(1, sampleScale),
  };
  const hx = ctx.sizeX / 2;
  const hy = ctx.sizeY / 2;
  const hz = ctx.sizeZ / 2;

  switch (shape.kind) {
    case "card":
      return flatCardSurface("card", hx, hy, shape.apex);
    case "triangleCard":
      return flatCardSurface("triangleCard", hx, hy, shape.apex);
    case "sphere": {
      const r = Math.min(hx, hy, hz);
      return ellipsoidSurface(
        "sphere",
        r,
        r,
        r,
        shape.segments,
        shape.rings,
        shape.facetShading,
        ctx
      );
    }
    case "ellipsoid":
      return ellipsoidSurface(
        "ellipsoid",
        hx,
        hy,
        hz,
        shape.segments,
        shape.rings,
        shape.facetShading,
        ctx
      );
    case "icosphere":
      return icosahedronSurface(
        hx,
        hy,
        hz,
        shape.subdiv,
        shape.facetShading,
        ctx
      );
    case "capsule": {
      const r = Math.max(0.5, Math.min(hx, hz));
      const halfLength = Math.max(0, hy - r);
      return capsuleSurface(
        r,
        halfLength,
        shape.segments,
        shape.rings,
        shape.facetShading,
        ctx
      );
    }
    case "cylinder":
      return extrudedPolygonSurface(
        "cylinder",
        shape.segments,
        hx,
        hz,
        hy,
        shape.caps,
        "cap",
        ctx
      );
    case "prism":
      return extrudedPolygonSurface(
        "prism",
        shape.segments,
        hx,
        hz,
        hy,
        shape.caps,
        "cap",
        ctx
      );
    case "cone":
      return apexSolidSurface(
        "cone",
        shape.segments,
        hx,
        hz,
        hy,
        shape.apex,
        shape.caps,
        "base",
        ctx
      );
    case "pyramid":
      return apexSolidSurface(
        "pyramid",
        shape.segments,
        hx,
        hz,
        hy,
        shape.apex,
        true,
        "base",
        ctx
      );
    case "wedge":
      return wedgeSurface(shape.slope, hx, hy, hz, ctx);
    case "slab":
    default: {
      // The renderer never routes `slab` here (the legacy path is untouched);
      // the box is provided so the core's own tests can treat every kind alike.
      const faces: PlaneFace[] = [];
      faces.push({
        nx: 0,
        ny: 0,
        nz: 1,
        d: hz,
        region: "front",
        uAxis: 0,
        vAxis: 1,
      });
      faces.push({
        nx: 0,
        ny: 0,
        nz: -1,
        d: hz,
        region: "back",
        uAxis: 0,
        vAxis: 1,
      });
      faces.push({
        nx: 1,
        ny: 0,
        nz: 0,
        d: hx,
        region: "side",
        uAxis: 2,
        vAxis: 1,
      });
      faces.push({
        nx: -1,
        ny: 0,
        nz: 0,
        d: hx,
        region: "side",
        uAxis: 2,
        vAxis: 1,
      });
      addCapFaces(faces, hy, "side", true);
      return convexFromPlanes("slab", faces, makeBounds(hx, hy, hz), ctx);
    }
  }
}

/**
 * Intersects a surface with the sprite silhouette prism, for the
 * `clipToAlpha` "emboss" mode. The convex entry/exit bracket is kept; the
 * caller marches inside it and tests `inside()` (which now includes alpha).
 */
export function withAlphaClip(
  surface: ShapeSurface,
  srcData: Uint8ClampedArray,
  sw: number,
  sh: number,
  sampleScale: number
): ShapeSurface {
  const scale = Math.max(1, sampleScale);
  const spriteW = Math.max(1, Math.floor(sw / scale));
  const spriteH = Math.max(1, Math.floor(sh / scale));
  const centerU = (spriteW - 1) / 2;
  const centerV = (spriteH - 1) / 2;

  const alphaAt = (x: number, y: number): boolean => {
    const uSprite = x + centerU;
    const vSprite = y + centerV;
    const u = Math.floor((uSprite + 0.5) * scale);
    const v = Math.floor((vSprite + 0.5) * scale);
    if (u < 0 || v < 0 || u >= sw || v >= sh) return false;
    return srcData[(v * sw + u) * 4 + 3] > 0;
  };

  return {
    kind: surface.kind,
    bounds: surface.bounds,
    faceCount: surface.faceCount,
    inside: (x, y, z) => surface.inside(x, y, z) && alphaAt(x, y),
    intersect: (ox, oy, oz, dx, dy, dz) =>
      surface.intersect(ox, oy, oz, dx, dy, dz),
    faceAt: (x, y, z) => surface.faceAt(x, y, z),
    faceNormal: (face, out) => surface.faceNormal(face, out),
    normalAt: (x, y, z, out) => surface.normalAt(x, y, z, out),
    smoothNormalAt: (x, y, z, out) => surface.smoothNormalAt(x, y, z, out),
    surfaceUv: (x, y, z) => surface.surfaceUv(x, y, z),
    faceRegion: (face) => surface.faceRegion(face),
  };
}
