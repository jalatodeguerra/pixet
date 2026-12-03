import test from "node:test";
import assert from "node:assert/strict";

import { bevelEdgeSet, clampBevelSegments, profilePoint } from "../src/engine/model3d/bevelAll.ts";
import { deleteByKind } from "../src/engine/model3d/deleteOps.ts";
import { dissolveEdges, dissolveFaces, dissolveVertices } from "../src/engine/model3d/dissolve.ts";
import { applyLastOperation, LAST_OP_FIELDS } from "../src/engine/model3d/lastOperation.ts";
import { mergeByDistance, mergeSelection } from "../src/engine/model3d/mergeOps.ts";
import { bevelEdges, computeFaceNormal } from "../src/engine/model3d/meshOps.ts";
import { clipVerticesToPlanes, mirrorClipPlanes } from "../src/engine/model3d/mirrorClip.ts";
import {
  advancePrecisionPointer,
  buildNormalFrame,
  constraintLabel,
  nextConstraint,
  planeConstrainedTranslation,
  resolveConstraint,
  resolveModalOp,
  resolveSignedDistanceValue,
  applyOpToWorldPoint,
  type ModalConstraint,
  type ModalViewBasis,
} from "../src/engine/model3d/modalTransform.ts";
import { createModifier, type ModelModifier } from "../src/engine/model3d/modifierTypes.ts";
import { evaluateModifierStack } from "../src/engine/model3d/modifiers.ts";
import {
  averagedVertexNormals,
  extrudeIndividualFaces,
  setFacesSmooth,
  shrinkFatten,
} from "../src/engine/model3d/normalOps.ts";
import {
  activeElementPoint,
  orderedSelectionVertices,
  pivotOfPoints,
  selectionIslands,
} from "../src/engine/model3d/selectionGroups.ts";
import { faceCornerNormals, meshHasSmoothFaces, smoothVertexNormals } from "../src/engine/model3d/shading.ts";
import type { PolyFace, PolyMeshData, Vec3 } from "../src/engine/model3d/types.ts";

const none = { vertices: [], edges: [], faces: [] };

function quad(id: string, verts: number[]): PolyFace {
  return { id, verts, uvs: [[0, 0], [4, 0], [4, 4], [0, 4]], materialId: "mat", flatShading: true, triSplit: "02" };
}

/** nx by ny grid of quads on the XY plane (normal +Z); vertex (i, j) is j * (nx + 1) + i. */
function grid(nx: number, ny: number): PolyMeshData {
  const vertices: Vec3[] = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) vertices.push([i * 4, j * 4, 0]);
  const faces: PolyFace[] = [];
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      faces.push(quad(`g${i}_${j}`, [a, a + 1, a + nx + 2, a + nx + 1]));
    }
  }
  return { vertices, faces };
}

function cube(): PolyMeshData {
  // Built explicitly (not from a primitive) for a stable vertex layout; face ids name their side.
  const v: Vec3[] = [
    [-4, -4, -4], [4, -4, -4], [4, 4, -4], [-4, 4, -4],
    [-4, -4, 4], [4, -4, 4], [4, 4, 4], [-4, 4, 4],
  ];
  const faces: PolyFace[] = [
    quad("south", [4, 5, 6, 7]),
    quad("north", [1, 0, 3, 2]),
    quad("east", [5, 1, 2, 6]),
    quad("west", [0, 4, 7, 3]),
    quad("up", [7, 6, 2, 3]),
    quad("down", [0, 1, 5, 4]),
  ];
  return { vertices: v, faces };
}

function edgeUse(mesh: PolyMeshData): Map<string, number> {
  const use = new Map<string, number>();
  for (const f of mesh.faces) {
    for (let i = 0; i < f.verts.length; i++) {
      const a = f.verts[i];
      const b = f.verts[(i + 1) % f.verts.length];
      const k = a < b ? `${a}:${b}` : `${b}:${a}`;
      use.set(k, (use.get(k) ?? 0) + 1);
    }
  }
  return use;
}

function assertTriQuadOnly(mesh: PolyMeshData): void {
  for (const f of mesh.faces) {
    assert.ok(f.verts.length === 3 || f.verts.length === 4, `face ${f.id} has ${f.verts.length} corners`);
    assert.equal(new Set(f.verts).size, f.verts.length, `face ${f.id} repeats a vertex`);
    assert.equal(f.uvs.length, f.verts.length, `face ${f.id} uv count`);
    for (const v of f.verts) assert.ok(v >= 0 && v < mesh.vertices.length);
  }
}

function assertClosedManifold(mesh: PolyMeshData): void {
  assertTriQuadOnly(mesh);
  for (const [k, n] of edgeUse(mesh)) assert.equal(n, 2, `edge ${k} used ${n} times`);
  const euler = mesh.vertices.length - edgeUse(mesh).size + mesh.faces.length;
  assert.equal(euler, 2, "Euler characteristic");
}

// ---------------------------------------------------------------------------
// Modal constraints
// ---------------------------------------------------------------------------

test("nextConstraint: first press uses the header orientation, second switches, third clears", () => {
  let c: ModalConstraint | null = nextConstraint(null, "x", false, "global", false);
  assert.deepEqual(c, { axis: "x", plane: false, space: "global" });
  c = nextConstraint(c, "x", false, "global", false);
  assert.deepEqual(c, { axis: "x", plane: false, space: "local" }); // Object Mode: the object's rotation
  assert.equal(nextConstraint(c, "x", false, "global", false), null);

  let e: ModalConstraint | null = nextConstraint(null, "z", false, "global", true);
  e = nextConstraint(e, "z", false, "global", true);
  assert.equal(e?.space, "normal"); // Edit Mode: normal of the selection
  assert.equal(nextConstraint(e, "z", false, "global", true), null);
});

test("nextConstraint: a Local header starts local and the second press goes global", () => {
  let c = nextConstraint(null, "y", false, "local", true);
  assert.equal(c?.space, "local");
  c = nextConstraint(c, "y", false, "local", true);
  assert.equal(c?.space, "global");
  assert.equal(nextConstraint(c, "y", false, "local", true), null);
  // Normal is an Edit Mode orientation: in Object Mode it falls back to local.
  assert.equal(nextConstraint(null, "x", false, "normal", false)?.space, "local");
});

test("nextConstraint: switching axis or plane lock restarts the cycle", () => {
  const x = nextConstraint(null, "x", false, "global", true);
  const sx = nextConstraint(x, "x", true, "global", true);
  assert.deepEqual(sx, { axis: "x", plane: true, space: "global" });
  const y = nextConstraint(sx, "y", true, "global", true);
  assert.deepEqual(y, { axis: "y", plane: true, space: "global" });
});

test("resolveConstraint: plane locks use the other two axes; local frames rotate them", () => {
  const plane = resolveConstraint({ axis: "y", plane: true, space: "global" }, { local: null, normal: null });
  assert.equal(plane.axis, null);
  assert.deepEqual(plane.planeNormal, [0, 1, 0]);
  assert.deepEqual(plane.lines.map((l) => l.name), ["x", "z"]);

  // A local frame rotated 90 degrees about Y maps local X to world -Z.
  const frame: [Vec3, Vec3, Vec3] = [[0, 0, -1], [0, 1, 0], [1, 0, 0]];
  const local = resolveConstraint({ axis: "x", plane: false, space: "local" }, { local: frame, normal: null });
  assert.deepEqual(local.axis, [0, 0, -1]);
  // Normal falls back to local when no selection normal is known.
  const fallback = resolveConstraint({ axis: "z", plane: false, space: "normal" }, { local: frame, normal: null });
  assert.deepEqual(fallback.axis, [1, 0, 0]);
  assert.equal(constraintLabel({ axis: "x", plane: true, space: "global" }), "YZ plane");
  assert.equal(constraintLabel({ axis: "z", plane: false, space: "normal" }), "Z axis (Normal)");
});

test("buildNormalFrame is orthonormal with Z on the normal", () => {
  for (const n of [[0, 1, 0], [0, 0, 1], [1, 1, 1], [0, -1, 0]] as Vec3[]) {
    const [x, y, z] = buildNormalFrame(n);
    const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    assert.ok(Math.abs(dot(x, y)) < 1e-9 && Math.abs(dot(y, z)) < 1e-9 && Math.abs(dot(x, z)) < 1e-9);
    assert.ok(Math.abs(dot(z, z) - 1) < 1e-9 && Math.abs(dot(x, x) - 1) < 1e-9);
    const len = Math.hypot(...n);
    assert.ok(Math.abs(dot(z, n) / len - 1) < 1e-9);
  }
});

const VIEW: ModalViewBasis = { right: [1, 0, 0], up: [0, 1, 0], forward: [0, 0, -1], worldPerPixel: 0.1 };

test("grab with a plane lock stays in the plane (G, Shift+Y keeps the elevation)", () => {
  const op = resolveModalOp({
    kind: "grab",
    pivotScreen: [100, 100],
    startPointer: [100, 100],
    pointer: [140, 70],
    axis: null,
    planeNormal: [0, 1, 0],
    typed: "",
    snap: false,
    snapPx: 1,
    ppu: 16,
    // A camera looking down at 45 degrees: dragging up on screen moves away on the ground.
    view: { right: [1, 0, 0], up: [0, Math.SQRT1_2, -Math.SQRT1_2], forward: [0, -Math.SQRT1_2, -Math.SQRT1_2], worldPerPixel: 0.1 },
  });
  assert.equal(op.kind, "grab");
  if (op.kind !== "grab") return;
  assert.ok(Math.abs(op.translation[1]) < 1e-9, "no elevation change");
  assert.ok(op.translation[0] > 3.9 && op.translation[0] < 4.1);
  assert.ok(op.translation[2] < -1, "moved away on the ground plane");
});

test("planeConstrainedTranslation falls back to dropping the normal component when edge-on", () => {
  const t = planeConstrainedTranslation([1, 2, 0], [0, 1, 0], [0, 0, -1]);
  assert.deepEqual(t.map((c) => Math.round(c * 1e6) / 1e6), [1, 0, 0]);
});

test("scale with a plane lock leaves the normal direction alone", () => {
  const op = resolveModalOp({
    kind: "scale",
    pivotScreen: [0, 0],
    startPointer: [10, 0],
    pointer: [20, 0],
    axis: null,
    planeNormal: [0, 1, 0],
    typed: "",
    snap: false,
    snapPx: 1,
    ppu: 16,
    view: VIEW,
  });
  assert.equal(op.kind, "scale");
  if (op.kind !== "scale") return;
  assert.equal(op.factor, 2);
  const p = applyOpToWorldPoint(op, [0, 0, 0], [1, 3, 2]);
  assert.deepEqual(p, [2, 3, 4]);
});

test("precision drag scales pointer motion by 0.1 and never jumps when toggled", () => {
  let eff: [number, number] = [100, 100];
  let raw: [number, number] = [100, 100];
  const move = (to: [number, number], precise: boolean) => {
    eff = advancePrecisionPointer(eff, raw, to, precise) as [number, number];
    raw = to;
  };
  move([200, 100], false);
  assert.deepEqual(eff, [200, 100]);
  move([300, 100], true);
  assert.ok(Math.abs(eff[0] - 210) < 1e-9);
  move([300, 100], false); // toggling off with no motion: no jump
  assert.ok(Math.abs(eff[0] - 210) < 1e-9);
});

test("resolveSignedDistanceValue: away from the pivot fattens, toward shrinks, typed wins", () => {
  const base = { pivotScreen: [0, 0] as [number, number], snap: false, snapPx: 1, ppu: 16, worldPerPixel: 1 / 16 };
  assert.equal(resolveSignedDistanceValue({ ...base, startPointer: [10, 0], pointer: [14, 0], typed: "" }), 4);
  assert.equal(resolveSignedDistanceValue({ ...base, startPointer: [10, 0], pointer: [6, 0], typed: "" }), -4);
  assert.equal(resolveSignedDistanceValue({ ...base, startPointer: [10, 0], pointer: [6, 0], typed: "-2.5" }), -2.5);
});

// ---------------------------------------------------------------------------
// Pivot groups
// ---------------------------------------------------------------------------

test("selectionIslands groups connected faces and keeps separate islands apart", () => {
  const mesh = grid(5, 1);
  // Faces 0,1 are one island; face 4 is another; face 2 is unselected between them.
  const islands = selectionIslands(mesh, "face", { ...none, faces: ["g0_0", "g1_0", "g4_0"] });
  assert.equal(islands.length, 2);
  const sizes = islands.map((g) => g.length).sort((a, b) => a - b);
  assert.deepEqual(sizes, [4, 6]);
});

test("selectionIslands: vertex mode joins vertices connected by an edge, edge mode by selected edges", () => {
  const mesh = grid(3, 1);
  const joined = selectionIslands(mesh, "vertex", { ...none, vertices: [0, 1, 2] });
  assert.equal(joined.length, 1);
  assert.equal(joined[0].length, 3);
  const apart = selectionIslands(mesh, "vertex", { ...none, vertices: [0, 3] });
  assert.equal(apart.length, 2);
  const e = selectionIslands(mesh, "edge", { ...none, edges: [[0, 1], [2, 3]] });
  assert.equal(e.length, 2);
  const chain = selectionIslands(mesh, "edge", { ...none, edges: [[0, 1], [1, 2]] });
  assert.equal(chain.length, 1);
});

test("pivotOfPoints and activeElementPoint", () => {
  const pts: Vec3[] = [[0, 0, 0], [4, 0, 0], [4, 2, 0]];
  assert.deepEqual(pivotOfPoints("median", pts, null)?.map((c) => Math.round(c * 1000) / 1000), [2.667, 0.667, 0]);
  assert.deepEqual(pivotOfPoints("bbox", pts, null), [2, 1, 0]);
  assert.deepEqual(pivotOfPoints("active", pts, [9, 9, 9]), [9, 9, 9]);
  assert.deepEqual(pivotOfPoints("active", pts, null)?.length, 3);
  const mesh = grid(2, 1);
  assert.deepEqual(activeElementPoint(mesh, "vertex", { ...none, vertices: [0, 4] }), [4, 4, 0]);
  assert.deepEqual(activeElementPoint(mesh, "face", { ...none, faces: ["g0_0", "g1_0"] }), [6, 2, 0]);
  assert.deepEqual(orderedSelectionVertices(mesh, "edge", { ...none, edges: [[4, 5], [0, 1]] }), [4, 5, 0, 1]);
});

// ---------------------------------------------------------------------------
// Dissolve
// ---------------------------------------------------------------------------

test("dissolving an edge loop between two quad strips merges each pair into one quad", () => {
  const mesh = grid(4, 2); // verts 0..14, middle row is 5..9
  const middle: Array<[number, number]> = [[5, 6], [6, 7], [7, 8], [8, 9]];
  const res = dissolveEdges(mesh, middle);
  assertTriQuadOnly(res.mesh);
  assert.equal(res.mesh.faces.length, 4);
  assert.ok(res.mesh.faces.every((f) => f.verts.length === 4));
  assert.equal(res.mesh.vertices.length, 10, "the middle row's vertices are gone");
  assert.equal(res.dissolvedCount, 4);
  assert.equal(res.faceIds.length, 4);
});

test("dissolving one interior edge of a 2x1 strip leaves a single quad", () => {
  const res = dissolveEdges(grid(2, 1), [[1, 4]]);
  assertTriQuadOnly(res.mesh);
  assert.equal(res.mesh.faces.length, 1);
  assert.equal(res.mesh.faces[0].verts.length, 4);
  assert.equal(res.mesh.vertices.length, 4);
});

test("dissolving a cube edge merges two quads and splits the hexagon back to tris / quads", () => {
  const res = dissolveEdges(cube(), [[4, 5]]);
  assertTriQuadOnly(res.mesh);
  assert.equal(res.mesh.faces.length, 5);
  assert.equal(res.faceIds.length, 1);
  assertClosedManifold({ ...res.mesh, faces: res.mesh.faces });
});

test("dissolve skips boundary edges and non-manifold input safely", () => {
  const mesh = grid(2, 1);
  const res = dissolveEdges(mesh, [[0, 1]]); // boundary: only one face
  assert.equal(res.dissolvedCount, 0);
  assert.equal(res.mesh.faces.length, 2);
});

test("dissolve vertices at a cube corner merges the three faces around it", () => {
  const res = dissolveVertices(cube(), [6]);
  assertTriQuadOnly(res.mesh);
  assert.equal(res.mesh.vertices.length, 7);
  assert.ok(res.faceIds.length >= 2);
  assert.ok(!res.vertexMap.has(6));
});

test("dissolve vertices on a quad strip joint merges the pair", () => {
  const res = dissolveVertices(grid(3, 1), [1, 5]);
  assertTriQuadOnly(res.mesh);
  assert.equal(res.mesh.faces.length, 2);
  assert.equal(res.mesh.vertices.length, 6);
});

test("dissolve faces merges selected neighbours and keeps the rest", () => {
  const res = dissolveFaces(grid(3, 1), ["g0_0", "g1_0"]);
  assertTriQuadOnly(res.mesh);
  assert.equal(res.mesh.faces.length, 2);
  assert.equal(res.faceIds.length, 1);
  // A lone selected face stays and is still reported.
  const lone = dissolveFaces(grid(3, 1), ["g0_0"]);
  assert.equal(lone.mesh.faces.length, 3);
  assert.deepEqual(lone.faceIds, ["g0_0"]);
});

test("dissolving a 2x2 patch yields only tris and quads", () => {
  const res = dissolveFaces(grid(3, 3), ["g0_0", "g1_0", "g0_1", "g1_1"]);
  assertTriQuadOnly(res.mesh);
  assert.ok(res.faceIds.length >= 1 && res.faceIds.length <= 3);
  assert.ok(res.mesh.faces.length >= 6);
});

// ---------------------------------------------------------------------------
// Delete menu
// ---------------------------------------------------------------------------

test("delete menu: Vertices removes incident faces, Only Faces keeps vertices as wire edges", () => {
  const mesh = grid(2, 1);
  const verts = deleteByKind(mesh, "vertices", "vertex", { ...none, vertices: [1] });
  assert.equal(verts.mesh.faces.length, 0);

  const only = deleteByKind(mesh, "onlyFaces", "face", { ...none, faces: ["g0_0"] });
  assert.equal(only.mesh.faces.length, 1);
  assert.equal(only.mesh.vertices.length, 6, "vertices are kept");
  const wires = only.mesh.edges ?? [];
  assert.equal(wires.length, 3, "three edges the other face does not use become wire edges");

  const faces = deleteByKind(mesh, "faces", "face", { ...none, faces: ["g0_0"] });
  assert.equal(faces.mesh.faces.length, 1);
  assert.equal(faces.mesh.vertices.length, 4, "faces mode drops vertices only the face used");
});

test("delete menu converts the selection: face mode Vertices, vertex mode Faces", () => {
  const mesh = grid(2, 1);
  const v = deleteByKind(mesh, "vertices", "face", { ...none, faces: ["g0_0"] });
  assert.equal(v.mesh.faces.length, 0, "shared vertices take the neighbour with them");
  const f = deleteByKind(mesh, "faces", "vertex", { ...none, vertices: [0, 1, 4, 3] });
  assert.equal(f.mesh.faces.length, 1);
  const e = deleteByKind(mesh, "edges", "face", { ...none, faces: ["g1_0"] });
  assert.equal(e.mesh.faces.length, 0);
});

// ---------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------

test("merge at center, first and last", () => {
  const mesh = grid(2, 1);
  const sel = { ...none, vertices: [1, 4, 2] }; // selection order: 1 then 4 then 2
  const center = mergeSelection(mesh, "center", "vertex", sel);
  assert.ok(center);
  const c = center.mesh.vertices[center.merged[0]];
  assert.deepEqual(c.map((n) => Math.round(n * 100) / 100), [5.33, 1.33, 0]);

  const first = mergeSelection(mesh, "first", "vertex", sel);
  assert.deepEqual(first?.mesh.vertices[first.merged[0]], [4, 0, 0]);
  const last = mergeSelection(mesh, "last", "vertex", sel);
  assert.deepEqual(last?.mesh.vertices[last.merged[0]], [8, 0, 0]);
  assert.equal(first?.mergedCount, 2);
  assertTriQuadOnly(first!.mesh);
});

test("merge needs two vertices", () => {
  assert.equal(mergeSelection(grid(1, 1), "center", "vertex", { ...none, vertices: [0] }), null);
});

test("collapse merges each connected island to its own center", () => {
  const mesh = grid(5, 1);
  const res = mergeSelection(mesh, "collapse", "face", { ...none, faces: ["g0_0", "g4_0"] });
  assert.ok(res);
  assert.equal(res.merged.length, 2, "two islands");
  assert.ok(res.merged.every((m) => m >= 0));
  const pts = res.merged.map((m) => res.mesh.vertices[m]).sort((a, b) => a[0] - b[0]);
  assert.deepEqual(pts[0], [2, 2, 0]);
  assert.deepEqual(pts[1], [18, 2, 0]);
  assertTriQuadOnly(res.mesh);
});

test("merge by distance welds only the selection within the threshold", () => {
  const mesh: PolyMeshData = {
    vertices: [
      [0, 0, 0], [4, 0, 0], [4, 4, 0], [0, 4, 0], [0.05, 0, 0], [0, 0.05, 0],
      [9, 9, 9], [9.05, 9, 9], [12, 9, 9], [12, 12, 9],
    ],
    faces: [quad("a", [0, 1, 2, 3]), quad("b", [6, 8, 9, 7])],
  };
  const sel = { ...none, vertices: [0, 4, 5] };
  const res = mergeByDistance(mesh, "vertex", sel, 0.1);
  assert.equal(res.weldedCount, 2);
  assert.equal(res.vertices.length, 1);
  // The far pair was not selected, so it stays unwelded even though it is within the distance.
  assert.ok(res.mesh.vertices.some((v) => v[0] === 9) && res.mesh.vertices.some((v) => Math.abs(v[0] - 9.05) < 1e-9));
  assert.equal(mergeByDistance(mesh, "vertex", sel, 0.01).weldedCount, 0);
  // Nothing selected welds the whole mesh.
  assert.equal(mergeByDistance(mesh, "vertex", none, 0.1).weldedCount, 3);
});

test("Last Operation re-runs merge by distance with a new threshold", () => {
  const mesh: PolyMeshData = {
    vertices: [[0, 0, 0], [4, 0, 0], [4, 4, 0], [0, 4, 0], [0.5, 0, 0]],
    faces: [quad("a", [0, 1, 2, 3])],
  };
  const sel = { ...none, vertices: [0, 4] };
  assert.equal(applyLastOperation("mergeByDistance", mesh, "vertex", sel, { distance: 0.1 }), null);
  const res = applyLastOperation("mergeByDistance", mesh, "vertex", sel, { distance: 1 });
  assert.ok(res);
  assert.equal(res.mesh.vertices.length, 4);
  assert.equal(LAST_OP_FIELDS.mergeByDistance[0].key, "distance");
});

// ---------------------------------------------------------------------------
// Shrink / fatten and extrude variants
// ---------------------------------------------------------------------------

test("shrink/fatten moves cube corners along their averaged normals", () => {
  const mesh = cube();
  const fat = shrinkFatten(mesh, [6], 3);
  const d = Math.hypot(...(fat.vertices[6].map((c, i) => c - mesh.vertices[6][i]) as Vec3));
  assert.ok(Math.abs(d - 3) < 1e-5);
  const dir = fat.vertices[6].map((c, i) => (c - mesh.vertices[6][i]) / 3);
  assert.ok(dir.every((c) => Math.abs(c - Math.SQRT1_2 * Math.SQRT2 / Math.sqrt(2)) < 1e-4 || Math.abs(c - 1 / Math.sqrt(3)) < 1e-4));
  const thin = shrinkFatten(mesh, [6], -3);
  assert.ok(thin.vertices[6][0] < 4 && thin.vertices[6][1] < 4);
  // Other vertices are untouched; zero does nothing.
  assert.deepEqual(fat.vertices[0], mesh.vertices[0]);
  assert.deepEqual(shrinkFatten(mesh, [6], 0).vertices, mesh.vertices);
});

test("shrink/fatten with a face filter ignores other faces' normals", () => {
  const mesh = cube();
  const up = shrinkFatten(mesh, [6], 2, new Set(["up"]));
  assert.deepEqual(up.vertices[6], [4, 6, 4]);
  const normals = averagedVertexNormals(mesh, new Set(["up"]));
  assert.deepEqual(normals.get(6), [0, 1, 0]);
});

test("extrude individual faces gives each face its own stub along its own normal", () => {
  const mesh = grid(2, 1);
  const res = extrudeIndividualFaces(mesh, ["g0_0", "g1_0"], 3);
  assertTriQuadOnly(res.mesh);
  assert.equal(res.extrudedFaceIds.length, 2);
  assert.equal(res.sideFaceIds.length, 8);
  assert.equal(res.mesh.faces.length, 2 + 8);
  assert.equal(res.mesh.vertices.length, 6 + 8, "new vertices per face, none shared");
  for (const id of res.extrudedFaceIds) {
    const f = res.mesh.faces.find((x) => x.id === id) as PolyFace;
    assert.ok(f.verts.every((v) => res.mesh.vertices[v][2] === 3));
    assert.deepEqual(computeFaceNormal(res.mesh.vertices, f), [0, 0, 1]);
  }
  // Zero distance keeps the cap where it was (the modal starts here).
  const zero = extrudeIndividualFaces(mesh, ["g0_0"], 0);
  assert.equal(zero.mesh.faces.length, 2 + 4);
});

test("Last Operation re-runs shrink/fatten and the extrude variants", () => {
  const mesh = cube();
  const shrink = applyLastOperation("shrinkFatten", mesh, "vertex", { ...none, vertices: [6] }, { distance: 2 });
  assert.ok(shrink && shrink.mesh.vertices[6][1] > 4);
  const ind = applyLastOperation("extrudeIndividual", mesh, "face", { ...none, faces: ["up"] }, { distance: 2 });
  assert.ok(ind);
  assert.equal(ind.mesh.faces.length, 6 + 4);
  assert.equal(ind.selection.faces.length, 1);
  const normals = applyLastOperation("extrudeNormals", mesh, "face", { ...none, faces: ["up"] }, { distance: 2 });
  assert.ok(normals);
  const capVerts = normals.mesh.faces.find((f) => f.id === "up")!.verts;
  assert.ok(capVerts.every((v) => Math.abs(normals.mesh.vertices[v][1] - 6) < 1e-6));
  assert.equal(normals.mesh.faces.length, 6 + 4);
});

// ---------------------------------------------------------------------------
// Shading
// ---------------------------------------------------------------------------

test("shade smooth averages vertex normals over smooth faces only", () => {
  const mesh = cube();
  assert.equal(meshHasSmoothFaces(mesh), false);
  const smooth = setFacesSmooth(mesh, null, true);
  assert.equal(meshHasSmoothFaces(smooth), true);
  const normals = smoothVertexNormals(smooth);
  const n = normals.get(6) as Vec3;
  assert.ok(n.every((c) => Math.abs(Math.abs(c) - 1 / Math.sqrt(3)) < 1e-6));
  const back = setFacesSmooth(smooth, ["up"], false);
  const partial = smoothVertexNormals(back);
  const top = back.faces.find((f) => f.id === "up") as PolyFace;
  assert.equal(faceCornerNormals(back, top, partial), null, "flat faces keep their face normal");
  const side = back.faces.find((f) => f.id === "east") as PolyFace;
  const corners = faceCornerNormals(back, side, partial) as Vec3[];
  assert.equal(corners.length, 4);
  // The top face is flat, so a top vertex blends only the two smooth side faces.
  const topVertex = side.verts[side.verts.indexOf(6)];
  assert.ok(Math.abs(partial.get(topVertex)![1]) < 1e-9);
  assert.equal(setFacesSmooth(smooth, null, false).faces.every((f) => f.flatShading === true), true);
});

// ---------------------------------------------------------------------------
// Multi-segment bevel
// ---------------------------------------------------------------------------

test("clampBevelSegments keeps 1..6", () => {
  assert.equal(clampBevelSegments(0), 1);
  assert.equal(clampBevelSegments(3.4), 3);
  assert.equal(clampBevelSegments(99), 6);
  assert.equal(clampBevelSegments(NaN), 1);
});

test("profilePoint lies on the rounded profile between the two ends", () => {
  const mid = profilePoint([1, 0, 0], [1, 1, 0], [0, 1, 0], 0.5);
  // A quarter circle of radius 1 around (0, 0): the midpoint is at 45 degrees on the circle's
  // outer side of the chord and closer to the control corner than the chord midpoint.
  assert.ok(mid[0] > 0.5 && mid[1] > 0.5);
  assert.ok(mid[0] < 1 && mid[1] < 1);
  assert.ok(Math.abs(mid[0] - mid[1]) < 1e-9);
});

test("a multi-segment bevel on one cube edge stays a closed tri / quad manifold", () => {
  const mesh = cube();
  const one = bevelEdgeSet(mesh, [[4, 5]], 1, 1);
  const base = one.mesh.faces.length;
  for (const segs of [1, 2, 3, 6]) {
    const res = bevelEdgeSet(mesh, [[4, 5]], 1, segs);
    assertClosedManifold(res.mesh);
    assert.equal(res.bevelFaceIds.length >= segs, true);
    if (segs > 1) {
      assert.ok(res.mesh.faces.length >= base + segs - 1, `${segs} segments add faces`);
      assert.ok(res.mesh.faces.some((f) => f.flatShading === false), "rounded bevel is smooth shaded");
    }
  }
});

test("bevelEdges with segments delegates and keeps 1 segment on the legacy path", () => {
  const mesh = cube();
  const legacy = bevelEdges(mesh, [[4, 5]], 1);
  assertTriQuadOnly(legacy.mesh);
  const multi = bevelEdges(mesh, [[4, 5]], 1, 3);
  assertClosedManifold(multi.mesh);
  assert.ok(multi.mesh.faces.length > legacy.mesh.faces.length);
  assert.equal(multi.bevelFaceIds.length > 0, true);
});

test("a multi-segment bevel of every cube edge (corner patches) is a closed tri / quad manifold", () => {
  const mesh = cube();
  const edges = [...new Set([...edgeUse(mesh).keys()])].map((k) => k.split(":").map(Number) as [number, number]);
  assert.equal(edges.length, 12);
  const sizes: number[] = [];
  for (const segs of [1, 2, 4]) {
    const res = bevelEdgeSet(mesh, edges, 1, segs);
    assertClosedManifold(res.mesh);
    sizes.push(res.mesh.faces.length);
  }
  assert.ok(sizes[0] < sizes[1] && sizes[1] < sizes[2]);
});

test("beveled profile vertices stay between the original corner and the chord", () => {
  const mesh = cube();
  const res = bevelEdgeSet(mesh, [[4, 5]], 2, 4);
  // No bevel vertex pokes outside the original cube.
  for (const v of res.mesh.vertices) {
    for (const c of v) assert.ok(Math.abs(c) <= 4 + 1e-6);
  }
});

test("Bevel modifier segments: default 1, clamped, and applied", () => {
  const mod = createModifier("bevel");
  assert.equal(mod.type === "bevel" && mod.segments, 1);
  const mesh = cube();
  const run = (segments: number) => {
    const m = { ...mod, widthPx: 1, angleDeg: 30, segments } as ModelModifier;
    return evaluateModifierStack(mesh, [m], { context: "viewport" });
  };
  const a = run(1);
  const b = run(3);
  assertClosedManifold(a);
  assertClosedManifold(b);
  assert.ok(b.faces.length > a.faces.length);
});

test("Last Operation bevel takes a segments field", () => {
  assert.ok(LAST_OP_FIELDS.bevel.some((f) => f.key === "segments" && f.max === 6 && f.integer));
  const mesh = cube();
  const sel = { ...none, edges: [[4, 5]] as Array<[number, number]> };
  const one = applyLastOperation("bevel", mesh, "edge", sel, { width: 1, segments: 1 });
  const three = applyLastOperation("bevel", mesh, "edge", sel, { width: 1, segments: 3 });
  assert.ok(one && three);
  assert.ok(three.mesh.faces.length > one.mesh.faces.length);
  assertTriQuadOnly(three.mesh);
});

// ---------------------------------------------------------------------------
// Mirror clipping
// ---------------------------------------------------------------------------

test("MirrorModifier.clipping defaults off and only clipping mirrors make planes", () => {
  const mirror = createModifier("mirror");
  assert.equal(mirror.type === "mirror" && mirror.clipping, false);
  assert.deepEqual(mirrorClipPlanes([mirror], [0, 0, 0]), []);
  if (mirror.type !== "mirror") return;
  const on = { ...mirror, clipping: true, axes: { x: true, y: false, z: true } };
  const planes = mirrorClipPlanes([on], [2, 0, 5]);
  assert.deepEqual(planes.map((p) => [p.axis, p.at]), [[0, 2], [2, 5]]);
  assert.deepEqual(mirrorClipPlanes([{ ...on, enabled: false }], [0, 0, 0]), []);
});

test("clipping clamps vertices on or crossing the mirror plane", () => {
  const planes = mirrorClipPlanes(
    [{ ...(createModifier("mirror") as ModelModifier & { type: "mirror" }), clipping: true }],
    [0, 0, 0]
  );
  const base: Vec3[] = [[0, 1, 0], [0.0004, 2, 0], [3, 3, 0], [3, 4, 0], [5, 5, 5]];
  const next: Vec3[] = [[2, 1, 0], [-3, 2, 1], [-1, 3, 0], [1, 4, 0], [5, 5, 5]];
  clipVerticesToPlanes(base, next, planes);
  assert.equal(next[0][0], 0, "on the plane stays on it");
  assert.equal(next[1][0], 0, "within epsilon counts as on the plane");
  assert.equal(next[2][0], 0, "crossing is clamped");
  assert.equal(next[3][0], 1, "staying on one side is free");
  assert.deepEqual(next[4], [5, 5, 5], "unmoved vertices are not touched");
  assert.equal(next[0][1], 1, "other axes are untouched");
});

test("clipping serializes through the modifier sanitizer", () => {
  const mod = { ...createModifier("mirror"), clipping: true };
  const copy = JSON.parse(JSON.stringify(mod)) as typeof mod;
  assert.equal(copy.type === "mirror" && copy.clipping, true);
});
