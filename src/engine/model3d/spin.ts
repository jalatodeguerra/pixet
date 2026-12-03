import { clonePolyMeshData, DEFAULT_MODEL3D_MATERIAL_ID } from "./Model3DEngine.ts";
import { edgeKey } from "./boxSelect.ts";
import { computeFaceNormal } from "./meshOps.ts";
import type { ElementSelection } from "./meshSelect.ts";
import { makeIdAllocator } from "./polyFaces.ts";
import type { PolyFace, PolyMeshData, SelectionGranularity, Vec2, Vec3 } from "./types.ts";

/**
 * Spin (Blender Shift+Alt+R "Spin"): revolves the selected profile around an axis, adding one ring
 * of vertices per step and a quad strip between rings. A full 360 turn closes the last strip onto
 * the original profile, so no duplicate vertices are created; profile vertices that lie on the
 * axis are reused (their strips collapse to triangles).
 */

export const MAX_SPIN_STEPS = 128;

export interface SpinParams {
  steps: number;
  angleDeg: number;
  /** Axis through `center` (mesh-local). Need not be normalised. */
  axis: Vec3;
  center: Vec3;
  /** Translation along the axis per step (mesh px). Non-zero builds a helix (Screw modifier) and never closes the loop. */
  risePerStep?: number;
}

export interface SpinResult {
  mesh: PolyMeshData;
  newFaceIds: string[];
  /** Vertices of the final ring (the "leading edge" of the spin). */
  lastRing: number[];
  newVertexCount: number;
}

export type SpinAxisName = "x" | "y" | "z";

export const SPIN_AXES: Record<SpinAxisName, Vec3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
export const SPIN_AXIS_LABELS = ["X", "Y", "Z"];
export const SPIN_CENTER_LABELS = ["Origin", "Selection"];

export function spinAxisFromIndex(i: number): Vec3 {
  const k = Math.max(0, Math.min(2, Math.round(i)));
  return SPIN_AXES[(["x", "y", "z"] as const)[k]];
}

/** Profile edges for the selection: selected edges, edges between selected vertices, or a face region's border. */
export function spinProfileEdges(
  mesh: PolyMeshData,
  granularity: SelectionGranularity,
  sel: ElementSelection
): Array<[number, number]> {
  const out = new Map<string, [number, number]>();
  if (granularity === "edge") {
    for (const [a, b] of sel.edges) if (a !== b) out.set(edgeKey(a, b), [a, b]);
  } else if (granularity === "vertex") {
    const set = new Set(sel.vertices);
    for (const f of mesh.faces) {
      const n = f.verts.length;
      for (let i = 0; i < n; i++) {
        const a = f.verts[i];
        const b = f.verts[(i + 1) % n];
        if (set.has(a) && set.has(b)) out.set(edgeKey(a, b), a < b ? [a, b] : [b, a]);
      }
    }
  } else if (granularity === "face") {
    const picked = new Set(sel.faces);
    const count = new Map<string, { n: number; e: [number, number] }>();
    for (const f of mesh.faces) {
      if (!picked.has(f.id)) continue;
      const n = f.verts.length;
      for (let i = 0; i < n; i++) {
        const a = f.verts[i];
        const b = f.verts[(i + 1) % n];
        const k = edgeKey(a, b);
        const cur = count.get(k);
        if (cur) cur.n++;
        else count.set(k, { n: 1, e: [a, b] });
      }
    }
    for (const [k, v] of count) if (v.n === 1) out.set(k, v.e);
  }
  return [...out.values()];
}

function rotatePoint(p: Vec3, c: Vec3, axis: Vec3, cos: number, sin: number): Vec3 {
  const x = p[0] - c[0];
  const y = p[1] - c[1];
  const z = p[2] - c[2];
  const [kx, ky, kz] = axis;
  const kd = kx * x + ky * y + kz * z;
  const cx = ky * z - kz * y;
  const cy = kz * x - kx * z;
  const cz = kx * y - ky * x;
  return [
    c[0] + x * cos + cx * sin + kx * kd * (1 - cos),
    c[1] + y * cos + cy * sin + ky * kd * (1 - cos),
    c[2] + z * cos + cz * sin + kz * kd * (1 - cos),
  ];
}

function clean(n: number): number {
  const c = Math.round(n * 1e6) / 1e6;
  return Object.is(c, -0) ? 0 : c;
}

/** Spins `edges` (profile) of `mesh`. Returns null when there is no profile or the axis is degenerate. */
export function spinEdges(
  input: PolyMeshData,
  edges: ReadonlyArray<readonly [number, number]>,
  params: SpinParams
): SpinResult | null {
  const axisLen = Math.hypot(params.axis[0], params.axis[1], params.axis[2]);
  if (axisLen < 1e-9 || edges.length === 0) return null;
  const axis: Vec3 = [params.axis[0] / axisLen, params.axis[1] / axisLen, params.axis[2] / axisLen];
  const steps = Math.max(1, Math.min(MAX_SPIN_STEPS, Math.round(params.steps)));
  const full = Math.abs(params.angleDeg) >= 360 - 1e-6;
  const totalRad = ((full ? 360 * Math.sign(params.angleDeg || 1) : params.angleDeg) * Math.PI) / 180;
  if (Math.abs(totalRad) < 1e-9) return null;
  const stepRad = totalRad / steps;
  const rise = params.risePerStep ?? 0;
  const closed = full && Math.abs(rise) < 1e-9;

  const mesh = clonePolyMeshData(input);
  const profile: number[] = [];
  const seen = new Set<number>();
  for (const [a, b] of edges) {
    for (const v of [a, b]) {
      if (!seen.has(v) && v >= 0 && v < mesh.vertices.length) {
        seen.add(v);
        profile.push(v);
      }
    }
  }

  // UV / material source for each profile vertex: its first face corner.
  const uvOf = new Map<number, Vec2>();
  const matOf = new Map<number, string>();
  for (const f of input.faces) {
    f.verts.forEach((v, i) => {
      if (seen.has(v) && !uvOf.has(v)) {
        uvOf.set(v, f.uvs[i] ?? [0, 0]);
        matOf.set(v, f.materialId);
      }
    });
  }
  const fallbackMat = input.faces[0]?.materialId ?? DEFAULT_MODEL3D_MATERIAL_ID;

  const radius = new Map<number, number>();
  const onAxis = new Set<number>();
  const tol = 1e-5 * Math.max(1, ...input.vertices.map((v) => Math.hypot(v[0], v[1], v[2])));
  for (const v of profile) {
    const p = mesh.vertices[v];
    const d: Vec3 = [p[0] - params.center[0], p[1] - params.center[1], p[2] - params.center[2]];
    const along = d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2];
    const r = Math.hypot(d[0] - axis[0] * along, d[1] - axis[1] * along, d[2] - axis[2] * along);
    radius.set(v, r);
    if (r <= tol && closed) onAxis.add(v);
  }

  const ringCount = closed ? steps : steps + 1; // ring 0 is the original profile
  const rings: Array<Map<number, number>> = [];
  for (let i = 0; i < ringCount; i++) {
    const ring = new Map<number, number>();
    if (i === 0) {
      for (const v of profile) ring.set(v, v);
    } else {
      const ang = stepRad * i;
      const cos = Math.cos(ang);
      const sin = Math.sin(ang);
      for (const v of profile) {
        if (onAxis.has(v)) {
          ring.set(v, v);
          continue;
        }
        const p = rotatePoint(mesh.vertices[v], params.center, axis, cos, sin);
        const h = rise * i;
        ring.set(v, mesh.vertices.length);
        mesh.vertices.push([clean(p[0] + axis[0] * h), clean(p[1] + axis[1] * h), clean(p[2] + axis[2] * h)]);
      }
    }
    rings.push(ring);
  }
  const newVertexCount = mesh.vertices.length - input.vertices.length;
  const ringAt = (i: number) => rings[closed ? i % steps : i];

  const used = new Set(mesh.faces.map((f) => f.id));
  const alloc = makeIdAllocator(used, "spin");
  const made: PolyFace[] = [];
  for (const [a, b] of edges) {
    if (onAxis.has(a) && onAxis.has(b)) continue;
    for (let i = 0; i < steps; i++) {
      const r0 = ringAt(i);
      const r1 = ringAt(i + 1);
      const corners: Array<{ v: number; uv: Vec2 }> = [];
      const push = (v: number, src: number, ring: number) => {
        const base = uvOf.get(src) ?? [0, 0];
        const arc = (radius.get(src) ?? 0) * Math.abs(stepRad);
        corners.push({ v, uv: [clean(base[0] + arc * ring), clean(base[1])] });
      };
      push(r0.get(a) as number, a, i);
      push(r1.get(a) as number, a, i + 1);
      push(r1.get(b) as number, b, i + 1);
      push(r0.get(b) as number, b, i);
      const keep = corners.filter((c, k) => c.v !== corners[(k + 1) % 4].v);
      if (keep.length < 3) continue;
      made.push({
        id: alloc(),
        verts: keep.map((c) => c.v),
        uvs: keep.map((c) => c.uv),
        materialId: matOf.get(a) ?? matOf.get(b) ?? fallbackMat,
        flatShading: true,
        ...(keep.length === 4 ? { triSplit: "02" as const } : {}),
      });
    }
  }
  if (made.length === 0) return null;

  // Orient the strips away from the axis (outward for a profile outside the axis).
  let score = 0;
  for (const f of made) {
    const n = computeFaceNormal(mesh.vertices, f);
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const v of f.verts) {
      cx += mesh.vertices[v][0];
      cy += mesh.vertices[v][1];
      cz += mesh.vertices[v][2];
    }
    const k = f.verts.length;
    const d: Vec3 = [cx / k - params.center[0], cy / k - params.center[1], cz / k - params.center[2]];
    const along = d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2];
    const rad: Vec3 = [d[0] - axis[0] * along, d[1] - axis[1] * along, d[2] - axis[2] * along];
    score += n[0] * rad[0] + n[1] * rad[1] + n[2] * rad[2];
  }
  if (score < 0) {
    for (const f of made) {
      f.verts.reverse();
      f.uvs.reverse();
    }
  }
  mesh.faces.push(...made);
  const last = ringAt(steps);
  return {
    mesh,
    newFaceIds: made.map((f) => f.id),
    lastRing: profile.map((v) => last.get(v) as number),
    newVertexCount,
  };
}

/** Centroid of the profile vertices (mesh-local), used when the spin centre is the selection. */
export function profileCentroid(mesh: PolyMeshData, edges: ReadonlyArray<readonly [number, number]>): Vec3 {
  const seen = new Set<number>();
  let x = 0;
  let y = 0;
  let z = 0;
  for (const [a, b] of edges) {
    for (const v of [a, b]) {
      if (seen.has(v) || !mesh.vertices[v]) continue;
      seen.add(v);
      x += mesh.vertices[v][0];
      y += mesh.vertices[v][1];
      z += mesh.vertices[v][2];
    }
  }
  const n = Math.max(1, seen.size);
  return [x / n, y / n, z / n];
}
