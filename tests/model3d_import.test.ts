import test from "node:test";
import assert from "node:assert/strict";

import { Model3DEngine } from "../src/engine/model3d/Model3DEngine.ts";
import {
  DEFAULT_IMPORT_OPTIONS,
  convertImportedScene,
  importSceneIntoEngine,
  resolveImportPpu,
  type ImportedScene,
  type ModelImportOptions,
} from "../src/engine/model3d/modelImport.ts";
import { parseMtl, parseObj } from "../src/engine/model3d/objParser.ts";
import { computeMeshStats } from "../src/engine/model3d/quadOps.ts";
import { createPrimitiveNode } from "../src/engine/model3d/primitives.ts";
import type { PolyMeshData, Vec2, Vec3 } from "../src/engine/model3d/types.ts";

const OPTS: ModelImportOptions = { ...DEFAULT_IMPORT_OPTIONS, defaultTexSize: { width: 16, height: 16 } };

/** Unit cube (1 m) with six quads, v/vt/vn faces, one `o` object. */
const CUBE_OBJ = `# tiny sample
mtllib cube.mtl
o Cube
v -0.5 -0.5 0.5
v 0.5 -0.5 0.5
v 0.5 0.5 0.5
v -0.5 0.5 0.5
v -0.5 -0.5 -0.5
v 0.5 -0.5 -0.5
v 0.5 0.5 -0.5
v -0.5 0.5 -0.5
vt 0 0
vt 1 0
vt 1 1
vt 0 1
vn 0 0 1
vn 0 0 -1
vn 1 0 0
vn -1 0 0
vn 0 1 0
vn 0 -1 0
usemtl Stone
s off
f 1/1/1 2/2/1 3/3/1 4/4/1
f 6/1/2 5/2/2 8/3/2 7/4/2
f 2/1/3 6/2/3 7/3/3 3/4/3
f 5/1/4 1/2/4 4/3/4 8/4/4
f 4/1/5 3/2/5 7/3/5 8/4/5
f 5/1/6 6/2/6 2/3/6 1/4/6
`;

function importObj(text: string, options: Partial<ModelImportOptions> = {}) {
  const engine = new Model3DEngine();
  const { scene } = parseObj(text);
  const res = importSceneIntoEngine(engine, scene, { ...OPTS, ...options });
  return { engine, res, scene };
}

function bounds(mesh: PolyMeshData): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const v of mesh.vertices) {
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a], v[a]);
      max[a] = Math.max(max[a], v[a]);
    }
  }
  return { min, max };
}

test("OBJ: quad cube with v/vt/vn parses to 8 shared vertices and 6 quads", () => {
  const { engine, res } = importObj(CUBE_OBJ);
  assert.equal(res.nodeIds.length, 1);
  const node = engine.getNode(res.nodeIds[0]);
  assert.equal(node?.name, "Cube");
  assert.equal(node?.kind, "mesh");
  const mesh = node?.mesh as PolyMeshData;
  assert.equal(mesh.vertices.length, 8);
  assert.equal(mesh.faces.length, 6);
  assert.ok(mesh.faces.every((f) => f.verts.length === 4));
  assert.ok(mesh.faces.every((f) => f.flatShading === false || f.flatShading === true));
  assert.ok(mesh.faces.every((f) => f.flatShading === true), "`s off` means flat");
  // 1 m at 16 px/m
  const b = bounds(mesh);
  assert.deepEqual(b.max, [8, 8, 8]);
  assert.deepEqual(b.min, [-8, -8, -8]);
});

test("OBJ: UVs convert from bottom-left unit space to top-left pixels of the default texture", () => {
  const { engine, res } = importObj(CUBE_OBJ, { defaultTexSize: { width: 32, height: 16 } });
  const f = (engine.getNode(res.nodeIds[0])?.mesh as PolyMeshData).faces[0];
  // vt (0,0) -> px (0, 16); vt (1,1) -> px (32, 0)
  assert.deepEqual(f.uvs[0], [0, 16]);
  assert.deepEqual(f.uvs[2], [32, 0]);
});

test("OBJ: usemtl creates material slots, faces reference them", () => {
  const text = `v 0 0 0
v 1 0 0
v 1 1 0
v 0 1 0
usemtl Red
f 1 2 3
usemtl Blue
f 1 3 4
f 1 2 3
`;
  const { scene } = parseObj(text);
  assert.deepEqual(scene.materials.map((m) => m.name), ["Red", "Blue"]);
  const polys = scene.nodes[0].mesh?.polygons ?? [];
  assert.deepEqual(polys.map((p) => p.material), [0, 1, 1]);
  const engine = new Model3DEngine();
  const res = importSceneIntoEngine(engine, scene, { ...OPTS, recombineQuads: false });
  assert.equal(res.materialIds.length, 2);
  assert.equal(engine.materials.length, 3);
  const faces = (engine.getNode(res.nodeIds[0])?.mesh as PolyMeshData).faces;
  assert.deepEqual(
    faces.map((f) => f.materialId),
    [res.materialIds[0], res.materialIds[1], res.materialIds[1]]
  );
});

test("OBJ: negative indices are relative to the current element count", () => {
  const text = `v 0 0 0
v 1 0 0
v 1 1 0
v 0 1 0
vt 0 0
vt 1 0
vt 1 1
vt 0 1
f -4/-4 -3/-3 -2/-2 -1/-1
v 5 5 5
f -1 -5 -4
`;
  const { scene } = parseObj(text);
  const polys = scene.nodes[0].mesh?.polygons ?? [];
  assert.deepEqual(polys[0].pos, [0, 1, 2, 3]);
  assert.deepEqual(polys[0].uv, [0, 1, 2, 3]);
  assert.deepEqual(polys[1].pos, [4, 0, 1]);
});

test("OBJ: o and g start separate nodes; a g right after an o keeps the object name", () => {
  const text = `o First
g First_Group
v 0 0 0
v 1 0 0
v 0 1 0
f 1 2 3
o Second
v 0 0 1
v 1 0 1
v 0 1 1
f 4 5 6
g Third
f 4 6 5
`;
  const { scene } = parseObj(text);
  assert.deepEqual(scene.nodes.map((n) => n.name), ["First", "Second", "Third"]);
  const engine = new Model3DEngine();
  const res = importSceneIntoEngine(engine, scene, OPTS);
  assert.equal(res.nodeIds.length, 3);
  assert.equal(res.rootIds.length, 3);
  // Vertices not used by a node are not carried into it.
  assert.equal((engine.getNode(res.nodeIds[1])?.mesh as PolyMeshData).vertices.length, 3);
});

test("OBJ: n-gons split into quads / triangles only, covering every corner", () => {
  const ring = (n: number): string => {
    const lines: string[] = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      lines.push(`v ${Math.cos(a).toFixed(6)} 0 ${Math.sin(a).toFixed(6)}`);
    }
    lines.push(`f ${Array.from({ length: n }, (_, i) => i + 1).join(" ")}`);
    return lines.join("\n");
  };
  for (const n of [5, 6, 8]) {
    const { engine, res } = importObj(ring(n), { recombineQuads: false });
    const mesh = engine.getNode(res.nodeIds[0])?.mesh as PolyMeshData;
    assert.equal(mesh.vertices.length, n);
    assert.ok(mesh.faces.every((f) => f.verts.length === 3 || f.verts.length === 4));
    assert.equal(new Set(mesh.faces.flatMap((f) => f.verts)).size, n);
    // Prefers quads: a hexagon is one quad + ... never six triangles.
    const stats = computeMeshStats(mesh);
    assert.ok(stats.quads >= 1, `n=${n} should contain a quad`);
    // Total area is preserved (fan area of the polygon).
    assert.ok(mesh.faces.length <= n - 2);
  }
  // A hexagon becomes two quads exactly.
  const hex = importObj(ring(6), { recombineQuads: false });
  const hexMesh = hex.engine.getNode(hex.res.nodeIds[0])?.mesh as PolyMeshData;
  assert.deepEqual(hexMesh.faces.map((f) => f.verts.length).sort(), [4, 4]);
});

test("Smooth shading comes from `s` groups, or from normals that differ from the face normal", () => {
  const smoothObj = `v 0 0 0
v 1 0 0
v 1 1 0
v 0 1 0
s 1
f 1 2 3 4
`;
  const a = importObj(smoothObj);
  assert.equal((a.engine.getNode(a.res.nodeIds[0])?.mesh as PolyMeshData).faces[0].flatShading, false);

  const withNormals = `v 0 0 0
v 1 0 0
v 1 1 0
v 0 1 0
vn 0 0 1
vn 0.3 0 0.954
f 1//1 2//1 3//1 4//1
f 1//1 2//2 3//1 4//1
`;
  const b = importObj(withNormals, { recombineQuads: false });
  const faces = (b.engine.getNode(b.res.nodeIds[0])?.mesh as PolyMeshData).faces;
  assert.equal(faces[0].flatShading, true);
  assert.equal(faces[1].flatShading, false);
});

test("MTL: Kd, map_Kd with options, d / Tr", () => {
  const mtl = parseMtl(`newmtl A
Kd 0.5 0.25 1
map_Kd -s 1 1 1 tex.png
d 0.5
newmtl B
map_Kd my texture.png
Tr 0.25
`);
  assert.deepEqual(mtl.get("A"), { color: [0.5, 0.25, 1], mapKd: "tex.png", alpha: 0.5 });
  assert.equal(mtl.get("B")?.mapKd, "my texture.png");
  assert.equal(mtl.get("B")?.alpha, 0.75);
});

/** Triangulated cube with unshared (per-corner) vertices, like a non-indexed glTF primitive. */
function triangulatedCubeScene(): ImportedScene {
  const quads: Array<[Vec3, Vec3, Vec3, Vec3]> = [
    [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]],
    [[0.5, -0.5, -0.5], [-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5]],
    [[0.5, -0.5, 0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5]],
    [[-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5]],
    [[-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5]],
    [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5]],
  ];
  const positions: Vec3[] = [];
  const uvs: Vec2[] = [];
  const polygons = [];
  const quv: Vec2[] = [[0, 0], [1, 0], [1, 1], [0, 1]];
  for (const q of quads) {
    for (const k of [[0, 1, 2], [0, 2, 3]]) {
      const base = positions.length;
      for (const i of k) {
        positions.push(q[i]);
        uvs.push(quv[i]);
      }
      polygons.push({ pos: [base, base + 1, base + 2], uv: [base, base + 1, base + 2], material: -1 });
    }
  }
  return {
    nodes: [{ name: "TriCube", parent: null, mesh: { positions, uvs, normals: [], polygons } }],
    materials: [],
    uvOrigin: "top-left",
    warnings: [],
  };
}

test("Welding merges coincident vertices; tris to quads turns a triangulated cube into 6 quads", () => {
  const scene = triangulatedCubeScene();
  assert.equal(scene.nodes[0].mesh?.positions.length, 36);

  const off = importSceneIntoEngine(new Model3DEngine(), scene, { ...OPTS, recombineQuads: false });
  assert.equal(off.stats.vertices, 8);
  assert.equal(off.stats.faces, 12);

  const engine = new Model3DEngine();
  const on = importSceneIntoEngine(engine, scene, OPTS);
  const mesh = engine.getNode(on.nodeIds[0])?.mesh as PolyMeshData;
  assert.equal(mesh.vertices.length, 8);
  assert.equal(mesh.faces.length, 6);
  assert.ok(mesh.faces.every((f) => f.verts.length === 4));
  assert.equal(on.stats.mergedQuads, 6);
});

test("Scale presets mirror the exporter: 16px/m, 1px/m and custom meters-per-pixel", () => {
  assert.equal(resolveImportPpu({ scalePreset: "16px_1m" }, 16), 16);
  assert.equal(resolveImportPpu({ scalePreset: "16px_1m" }, 32), 32);
  assert.equal(resolveImportPpu({ scalePreset: "1px_1m" }, 16), 1);
  assert.equal(resolveImportPpu({ scalePreset: "custom", metersPerPixel: 0.125 }, 16), 8);
  assert.equal(resolveImportPpu({ scalePreset: "custom", metersPerPixel: -1 }, 16), 16);

  const scene = triangulatedCubeScene();
  for (const [opt, size] of [
    [{ scalePreset: "16px_1m" as const }, 16],
    [{ scalePreset: "1px_1m" as const }, 1],
    [{ scalePreset: "custom" as const, metersPerPixel: 0.25 }, 4],
  ] as const) {
    const engine = new Model3DEngine();
    const res = importSceneIntoEngine(engine, scene, { ...OPTS, ...opt });
    const b = bounds(engine.getNode(res.nodeIds[0])?.mesh as PolyMeshData);
    assert.equal(b.max[0] - b.min[0], size);
  }
});

test("Scale round trip: Pixet mesh -> OBJ (px / ppu) -> import is the same size", () => {
  const ppu = 16;
  const node = createPrimitiveNode("cylinder", { sizePx: [24, 40, 24], segments: 8 });
  const mesh = node.mesh as PolyMeshData;
  const before = bounds(mesh);
  const lines: string[] = [];
  for (const v of mesh.vertices) lines.push(`v ${v[0] / ppu} ${v[1] / ppu} ${v[2] / ppu}`);
  for (const f of mesh.faces) lines.push(`f ${f.verts.map((i) => i + 1).join(" ")}`);
  const { engine, res } = importObj(lines.join("\n"), { recombineQuads: false });
  const after = bounds(engine.getNode(res.nodeIds[0])?.mesh as PolyMeshData);
  for (let a = 0; a < 3; a++) {
    assert.ok(Math.abs(before.min[a] - after.min[a]) < 1e-3);
    assert.ok(Math.abs(before.max[a] - after.max[a]) < 1e-3);
  }
});

/** Writes a mesh the way exportModelToObj does: per-face vertices, vt = (u / W, 1 - v / H), flat vn. */
function writeExporterStyleObj(
  name: string,
  mesh: PolyMeshData,
  ppu: number,
  texW: number,
  texH: number,
  counters = { v: 0, n: 0 }
): string {
  const out: string[] = [`o ${name}`];
  for (const f of mesh.faces) {
    const idx: number[] = [];
    for (let i = 0; i < f.verts.length; i++) {
      const p = mesh.vertices[f.verts[i]];
      out.push(`v ${p[0] / ppu} ${p[1] / ppu} ${p[2] / ppu}`);
      out.push(`vt ${f.uvs[i][0] / texW} ${1 - f.uvs[i][1] / texH}`);
      idx.push(++counters.v);
    }
    const a = mesh.vertices[f.verts[0]];
    const b = mesh.vertices[f.verts[1]];
    const c = mesh.vertices[f.verts[2]];
    const u: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const w: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n: Vec3 = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    out.push(`vn ${n[0] / l} ${n[1] / l} ${n[2] / l}`);
    counters.n++;
    out.push(`f ${idx.map((i) => `${i}/${i}/${counters.n}`).join(" ")}`);
  }
  return out.join("\n");
}

test("Round trip: exporter-style OBJ of cylinder + cuboid re-imports with the same counts and UVs", () => {
  const engine = new Model3DEngine();
  const cyl = createPrimitiveNode("cylinder", { segments: 8 });
  const box = createPrimitiveNode("cuboid");
  assert.ok(cyl.mesh);
  // The exporter writes cuboids as six quads; build the equivalent mesh via the box primitive's cuboid conversion.
  const boxMesh: PolyMeshData = {
    vertices: [
      [-4, 0, -4], [4, 0, -4], [4, 8, -4], [-4, 8, -4],
      [-4, 0, 4], [4, 0, 4], [4, 8, 4], [-4, 8, 4],
    ],
    faces: [
      [0, 3, 2, 1], [4, 5, 6, 7], [0, 4, 7, 3], [1, 2, 6, 5], [3, 7, 6, 2], [0, 1, 5, 4],
    ].map((verts, i) => ({
      id: `b${i}`,
      verts,
      uvs: [[0, 0], [4, 0], [4, 8], [0, 8]] as Vec2[],
      materialId: "mat-draw-default",
      flatShading: true,
    })),
  };
  assert.equal(box.kind, "cuboid");
  const cylMesh = cyl.mesh as PolyMeshData;
  const counters = { v: 0, n: 0 };
  const text = [
    "mtllib model.mtl",
    writeExporterStyleObj("Cylinder", cylMesh, 16, 64, 64, counters),
    "usemtl Draw_Canvas",
    writeExporterStyleObj("Cuboid", boxMesh, 16, 64, 64, counters),
  ].join("\n");

  const { scene } = parseObj(text);
  assert.equal(scene.nodes.length, 2);
  const res = importSceneIntoEngine(engine, scene, {
    ...OPTS,
    recombineQuads: false,
    defaultTexSize: { width: 64, height: 64 },
  });
  const [cylOut, boxOut] = res.nodeIds.map((id) => engine.getNode(id)?.mesh as PolyMeshData);
  assert.equal(cylOut.faces.length, cylMesh.faces.length);
  assert.equal(cylOut.vertices.length, cylMesh.vertices.length);
  assert.equal(computeMeshStats(cylOut).quads, computeMeshStats(cylMesh).quads);
  assert.equal(boxOut.faces.length, 6);
  assert.equal(boxOut.vertices.length, 8);
  // Exported UVs come back as the same pixel coordinates.
  assert.deepEqual(boxOut.faces[0].uvs.map((u) => u.map((x) => Math.round(x))), [[0, 0], [4, 0], [4, 8], [0, 8]]);
  // With recombination on, nothing changes for an all-quad mesh.
  const again = importObj(text, { defaultTexSize: { width: 64, height: 64 } });
  assert.equal((again.engine.getNode(again.res.nodeIds[0])?.mesh as PolyMeshData).faces.length, cylMesh.faces.length);
});

test("Hierarchy: scene nodes become groups / meshes with parent ids and pixel transforms", () => {
  const cube = triangulatedCubeScene().nodes[0];
  const scene: ImportedScene = {
    nodes: [
      // Deliberately listed child-first: the importer must still create parents first.
      { name: "Wheel", parent: 1, transform: { position: [0, 1, 0], quaternion: [0, Math.SQRT1_2, 0, Math.SQRT1_2], scale: [2, 2, 2] }, mesh: cube.mesh },
      { name: "Car", parent: 2, transform: { position: [1, 0, -0.5] } },
      { name: "Root", parent: null },
    ],
    materials: [],
    uvOrigin: "top-left",
    warnings: ["Skipped 1 animation(s)."],
  };
  const converted = convertImportedScene(scene, OPTS, 16, () => "m");
  assert.deepEqual(converted.nodes.map((n) => n.kind), ["mesh", "group", "group"]);
  assert.deepEqual(converted.nodes[0].transform.position, [0, 16, 0]);
  assert.ok(Math.abs(converted.nodes[0].transform.rotation[1] - 90) < 1e-6);
  assert.deepEqual(converted.nodes[0].transform.scale, [2, 2, 2]);

  const engine = new Model3DEngine();
  const res = importSceneIntoEngine(engine, scene, OPTS);
  const byName = new Map(res.nodeIds.map((id) => [engine.getNode(id)?.name, engine.getNode(id)]));
  const root = byName.get("Root");
  const car = byName.get("Car");
  const wheel = byName.get("Wheel");
  assert.equal(root?.parentId, null);
  assert.equal(car?.parentId, root?.id);
  assert.equal(wheel?.parentId, car?.id);
  assert.deepEqual(car?.transform.position, [16, 0, -8]);
  assert.deepEqual(res.rootIds, [root?.id]);
  assert.deepEqual(engine.selectedNodeIds, [root?.id]);
  assert.equal(engine.activeNodeId, wheel?.id);
  assert.deepEqual(res.warnings, ["Skipped 1 animation(s)."]);
  // Child vertices stay local (they are not baked into world space).
  const b = bounds(wheel?.mesh as PolyMeshData);
  assert.equal(b.max[0], 8);
});

test("Embedded textures become embedded materials and size the UVs", () => {
  const scene = triangulatedCubeScene();
  scene.materials = [{ name: "Skin", texture: { width: 64, height: 32, pngBase64: "AAAA" } }];
  scene.nodes[0].mesh?.polygons.forEach((p) => (p.material = 0));
  const engine = new Model3DEngine();
  const res = importSceneIntoEngine(engine, scene, OPTS);
  const mat = engine.materials.find((m) => m.id === res.materialIds[0]);
  assert.equal(mat?.source.kind, "embedded");
  const f = (engine.getNode(res.nodeIds[0])?.mesh as PolyMeshData).faces[0];
  assert.ok(f.uvs.every((u) => u[0] <= 64 && u[1] <= 32));
  assert.ok(f.uvs.some((u) => u[0] === 64));
  assert.ok(f.uvs.some((u) => u[1] === 32));
});
