import { convertNodeCuboidToMesh } from "./meshOps.ts";
import { eulerDegToQuat, quatNormalize, quatToEulerDeg } from "./quatMath.ts";
import type { ModelNode, PolyFace, PolyMeshData, Quat, Vec3 } from "./types.ts";

/**
 * Pure object-level operators of the Model sub-mode: Apply Location / Rotation / Scale (Ctrl+A),
 * Set Origin, and Local View filtering. They work on plain `ModelNode` data; callers wrap them in
 * `mutateModel3D` so each is one undo step.
 *
 * Transform model (see `nodeLocalPointToWorld` in meshOps.ts): a mesh vertex `v` of a root node
 * sits at `pivot + position + R * S * (v - pivot)` in world pixels. A child's frame is relative to
 * its parent's pivot: its offset inside the parent is `pivot_child - pivot_parent + position_child`.
 */

type Mat3 = [number, number, number, number, number, number, number, number, number];

interface Affine {
  /** Row-major 3x3 linear part. */
  m: Mat3;
  t: Vec3;
}

const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const EPS = 1e-9;

function clean(n: number): number {
  const r = Math.round(n * 1e6) / 1e6;
  return Math.abs(r) < 1e-9 ? 0 : r;
}

function cleanVec(v: Vec3): Vec3 {
  return [clean(v[0]), clean(v[1]), clean(v[2])];
}

function mat3Mul(a: Mat3, b: Mat3): Mat3 {
  const out = new Array<number>(9).fill(0);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    }
  }
  return out as Mat3;
}

function mat3Apply(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

export function mat3Det(m: Mat3): number {
  return (
    m[0] * (m[4] * m[8] - m[5] * m[7]) -
    m[1] * (m[3] * m[8] - m[5] * m[6]) +
    m[2] * (m[3] * m[7] - m[4] * m[6])
  );
}

function mat3Inverse(m: Mat3): Mat3 | null {
  const det = mat3Det(m);
  if (Math.abs(det) < EPS) return null;
  const inv = 1 / det;
  return [
    (m[4] * m[8] - m[5] * m[7]) * inv,
    (m[2] * m[7] - m[1] * m[8]) * inv,
    (m[1] * m[5] - m[2] * m[4]) * inv,
    (m[5] * m[6] - m[3] * m[8]) * inv,
    (m[0] * m[8] - m[2] * m[6]) * inv,
    (m[2] * m[3] - m[0] * m[5]) * inv,
    (m[3] * m[7] - m[4] * m[6]) * inv,
    (m[1] * m[6] - m[0] * m[7]) * inv,
    (m[0] * m[4] - m[1] * m[3]) * inv,
  ];
}

function mat3FromQuat(q: Quat): Mat3 {
  const [x, y, z, w] = quatNormalize(q);
  return [
    1 - 2 * (y * y + z * z),
    2 * (x * y - z * w),
    2 * (x * z + y * w),
    2 * (x * y + z * w),
    1 - 2 * (x * x + z * z),
    2 * (y * z - x * w),
    2 * (x * z - y * w),
    2 * (y * z + x * w),
    1 - 2 * (x * x + y * y),
  ];
}

function mat3ToQuat(m: Mat3): Quat {
  const trace = m[0] + m[4] + m[8];
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    return quatNormalize([(m[7] - m[5]) / s, (m[2] - m[6]) / s, (m[3] - m[1]) / s, 0.25 * s]);
  }
  if (m[0] > m[4] && m[0] > m[8]) {
    const s = Math.sqrt(1 + m[0] - m[4] - m[8]) * 2;
    return quatNormalize([0.25 * s, (m[1] + m[3]) / s, (m[2] + m[6]) / s, (m[7] - m[5]) / s]);
  }
  if (m[4] > m[8]) {
    const s = Math.sqrt(1 + m[4] - m[0] - m[8]) * 2;
    return quatNormalize([(m[1] + m[3]) / s, 0.25 * s, (m[5] + m[7]) / s, (m[2] - m[6]) / s]);
  }
  const s = Math.sqrt(1 + m[8] - m[0] - m[4]) * 2;
  return quatNormalize([(m[2] + m[6]) / s, (m[5] + m[7]) / s, 0.25 * s, (m[3] - m[1]) / s]);
}

function affineMul(a: Affine, b: Affine): Affine {
  const t = mat3Apply(a.m, b.t);
  return { m: mat3Mul(a.m, b.m), t: [t[0] + a.t[0], t[1] + a.t[1], t[2] + a.t[2]] };
}

function affineInverse(a: Affine): Affine | null {
  const inv = mat3Inverse(a.m);
  if (!inv) return null;
  const t = mat3Apply(inv, a.t);
  return { m: inv, t: [-t[0], -t[1], -t[2]] };
}

function rotationMatrix(rotationDeg: Vec3): Mat3 {
  return mat3FromQuat(eulerDegToQuat(rotationDeg));
}

function scaleMatrix(s: Vec3): Mat3 {
  return [s[0], 0, 0, 0, s[1], 0, 0, 0, s[2]];
}

/** `T(translation) * R * S` as an affine map. */
function trsAffine(translation: Vec3, rotationDeg: Vec3, scale: Vec3): Affine {
  return { m: mat3Mul(rotationMatrix(rotationDeg), scaleMatrix(scale)), t: translation };
}

/**
 * Splits an affine map into translation, Euler rotation (deg) and scale by QR on the columns.
 * Shear (only possible after a non-uniform scale meets a rotated child) is dropped.
 */
export function decomposeAffine(a: Affine): { translation: Vec3; rotation: Vec3; scale: Vec3 } {
  const col = (j: number): Vec3 => [a.m[j], a.m[3 + j], a.m[6 + j]];
  const dot = (p: Vec3, q: Vec3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const norm = (p: Vec3): Vec3 => {
    const l = Math.hypot(p[0], p[1], p[2]);
    return l < EPS ? [0, 0, 0] : [p[0] / l, p[1] / l, p[2] / l];
  };
  const c0 = col(0);
  const c1 = col(1);
  const c2 = col(2);
  const r0 = norm(c0);
  const s0 = Math.hypot(c0[0], c0[1], c0[2]);
  const d = dot(c1, r0);
  const r1 = norm([c1[0] - d * r0[0], c1[1] - d * r0[1], c1[2] - d * r0[2]]);
  const s1 = dot(c1, r1);
  const r2: Vec3 = [
    r0[1] * r1[2] - r0[2] * r1[1],
    r0[2] * r1[0] - r0[0] * r1[2],
    r0[0] * r1[1] - r0[1] * r1[0],
  ];
  const s2 = dot(c2, r2);
  const rot: Mat3 = [r0[0], r1[0], r2[0], r0[1], r1[1], r2[1], r0[2], r1[2], r2[2]];
  return {
    translation: a.t,
    rotation: quatToEulerDeg(mat3ToQuat(rot)),
    scale: [s0, s1, s2],
  };
}

// ---------------------------------------------------------------------------
// Apply Transform
// ---------------------------------------------------------------------------

export type ApplyTransformKind = "location" | "rotation" | "scale" | "all";

export const APPLY_TRANSFORM_LABELS: Record<ApplyTransformKind, string> = {
  location: "Location",
  rotation: "Rotation",
  scale: "Scale",
  all: "All Transforms",
};

export interface ApplyTransformResult {
  /** Nodes whose transform was baked into their geometry. */
  applied: number;
  /** Cuboids converted to meshes so their vertices could take the transform. */
  converted: number;
  /** Why a node was skipped (locked, group, zero scale ...). */
  skipped: string[];
}

function isIdentityAffine(a: Affine): boolean {
  for (let i = 0; i < 9; i++) if (Math.abs(a.m[i] - IDENTITY[i]) > 1e-9) return false;
  return Math.abs(a.t[0]) + Math.abs(a.t[1]) + Math.abs(a.t[2]) < 1e-9;
}

function flipFaceWinding(face: PolyFace): void {
  face.verts = [...face.verts].reverse();
  face.uvs = [...face.uvs].reverse();
  if (face.colors) face.colors = [...face.colors].reverse();
  if (face.triSplit) face.triSplit = face.triSplit === "02" ? "13" : "02";
}

/**
 * Ctrl+A on the given nodes: bakes Location / Rotation / Scale (or all three) into the vertices.
 * The node keeps its pivot; the applied components reset (position 0, rotation 0, scale 1).
 * Direct children are re-expressed in the new parent frame so every object stays visually in
 * place. Mutates `nodes` in place (cuboids are replaced by their mesh form).
 */
export function applyTransforms(
  nodes: ModelNode[],
  ids: ReadonlyArray<string>,
  kind: ApplyTransformKind
): ApplyTransformResult {
  const result: ApplyTransformResult = { applied: 0, converted: 0, skipped: [] };
  for (const id of ids) {
    const idx = nodes.findIndex((n) => n.id === id);
    if (idx < 0) continue;
    let node = nodes[idx];
    if (node.locked) {
      result.skipped.push(`${node.name} is locked`);
      continue;
    }
    if (node.kind === "group") {
      result.skipped.push(`${node.name} is a group (no geometry)`);
      continue;
    }
    const tr = node.transform;
    const old = trsAffine(tr.position, tr.rotation, tr.scale);
    const next = trsAffine(
      kind === "location" || kind === "all" ? [0, 0, 0] : tr.position,
      kind === "rotation" || kind === "all" ? [0, 0, 0] : tr.rotation,
      kind === "scale" || kind === "all" ? [1, 1, 1] : tr.scale
    );
    const nextInv = affineInverse(next);
    if (!nextInv) {
      result.skipped.push(`${node.name} has a zero scale`);
      continue;
    }
    const bake = affineMul(nextInv, old);
    if (isIdentityAffine(bake)) continue;

    if (node.kind === "cuboid") {
      node = convertNodeCuboidToMesh(node);
      nodes[idx] = node;
      result.converted += 1;
    }
    if (!node.mesh) continue;

    const pivot = node.transform.pivot;
    node.mesh.vertices = node.mesh.vertices.map((v): Vec3 => {
      const l = mat3Apply(bake.m, [v[0] - pivot[0], v[1] - pivot[1], v[2] - pivot[2]]);
      return cleanVec([pivot[0] + l[0] + bake.t[0], pivot[1] + l[1] + bake.t[1], pivot[2] + l[2] + bake.t[2]]);
    });
    if (mat3Det(bake.m) < 0) for (const f of node.mesh.faces) flipFaceWinding(f);

    // Direct children keep their world matrix: new local = bake * old local.
    for (const child of nodes) {
      if (child.parentId !== node.id) continue;
      const ct = child.transform;
      const off: Vec3 = [
        ct.pivot[0] - pivot[0] + ct.position[0],
        ct.pivot[1] - pivot[1] + ct.position[1],
        ct.pivot[2] - pivot[2] + ct.position[2],
      ];
      const moved = decomposeAffine(affineMul(bake, trsAffine(off, ct.rotation, ct.scale)));
      ct.position = cleanVec([
        moved.translation[0] - (ct.pivot[0] - pivot[0]),
        moved.translation[1] - (ct.pivot[1] - pivot[1]),
        moved.translation[2] - (ct.pivot[2] - pivot[2]),
      ]);
      ct.rotation = cleanVec(moved.rotation);
      ct.scale = cleanVec(moved.scale);
    }

    node.transform = {
      ...node.transform,
      position: kind === "location" || kind === "all" ? [0, 0, 0] : tr.position,
      rotation: kind === "rotation" || kind === "all" ? [0, 0, 0] : tr.rotation,
      scale: kind === "scale" || kind === "all" ? [1, 1, 1] : tr.scale,
    };
    result.applied += 1;
  }
  return result;
}

// ---------------------------------------------------------------------------
// Set Origin
// ---------------------------------------------------------------------------

export type SetOriginKind = "geometry" | "bottom" | "geometryToOrigin";

export const SET_ORIGIN_LABELS: Record<SetOriginKind, string> = {
  geometry: "Origin to Geometry",
  bottom: "Origin to Bottom Center",
  geometryToOrigin: "Geometry to Origin",
};

export interface Bounds3 {
  min: Vec3;
  max: Vec3;
}

/** Bounding box of a node's geometry in mesh pixel coordinates (null when it has none). */
export function nodeGeometryBounds(node: ModelNode): Bounds3 | null {
  const points: Vec3[] = [];
  if (node.kind === "cuboid" && node.cuboid) {
    const inf = node.cuboid.inflate || 0;
    const { from, to } = node.cuboid;
    points.push([from[0] - inf, from[1] - inf, from[2] - inf], [to[0] + inf, to[1] + inf, to[2] + inf]);
  } else if (node.kind === "mesh" && node.mesh) {
    const used = new Set<number>();
    for (const f of node.mesh.faces) for (const v of f.verts) used.add(v);
    for (const [a, b] of node.mesh.edges ?? []) (used.add(a), used.add(b));
    const source = used.size > 0 ? [...used].map((i) => node.mesh!.vertices[i]) : node.mesh.vertices;
    for (const v of source) if (v) points.push(v);
  }
  if (points.length === 0) return null;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of points) {
    for (let k = 0; k < 3; k++) {
      if (p[k] < min[k]) min[k] = p[k];
      if (p[k] > max[k]) max[k] = p[k];
    }
  }
  return { min, max };
}

function shiftMesh(mesh: PolyMeshData, delta: Vec3): void {
  mesh.vertices = mesh.vertices.map((v): Vec3 => cleanVec([v[0] + delta[0], v[1] + delta[1], v[2] + delta[2]]));
}

/**
 * Moves the node origin (its pivot) or the geometry relative to it.
 *  - geometry: pivot to the bounding-box center.
 *  - bottom: pivot to the bottom center of the bounding box (min Y, center X / Z).
 *  - geometryToOrigin: the geometry's bounding-box center moves onto the pivot.
 * The first two keep the object visually in place (position is compensated for rotation / scale;
 * vertices do not change). Returns false when the node has no geometry.
 */
export function setNodeOrigin(node: ModelNode, kind: SetOriginKind): boolean {
  const b = nodeGeometryBounds(node);
  if (!b || node.locked) return false;
  const center: Vec3 = [
    (b.min[0] + b.max[0]) / 2,
    (b.min[1] + b.max[1]) / 2,
    (b.min[2] + b.max[2]) / 2,
  ];
  const tr = node.transform;
  if (kind === "geometryToOrigin") {
    const delta: Vec3 = [tr.pivot[0] - center[0], tr.pivot[1] - center[1], tr.pivot[2] - center[2]];
    if (node.kind === "cuboid" && node.cuboid) {
      node.cuboid.from = cleanVec([
        node.cuboid.from[0] + delta[0],
        node.cuboid.from[1] + delta[1],
        node.cuboid.from[2] + delta[2],
      ]);
      node.cuboid.to = cleanVec([node.cuboid.to[0] + delta[0], node.cuboid.to[1] + delta[1], node.cuboid.to[2] + delta[2]]);
    } else if (node.mesh) {
      shiftMesh(node.mesh, delta);
    }
    return true;
  }
  const target: Vec3 = kind === "bottom" ? [center[0], b.min[1], center[2]] : center;
  const d: Vec3 = [target[0] - tr.pivot[0], target[1] - tr.pivot[1], target[2] - tr.pivot[2]];
  const moved = mat3Apply(mat3Mul(rotationMatrix(tr.rotation), scaleMatrix(tr.scale)), d);
  node.transform = {
    ...tr,
    pivot: cleanVec(target),
    position: cleanVec([tr.position[0] + moved[0] - d[0], tr.position[1] + moved[1] - d[1], tr.position[2] + moved[2] - d[2]]),
  };
  return true;
}

/** Runs `setNodeOrigin` over several nodes; returns how many changed. */
export function setOriginForNodes(nodes: ModelNode[], ids: ReadonlyArray<string>, kind: SetOriginKind): number {
  let count = 0;
  for (const id of ids) {
    const node = nodes.find((n) => n.id === id);
    if (node && setNodeOrigin(node, kind)) count += 1;
  }
  return count;
}

// ---------------------------------------------------------------------------
// Local View
// ---------------------------------------------------------------------------

/**
 * Nodes Local View hides: everything except the selected nodes and their ancestors (a hidden
 * parent would hide its selected child in the scene graph, so ancestors stay shown).
 */
export function localViewHiddenIds(
  nodes: ReadonlyArray<Pick<ModelNode, "id" | "parentId">>,
  selectedIds: ReadonlyArray<string>
): Set<string> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const keep = new Set<string>();
  for (const id of selectedIds) {
    let cur = byId.get(id);
    let guard = 0;
    while (cur && !keep.has(cur.id) && guard++ < 10000) {
      keep.add(cur.id);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
  }
  const hidden = new Set<string>();
  for (const n of nodes) if (!keep.has(n.id)) hidden.add(n.id);
  return hidden;
}
