import { pointSegmentDistance } from "./pickSubElements.ts";
import type { ProjectedPoint } from "./boxSelect.ts";
import type { PolyFace } from "./types.ts";

/**
 * Pure helpers for Circle Select (C): a brush circle in viewport pixels. Callers project world
 * positions to screen pixels, so occlusion is the caller's business (X-ray style here).
 */

export interface ScreenCircle {
  x: number;
  y: number;
  r: number;
}

export const CIRCLE_RADIUS_MIN = 6;
export const CIRCLE_RADIUS_MAX = 400;
export const CIRCLE_RADIUS_DEFAULT = 40;

export function clampCircleRadius(r: number): number {
  if (!Number.isFinite(r)) return CIRCLE_RADIUS_DEFAULT;
  return Math.max(CIRCLE_RADIUS_MIN, Math.min(CIRCLE_RADIUS_MAX, r));
}

/** One wheel / PageUp / PageDown notch: +1 grows the brush, -1 shrinks it (about 12% a step). */
export function stepCircleRadius(r: number, direction: 1 | -1): number {
  const next = direction > 0 ? r * 1.12 + 1 : (r - 1) / 1.12;
  return clampCircleRadius(Math.round(next));
}

export function pointInCircle(p: ProjectedPoint, c: ScreenCircle): boolean {
  if (!p) return false;
  return Math.hypot(p[0] - c.x, p[1] - c.y) <= c.r;
}

export function circleSelectVertices(projected: ReadonlyArray<ProjectedPoint>, c: ScreenCircle): number[] {
  const hits: number[] = [];
  for (let i = 0; i < projected.length; i++) if (pointInCircle(projected[i], c)) hits.push(i);
  return hits;
}

/** Edges the brush touches: the circle is within `r` of the projected segment. */
export function circleSelectEdges(
  projected: ReadonlyArray<ProjectedPoint>,
  edges: ReadonlyArray<readonly [number, number]>,
  c: ScreenCircle
): Array<[number, number]> {
  const hits: Array<[number, number]> = [];
  for (const [a, b] of edges) {
    const pa = projected[a];
    const pb = projected[b];
    if (!pa || !pb) continue;
    if (pointSegmentDistance(c.x, c.y, pa[0], pa[1], pb[0], pb[1]).dist <= c.r) {
      hits.push(a < b ? [a, b] : [b, a]);
    }
  }
  return hits;
}

/** Faces whose projected centroid lies inside the brush. */
export function circleSelectFaces(
  projected: ReadonlyArray<ProjectedPoint>,
  faces: ReadonlyArray<Pick<PolyFace, "id" | "verts">>,
  c: ScreenCircle
): string[] {
  const hits: string[] = [];
  for (const face of faces) {
    let sx = 0;
    let sy = 0;
    let ok = face.verts.length > 0;
    for (const vi of face.verts) {
      const p = projected[vi];
      if (!p) {
        ok = false;
        break;
      }
      sx += p[0];
      sy += p[1];
    }
    if (ok && pointInCircle([sx / face.verts.length, sy / face.verts.length], c)) hits.push(face.id);
  }
  return hits;
}
