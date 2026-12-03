// Pure types + helpers for the non-destructive modifier stack. This file has no
// runtime imports so Model3DEngine / serialization can use it without cycles.
// The evaluation algorithms live in modifiers.ts.

export type ModifierVec3 = [number, number, number];

export interface ModifierBase {
  id: string;
  name: string;
  /** Render / export toggle. */
  enabled: boolean;
  /** Viewport toggle (viewport context requires `enabled && showInViewport`). */
  showInViewport: boolean;
}

export interface MirrorModifier extends ModifierBase {
  type: "mirror";
  axes: { x: boolean; y: boolean; z: boolean };
  mergeSeam: boolean;
  mergeThresholdPx: number;
  /** Edit Mode transforms keep vertices on (or crossing) a mirror plane on that plane. */
  clipping: boolean;
}

export interface ArrayModifier extends ModifierBase {
  type: "array";
  count: number; // >= 1
  relativeOffset: ModifierVec3; // multiples of the mesh bounds size
  constantOffsetPx: ModifierVec3;
  mergeAdjacent: boolean;
  mergeThresholdPx: number;
}

export interface SubdivideModifier extends ModifierBase {
  type: "subdivide";
  levels: number; // 1..3
  /** "simple" keeps the shape (linear midpoints); "smooth" is Catmull-Clark. Missing in old saves = simple. */
  mode: "simple" | "smooth";
}

export interface SolidifyModifier extends ModifierBase {
  type: "solidify";
  thicknessPx: number;
  offset: number; // -1..1 (-1: shell grows inward, 1: outward, 0: centered)
  rim: boolean;
}

export interface BevelModifier extends ModifierBase {
  type: "bevel";
  widthPx: number;
  angleDeg: number; // edges sharper than this get beveled
  /** Profile segments, 1..6 (more than one rounds the bevel). */
  segments: number;
}

export interface TriangulateModifier extends ModifierBase {
  type: "triangulate";
}

export type SpriteExtrudeProfile = "slab" | "bevel" | "pillow" | "heightmap";

/** Replaces the sprite card with front/back faces over the opaque pixels plus side walls. */
export interface SpriteExtrudeModifier extends ModifierBase {
  type: "spriteExtrude";
  depthPx: number; // 0..32 (0 = single-sided card of opaque runs)
  profile: SpriteExtrudeProfile;
  alphaThreshold: number; // 1..255, pixels with alpha >= threshold are opaque
}

/** One horizontal slice per visible Draw layer, stacked along +Y. */
export interface SpriteStackModifier extends ModifierBase {
  type: "spriteStack";
  sliceSpacingPx: number;
  alphaThreshold: number;
  /** Draw layer id -> draw-canvas material id holding that layer's texture. */
  layerMaterials: Record<string, string>;
}

export type SpriteShapeModifierKind =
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

export const SPRITE_SHAPE_MODIFIER_KINDS: readonly SpriteShapeModifierKind[] = [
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

/** Wraps the sprite around a primitive solid (front = sprite, back = mirrored sprite). */
export interface SpriteShapeModifier extends ModifierBase {
  type: "spriteShape";
  shape: SpriteShapeModifierKind;
  /** Size in sprite pixels; 0 = auto from the sprite's opaque bounds. */
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  segments: number;
  rings: number;
  apex: "up" | "down";
  /** Drop faces whose texel is transparent so the solid follows the sprite silhouette. */
  clipToAlpha: boolean;
  alphaThreshold: number;
}

export type SpriteModifier = SpriteExtrudeModifier | SpriteStackModifier | SpriteShapeModifier;

export type ModelModifier =
  | SpriteModifier
  | MirrorModifier
  | ArrayModifier
  | SubdivideModifier
  | SolidifyModifier
  | BevelModifier
  | TriangulateModifier;

export type ModifierType = ModelModifier["type"];

export const MODIFIER_TYPES: readonly ModifierType[] = [
  "mirror",
  "array",
  "subdivide",
  "solidify",
  "bevel",
  "triangulate",
  "spriteExtrude",
  "spriteStack",
  "spriteShape",
];

/** Generator modifiers that read the sprite's Draw pixels (shown under "Sprite" in menus). */
export const SPRITE_MODIFIER_TYPES: readonly ModifierType[] = [
  "spriteExtrude",
  "spriteStack",
  "spriteShape",
];

export function isSpriteModifierType(t: ModifierType): boolean {
  return (SPRITE_MODIFIER_TYPES as readonly string[]).includes(t);
}

export const MODIFIER_LABELS: Record<ModifierType, string> = {
  mirror: "Mirror",
  array: "Array",
  subdivide: "Subdivide",
  solidify: "Solidify",
  bevel: "Bevel",
  triangulate: "Triangulate",
  spriteExtrude: "Sprite Extrude",
  spriteStack: "Sprite Stack",
  spriteShape: "Sprite Shape",
};

export const MODIFIER_LIMITS = {
  maxArrayCount: 128,
  maxSubdivideLevels: 3,
  maxModifiersPerNode: 32,
  maxSpriteDepthPx: 32,
  maxSpriteSliceSpacingPx: 16,
  maxSpriteShapeSize: 96,
} as const;

let modifierSeq = 0;
function newModifierId(): string {
  modifierSeq += 1;
  const rand = Math.floor(Math.random() * 0x7fffffff).toString(36);
  return `mod-${Date.now().toString(36)}-${modifierSeq.toString(36)}${rand}`;
}

export function createModifier(type: ModifierType): ModelModifier {
  const base = {
    id: newModifierId(),
    name: MODIFIER_LABELS[type],
    enabled: true,
    showInViewport: true,
  };
  switch (type) {
    case "mirror":
      return {
        ...base,
        type,
        axes: { x: true, y: false, z: false },
        mergeSeam: true,
        mergeThresholdPx: 0.01,
        clipping: false,
      };
    case "array":
      return {
        ...base,
        type,
        count: 2,
        relativeOffset: [1, 0, 0],
        constantOffsetPx: [0, 0, 0],
        mergeAdjacent: false,
        mergeThresholdPx: 0.01,
      };
    case "subdivide":
      return { ...base, type, levels: 1, mode: "simple" };
    case "solidify":
      return { ...base, type, thicknessPx: 1, offset: -1, rim: true };
    case "bevel":
      return { ...base, type, widthPx: 1, angleDeg: 30, segments: 1 };
    case "triangulate":
      return { ...base, type };
    case "spriteExtrude":
      return { ...base, type, depthPx: 4, profile: "slab", alphaThreshold: 128 };
    case "spriteStack":
      return { ...base, type, sliceSpacingPx: 1, alphaThreshold: 128, layerMaterials: {} };
    case "spriteShape":
      return {
        ...base,
        type,
        shape: "sphere",
        sizeX: 0,
        sizeY: 0,
        sizeZ: 0,
        segments: 12,
        rings: 8,
        apex: "up",
        clipToAlpha: false,
        alphaThreshold: 128,
      };
  }
}

export function cloneModifier(m: ModelModifier): ModelModifier {
  switch (m.type) {
    case "mirror":
      return { ...m, axes: { ...m.axes } };
    case "array":
      return {
        ...m,
        relativeOffset: [...m.relativeOffset] as ModifierVec3,
        constantOffsetPx: [...m.constantOffsetPx] as ModifierVec3,
      };
    case "spriteStack":
      return { ...m, layerMaterials: { ...m.layerMaterials } };
    default:
      return { ...m };
  }
}

export function cloneModifiers(list: ReadonlyArray<ModelModifier>): ModelModifier[] {
  return list.map(cloneModifier);
}

function isRec(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function num(v: unknown, fb: number, min: number, max: number): number {
  const n = typeof v === "number" && Number.isFinite(v) ? v : fb;
  return Math.min(max, Math.max(min, n));
}
function bool(v: unknown, fb: boolean): boolean {
  return typeof v === "boolean" ? v : fb;
}
function vec3(v: unknown, fb: ModifierVec3, lim = 1e6): ModifierVec3 {
  const a = Array.isArray(v) ? v : [];
  return [num(a[0], fb[0], -lim, lim), num(a[1], fb[1], -lim, lim), num(a[2], fb[2], -lim, lim)];
}

/**
 * Validates untrusted data (project files, undo snapshots): drops unknown types,
 * clamps numeric params, fills missing fields from defaults, and guarantees unique ids.
 */
export function sanitizeModifiers(raw: unknown): ModelModifier[] {
  if (!Array.isArray(raw)) return [];
  const out: ModelModifier[] = [];
  const usedIds = new Set<string>();
  for (const item of raw) {
    if (out.length >= MODIFIER_LIMITS.maxModifiersPerNode) break;
    if (!isRec(item)) continue;
    const type = item.type;
    if (typeof type !== "string" || !(MODIFIER_TYPES as readonly string[]).includes(type)) continue;
    const def = createModifier(type as ModifierType);
    let id = typeof item.id === "string" && item.id.trim() ? item.id : def.id;
    while (usedIds.has(id)) id = `${id}-x`;
    usedIds.add(id);
    const base = {
      id,
      name: typeof item.name === "string" && item.name.trim() ? item.name : def.name,
      enabled: bool(item.enabled, true),
      showInViewport: bool(item.showInViewport, true),
    };
    switch (def.type) {
      case "mirror": {
        const ax = isRec(item.axes) ? item.axes : {};
        out.push({
          ...def,
          ...base,
          axes: { x: bool(ax.x, def.axes.x), y: bool(ax.y, def.axes.y), z: bool(ax.z, def.axes.z) },
          mergeSeam: bool(item.mergeSeam, def.mergeSeam),
          mergeThresholdPx: num(item.mergeThresholdPx, def.mergeThresholdPx, 0, 1000),
          clipping: bool(item.clipping, def.clipping),
        });
        break;
      }
      case "array":
        out.push({
          ...def,
          ...base,
          count: Math.round(num(item.count, def.count, 1, MODIFIER_LIMITS.maxArrayCount)),
          relativeOffset: vec3(item.relativeOffset, def.relativeOffset, 1000),
          constantOffsetPx: vec3(item.constantOffsetPx, def.constantOffsetPx),
          mergeAdjacent: bool(item.mergeAdjacent, def.mergeAdjacent),
          mergeThresholdPx: num(item.mergeThresholdPx, def.mergeThresholdPx, 0, 1000),
        });
        break;
      case "subdivide":
        out.push({
          ...def,
          ...base,
          levels: Math.round(num(item.levels, def.levels, 1, MODIFIER_LIMITS.maxSubdivideLevels)),
          mode: item.mode === "smooth" ? "smooth" : "simple",
        });
        break;
      case "solidify":
        out.push({
          ...def,
          ...base,
          thicknessPx: num(item.thicknessPx, def.thicknessPx, -10000, 10000),
          offset: num(item.offset, def.offset, -1, 1),
          rim: bool(item.rim, def.rim),
        });
        break;
      case "bevel":
        out.push({
          ...def,
          ...base,
          widthPx: num(item.widthPx, def.widthPx, 0, 10000),
          angleDeg: num(item.angleDeg, def.angleDeg, 0, 180),
          segments: Math.round(num(item.segments, def.segments, 1, 6)),
        });
        break;
      case "triangulate":
        out.push({ ...def, ...base });
        break;
      case "spriteExtrude": {
        const prof = item.profile;
        out.push({
          ...def,
          ...base,
          depthPx: num(item.depthPx, def.depthPx, 0, MODIFIER_LIMITS.maxSpriteDepthPx),
          profile:
            prof === "slab" || prof === "bevel" || prof === "pillow" || prof === "heightmap"
              ? prof
              : def.profile,
          alphaThreshold: Math.round(num(item.alphaThreshold, def.alphaThreshold, 1, 255)),
        });
        break;
      }
      case "spriteStack": {
        const lm: Record<string, string> = {};
        if (isRec(item.layerMaterials)) {
          for (const [k, v] of Object.entries(item.layerMaterials)) {
            if (typeof v === "string" && v) lm[k] = v;
          }
        }
        out.push({
          ...def,
          ...base,
          sliceSpacingPx: num(item.sliceSpacingPx, def.sliceSpacingPx, 0.25, MODIFIER_LIMITS.maxSpriteSliceSpacingPx),
          alphaThreshold: Math.round(num(item.alphaThreshold, def.alphaThreshold, 1, 255)),
          layerMaterials: lm,
        });
        break;
      }
      case "spriteShape": {
        const maxSize = MODIFIER_LIMITS.maxSpriteShapeSize;
        out.push({
          ...def,
          ...base,
          shape: (SPRITE_SHAPE_MODIFIER_KINDS as readonly unknown[]).includes(item.shape)
            ? (item.shape as SpriteShapeModifierKind)
            : def.shape,
          sizeX: Math.round(num(item.sizeX, def.sizeX, 0, maxSize)),
          sizeY: Math.round(num(item.sizeY, def.sizeY, 0, maxSize)),
          sizeZ: Math.round(num(item.sizeZ, def.sizeZ, 0, maxSize)),
          segments: Math.round(num(item.segments, def.segments, 3, 24)),
          rings: Math.round(num(item.rings, def.rings, 2, 16)),
          apex: item.apex === "down" ? "down" : "up",
          clipToAlpha: bool(item.clipToAlpha, def.clipToAlpha),
          alphaThreshold: Math.round(num(item.alphaThreshold, def.alphaThreshold, 1, 255)),
        });
        break;
      }
    }
  }
  return out;
}

// ---- small pure list helpers -------------------------------------------------

export function moveModifier(
  list: ReadonlyArray<ModelModifier>,
  id: string,
  delta: number
): ModelModifier[] {
  const next = list.slice();
  const from = next.findIndex((m) => m.id === id);
  if (from < 0) return next;
  const to = Math.max(0, Math.min(next.length - 1, from + Math.trunc(delta)));
  if (to === from) return next;
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export function removeModifier(
  list: ReadonlyArray<ModelModifier>,
  id: string
): ModelModifier[] {
  return list.filter((m) => m.id !== id);
}

/** Inserts a deep copy (new id, " Copy" name) right after the original. */
export function duplicateModifier(
  list: ReadonlyArray<ModelModifier>,
  id: string
): ModelModifier[] {
  const idx = list.findIndex((m) => m.id === id);
  if (idx < 0) return list.slice();
  const copy = cloneModifier(list[idx]);
  copy.id = createModifier(copy.type).id;
  copy.name = `${list[idx].name} Copy`;
  const next = list.slice();
  next.splice(idx + 1, 0, copy);
  return next;
}

/** Shallow-merges `patch` into the modifier with `id` (type and id cannot change). */
export function updateModifier(
  list: ReadonlyArray<ModelModifier>,
  id: string,
  patch: Record<string, unknown>
): ModelModifier[] {
  return list.map((m) =>
    m.id === id ? ({ ...cloneModifier(m), ...patch, id: m.id, type: m.type } as ModelModifier) : m
  );
}
