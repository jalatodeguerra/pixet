// Pixel access for the sprite generator modifiers. Modifiers are pure mesh -> mesh
// functions, so the app registers a resolver that hands them the Draw pixels of a
// sprite object. Tests register a fake one. Engine-only: no React / three imports.
import type { ModelSpriteSource } from "./types.ts";

export interface SpritePixels {
  width: number;
  height: number;
  /** Straight (non-premultiplied) RGBA, row-major, top row first. */
  rgba: Uint8ClampedArray;
  /** Optional same-size height map (Draw "height" role layer) for the heightmap profile. */
  heightRgba?: Uint8ClampedArray;
}

export interface SpriteLayerPixels extends SpritePixels {
  layerId: string;
}

export interface SpritePixelResolver {
  /** Composite of the source's layers on its frame, or null when unavailable. */
  composite(source: ModelSpriteSource): SpritePixels | null;
  /** One entry per visible non-empty layer of the source, bottom to top. */
  layers(source: ModelSpriteSource): SpriteLayerPixels[];
  /**
   * Cheap content key: changes whenever pixels, layer visibility/order, the frame or the
   * canvas size of the source change. Part of the evaluated-mesh cache key.
   */
  revision(source: ModelSpriteSource): string;
}

let resolver: SpritePixelResolver | null = null;
let resolverEpoch = 0;

/** Registers (or clears with null) the resolver. Invalidates cached sprite evaluations. */
export function setSpritePixelResolver(next: SpritePixelResolver | null): void {
  resolver = next;
  resolverEpoch += 1;
}

export function getSpritePixelResolver(): SpritePixelResolver | null {
  return resolver;
}

/** Cache-key fragment for a sprite source ("" when there is no source). */
export function spriteRevisionKey(source: ModelSpriteSource | undefined): string {
  if (!source) return "";
  if (!resolver) return `nr${resolverEpoch}`;
  return `r${resolverEpoch}:${resolver.revision(source)}`;
}

/** True when the pixel source of a sprite node is currently reachable. */
export function hasSpritePixels(source: ModelSpriteSource | undefined): boolean {
  return Boolean(source && resolver);
}
