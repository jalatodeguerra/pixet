import test from "node:test";
import assert from "node:assert/strict";

import { Model3DEngine } from "../src/engine/model3d/Model3DEngine.ts";
import {
  createModifier,
  evaluateModifierStack,
  getEvaluatedMesh,
  sanitizeModifiers,
} from "../src/engine/model3d/modifiers.ts";
import type {
  SpriteExtrudeModifier,
  SpriteShapeModifier,
  SpriteStackModifier,
} from "../src/engine/model3d/modifiers.ts";
import {
  deserializeModel3DScene,
  serializeModel3DScene,
} from "../src/engine/model3d/serialization.ts";
import { createSpriteNode } from "../src/engine/model3d/spriteObject.ts";
import {
  setSpritePixelResolver,
  type SpriteLayerPixels,
  type SpritePixelResolver,
  type SpritePixels,
} from "../src/engine/model3d/spritePixels.ts";
import {
  STUDIO3D_FLAT_MODES,
  migrateStudio3DModeFields,
} from "../src/engine/model3d/studio3dModes.ts";
import type { ModelNode, PolyMeshData, Vec3 } from "../src/engine/model3d/types.ts";

function px(w: number, h: number, alphaAt: (x: number, y: number) => number): SpritePixels {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      rgba[i] = x * 40;
      rgba[i + 1] = y * 40;
      rgba[i + 2] = 128;
      rgba[i + 3] = alphaAt(x, y);
    }
  }
  return { width: w, height: h, rgba };
}

interface FakeState {
  composite: SpritePixels | null;
  layers: SpriteLayerPixels[];
  rev: number;
}

function installResolver(state: FakeState): void {
  const r: SpritePixelResolver = {
    composite: () => state.composite,
    layers: () => state.layers,
    revision: () => String(state.rev),
  };
  setSpritePixelResolver(r);
}

function solid3x3(): SpritePixels {
  return px(3, 3, () => 255);
}

function spriteNode(mods: ReturnType<typeof createModifier>[], w = 3, h = 3): ModelNode {
  return createSpriteNode({ id: "s1", width: w, height: h, modifiers: mods });
}

/** Directed unit-edge pairing on the half-pixel grid: closed + consistently wound manifold. */
function assertWatertight(mesh: PolyMeshData): void {
  const dir = new Map<string, number>();
  const key = (a: Vec3, b: Vec3): string => `${a.join(",")}>${b.join(",")}`;
  const STEP = 0.5;
  for (const f of mesh.faces) {
    for (let i = 0; i < f.verts.length; i++) {
      const a = mesh.vertices[f.verts[i]];
      const b = mesh.vertices[f.verts[(i + 1) % f.verts.length]];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const n = Math.max(1, Math.round(len / STEP));
      for (let s = 0; s < n; s++) {
        const p = a.map((v, k) => Math.round((v + ((b[k] - v) * s) / n) * 1000) / 1000) as Vec3;
        const q = a.map((v, k) => Math.round((v + ((b[k] - v) * (s + 1)) / n) * 1000) / 1000) as Vec3;
        const k = key(p, q);
        dir.set(k, (dir.get(k) ?? 0) + 1);
      }
    }
  }
  for (const [k, c] of dir) {
    assert.equal(c, 1, `edge ${k} used ${c} times in the same direction`);
    const [a, b] = k.split(">");
    assert.equal(dir.get(`${b}>${a}`), 1, `edge ${k} has no opposite`);
  }
}

function faceNormal(mesh: PolyMeshData, fi: number): Vec3 {
  const f = mesh.faces[fi];
  const [a, b, , d] = [0, 1, 2, f.verts.length - 1].map((i) => mesh.vertices[f.verts[i]]);
  const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const e2 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
  return [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
}

test("extrude slab of a solid 3x3 sprite is watertight with run-merged faces", () => {
  installResolver({ composite: solid3x3(), layers: [], rev: 1 });
  const node = spriteNode([createModifier("spriteExtrude")]);
  const mesh = getEvaluatedMesh(node, "export") as PolyMeshData;
  // 3 rows x (front + back) + 4 walls: left/right per row (3+3), top 1, bottom 1 (row-merged)
  assert.equal(mesh.faces.length, 3 + 3 + 3 + 3 + 1 + 1);
  assertWatertight(mesh);
  // front faces point +Z and stay on the card's footprint
  const front = mesh.faces.findIndex((f) => f.id.startsWith("f-"));
  assert.ok(faceNormal(mesh, front)[2] > 0);
  const xs = mesh.vertices.map((v) => v[0]);
  assert.equal(Math.min(...xs), -1.5);
  assert.equal(Math.max(...xs), 1.5);
  const ys = mesh.vertices.map((v) => v[1]);
  assert.equal(Math.min(...ys), 0);
  assert.equal(Math.max(...ys), 3);
  const zs = mesh.vertices.map((v) => v[2]);
  assert.equal(Math.max(...zs) - Math.min(...zs), 4);
});

test("extrude front UVs map exactly to texels; hole creates inner walls", () => {
  const holed = px(3, 3, (x, y) => (x === 1 && y === 1 ? 0 : 255));
  installResolver({ composite: holed, layers: [], rev: 1 });
  const mesh = getEvaluatedMesh(spriteNode([createModifier("spriteExtrude")]), "export") as PolyMeshData;
  assertWatertight(mesh);
  const frontRow1 = mesh.faces.filter((f) => f.id.startsWith("f-1-"));
  assert.equal(frontRow1.length, 2, "row 1 splits into two runs around the hole");
  const left = frontRow1.find((f) => f.id === "f-1-0")!;
  const us = left.uvs.map((u) => u[0]);
  const vs = left.uvs.map((u) => u[1]);
  assert.equal(Math.min(...us), 0);
  assert.equal(Math.max(...us), 1);
  assert.equal(Math.min(...vs), 1);
  assert.equal(Math.max(...vs), 2);
});

test("extrude depth 0 is a single-sided card of opaque runs", () => {
  installResolver({ composite: px(3, 3, (x) => (x === 2 ? 0 : 255)), layers: [], rev: 1 });
  const mod = createModifier("spriteExtrude") as SpriteExtrudeModifier;
  mod.depthPx = 0;
  const mesh = getEvaluatedMesh(spriteNode([mod]), "export") as PolyMeshData;
  assert.equal(mesh.faces.length, 3);
  assert.ok(mesh.faces.every((f) => faceNormal(mesh, mesh.faces.indexOf(f))[2] > 0));
  assert.ok(mesh.vertices.every((v) => v[2] === 0));
});

test("extrude profiles produce varying depths", () => {
  const big = px(9, 9, () => 255);
  installResolver({ composite: big, layers: [], rev: 1 });
  const depthSpan = (profile: SpriteExtrudeModifier["profile"]): number[] => {
    const m = createModifier("spriteExtrude") as SpriteExtrudeModifier;
    m.depthPx = 8;
    m.profile = profile;
    const mesh = getEvaluatedMesh(spriteNode([m], 9, 9), "export") as PolyMeshData;
    return [...new Set(mesh.vertices.map((v) => v[2]))].sort((a, b) => a - b);
  };
  assert.deepEqual(depthSpan("slab"), [-4, 4]);
  const pillow = depthSpan("pillow");
  assert.ok(pillow.length > 2, "pillow has several depth levels");
  const bevel = depthSpan("bevel");
  assert.ok(bevel.length > 2);
  assert.ok(pillow.every((z) => Math.abs(z * 2) % 0.5 === 0), "quantised to half pixels");
  // centre is the thickest
  assert.equal(Math.max(...pillow), 4);
  // heightmap profile reads the resolver height map
  const hm = new Uint8ClampedArray(9 * 9 * 4);
  for (let i = 0; i < 81; i++) {
    const v = i % 9 < 4 ? 255 : 128;
    hm[i * 4] = hm[i * 4 + 1] = hm[i * 4 + 2] = v;
    hm[i * 4 + 3] = 255;
  }
  installResolver({ composite: { ...big, heightRgba: hm }, layers: [], rev: 2 });
  const heights = depthSpan("heightmap");
  assert.ok(heights.includes(4) && heights.includes(2));
});

test("stack: one horizontal slice per layer at increasing heights with per-layer materials", () => {
  const l1: SpriteLayerPixels = { layerId: "L1", ...px(3, 3, () => 255) };
  const l2: SpriteLayerPixels = { layerId: "L2", ...px(3, 3, (x, y) => (y === 1 ? 255 : 0)) };
  installResolver({ composite: null, layers: [l1, l2], rev: 1 });
  const mod = createModifier("spriteStack") as SpriteStackModifier;
  mod.sliceSpacingPx = 2;
  mod.layerMaterials = { L1: "mat-L1", L2: "mat-L2" };
  const mesh = getEvaluatedMesh(spriteNode([mod]), "export") as PolyMeshData;
  assert.equal(mesh.faces.length, 3 + 1);
  const heightsOf = (mat: string): number[] => [
    ...new Set(
      mesh.faces
        .filter((f) => f.materialId === mat)
        .flatMap((f) => f.verts.map((v) => mesh.vertices[v][1]))
    ),
  ];
  assert.deepEqual(heightsOf("mat-L1"), [0]);
  assert.deepEqual(heightsOf("mat-L2"), [2]);
  mesh.faces.forEach((_, i) => assert.ok(faceNormal(mesh, i)[1] > 0));
  assert.equal(mesh.faces.filter((f) => f.materialId === "mat-L2").length, 1);
});

test("shape: sphere wrap maps the sprite across front and back, clipToAlpha drops transparent faces", () => {
  const img = px(8, 8, () => 255);
  installResolver({ composite: img, layers: [], rev: 1 });
  const mod = createModifier("spriteShape") as SpriteShapeModifier;
  mod.shape = "sphere";
  const mesh = getEvaluatedMesh(spriteNode([mod], 8, 8), "export") as PolyMeshData;
  assert.ok(mesh.faces.length > 20);
  assert.ok(mesh.faces.every((f) => f.uvs.every((u) => u[0] >= -1e-6 && u[0] <= 8 + 1e-6 && u[1] >= -1e-6 && u[1] <= 8 + 1e-6)));
  const zs = mesh.vertices.map((v) => v[2]);
  assert.ok(Math.min(...zs) < -3 && Math.max(...zs) > 3, "front and back hemispheres exist");
  // outward normals
  mesh.faces.forEach((f, i) => {
    const c = f.verts.reduce((a, v) => [a[0] + mesh.vertices[v][0], a[1] + mesh.vertices[v][1] - 4, a[2] + mesh.vertices[v][2]], [0, 0, 0]);
    const n = faceNormal(mesh, i);
    assert.ok(n[0] * c[0] + n[1] * c[1] + n[2] * c[2] > -1e-6, `face ${f.id} faces outward`);
  });

  // round silhouette -> clip removes faces whose texel is transparent (the corners)
  const round = px(8, 8, (x, y) => (Math.hypot(x - 3.5, y - 3.5) < 4 ? 255 : 0));
  installResolver({ composite: round, layers: [], rev: 2 });
  const full = getEvaluatedMesh(spriteNode([mod], 8, 8), "export") as PolyMeshData;
  mod.clipToAlpha = true;
  const clipped = getEvaluatedMesh(spriteNode([mod], 8, 8), "export") as PolyMeshData;
  assert.ok(clipped.faces.length > 0 && clipped.faces.length < full.faces.length);
  for (const f of clipped.faces) {
    const cu = f.uvs.reduce((a, u) => a + u[0], 0) / f.uvs.length;
    const cv = f.uvs.reduce((a, u) => a + u[1], 0) / f.uvs.length;
    assert.equal(round.rgba[(Math.floor(Math.min(cv, 7.999)) * 8 + Math.floor(Math.min(cu, 7.999))) * 4 + 3], 255);
  }
});

test("every shape kind generates geometry", () => {
  installResolver({ composite: px(8, 8, () => 255), layers: [], rev: 1 });
  for (const kind of ["card", "triangleCard", "sphere", "ellipsoid", "icosphere", "capsule", "cylinder", "cone", "prism", "pyramid", "wedge"] as const) {
    const mod = createModifier("spriteShape") as SpriteShapeModifier;
    mod.shape = kind;
    const mesh = getEvaluatedMesh(spriteNode([mod], 8, 8), "export") as PolyMeshData;
    assert.ok(mesh.faces.length >= 1, kind);
    assert.ok(mesh.faces.every((f) => f.verts.every((v) => v >= 0 && v < mesh.vertices.length)), kind);
  }
});

test("later modifiers apply after a generator; face cap is respected", () => {
  installResolver({ composite: solid3x3(), layers: [], rev: 1 });
  const mirror = createModifier("mirror");
  const node = spriteNode([createModifier("spriteExtrude"), mirror]);
  const plain = getEvaluatedMesh(spriteNode([createModifier("spriteExtrude")]), "export") as PolyMeshData;
  const mirrored = getEvaluatedMesh(node, "export") as PolyMeshData;
  assert.equal(mirrored.faces.length, plain.faces.length * 2);
  const capped = evaluateModifierStack(node.mesh as PolyMeshData, node.modifiers!, {
    context: "export",
    sprite: {},
    maxFaces: 5,
  });
  assert.equal(capped.faces.length, 1, "over-cap generator is skipped (card kept)");
});

test("cache invalidates when the resolver revision changes", () => {
  const state: FakeState = { composite: px(3, 3, () => 255), layers: [], rev: 1 };
  installResolver(state);
  const node = spriteNode([createModifier("spriteExtrude")]);
  const a = getEvaluatedMesh(node, "viewport");
  assert.equal(getEvaluatedMesh(node, "viewport"), a, "cached while revision is stable");
  state.composite = px(3, 3, (x, y) => (x === 1 && y === 1 ? 0 : 255));
  assert.equal(getEvaluatedMesh(node, "viewport"), a, "stale until the revision moves");
  state.rev = 2;
  const b = getEvaluatedMesh(node, "viewport") as PolyMeshData;
  assert.notEqual(b, a);
  assert.notEqual(b.faces.length, (a as PolyMeshData).faces.length);
});

test("without a resolver sprite nodes fall back to the card", () => {
  setSpritePixelResolver(null);
  const node = spriteNode([createModifier("spriteExtrude")]);
  assert.equal((getEvaluatedMesh(node, "export") as PolyMeshData).faces.length, 1);
});

test("sprite field and sprite modifiers survive a serialization round trip", () => {
  const eng = new Model3DEngine();
  const node = createSpriteNode({
    id: "sp",
    width: 4,
    height: 4,
    source: { layerIds: ["a", "b"], frameIndex: 2 },
    modifiers: [createModifier("spriteStack"), createModifier("spriteShape"), createModifier("spriteExtrude")],
  });
  (node.modifiers![0] as SpriteStackModifier).layerMaterials = { a: "m1" };
  eng.addNode(node);
  const snap = JSON.parse(JSON.stringify(serializeModel3DScene(eng.toSnapshot())));
  const back = deserializeModel3DScene(snap);
  const n = back.nodes.find((x) => x.id === "sp")!;
  assert.deepEqual(n.sprite, { layerIds: ["a", "b"], frameIndex: 2 });
  assert.deepEqual(
    n.modifiers!.map((m) => m.type),
    ["spriteStack", "spriteShape", "spriteExtrude"]
  );
  assert.deepEqual((n.modifiers![0] as SpriteStackModifier).layerMaterials, { a: "m1" });
});

test("old projects without sprite data still load; sanitize clamps sprite params", () => {
  const back = deserializeModel3DScene({
    version: 1,
    nodes: [{ id: "m", kind: "mesh", mesh: { vertices: [], faces: [] } }],
  });
  assert.equal(back.nodes[0].sprite, undefined);
  const [m] = sanitizeModifiers([{ type: "spriteExtrude", depthPx: 999, profile: "nope", alphaThreshold: 0 }]);
  const e = m as SpriteExtrudeModifier;
  assert.equal(e.depthPx, 32);
  assert.equal(e.profile, "slab");
  assert.equal(e.alphaThreshold, 1);
});

test("mode list: extrude and stack are gone; legacy sprite state migrates to Model", () => {
  const ids = STUDIO3D_FLAT_MODES.map((e) => e.id);
  assert.ok(!ids.includes("extrude" as never) && !ids.includes("stack" as never));
  assert.ok(ids.includes("rigPreview") && ids.includes("model"));
  assert.deepEqual(
    migrateStudio3DModeFields({ workspaceKind: "sprite25d", mode: "extruded", subMode: "uv" }),
    { workspaceKind: "lowpoly3d", mode: "extruded", subMode: "uv" }
  );
  assert.deepEqual(
    migrateStudio3DModeFields({ workspaceKind: "sprite25d", mode: "stack", subMode: "model" }).workspaceKind,
    "lowpoly3d"
  );
  assert.equal(
    migrateStudio3DModeFields({ workspaceKind: "sprite25d", mode: "rig", subMode: "model" }).workspaceKind,
    "sprite25d"
  );
});

test("applying all modifiers bakes real geometry and drops the sprite source", async () => {
  const { applyAllModifiers } = await import("../src/engine/model3d/modifiers.ts");
  installResolver({ composite: solid3x3(), layers: [], rev: 1 });
  const baked = applyAllModifiers(spriteNode([createModifier("spriteExtrude")]));
  assert.equal(baked.sprite, undefined);
  assert.equal(baked.modifiers, undefined);
  assert.equal(baked.mesh!.faces.length, 14);
});

// ---------------------------------------------------------------------------
// Sprite Shape wrap
// ---------------------------------------------------------------------------

function wrapMesh(shape: SpriteShapeModifier["shape"], size = 16, tweak?: (m: SpriteShapeModifier) => void): PolyMeshData {
  installResolver({ composite: px(size, size, () => 255), layers: [], rev: Math.random() });
  const mod = createModifier("spriteShape") as SpriteShapeModifier;
  mod.shape = shape;
  tweak?.(mod);
  return getEvaluatedMesh(spriteNode([mod], size, size), "export") as PolyMeshData;
}

function centroid(mesh: PolyMeshData, f: PolyMeshData["faces"][number]): Vec3 {
  const c: Vec3 = [0, 0, 0];
  for (const v of f.verts) for (let k = 0; k < 3; k++) c[k] += mesh.vertices[v][k] / f.verts.length;
  return c;
}

function cylinderSides(mesh: PolyMeshData): PolyMeshData["faces"] {
  return mesh.faces.filter((f) => f.id.startsWith("cyl-side-"));
}

test("wrap: cylinder has no seam smear and u never jumps across the texture", () => {
  for (const segments of [8, 12, 7]) {
    const mesh = wrapMesh("cylinder", 16, (m) => {
      m.segments = segments;
    });
    const sides = cylinderSides(mesh);
    assert.equal(sides.length, segments);
    for (const f of sides) {
      const us = f.uvs.map((u) => u[0]);
      assert.ok(Math.max(...us) - Math.min(...us) <= 8 + 1e-6, `${f.id} spans at most half the texture width`);
    }
    for (const f of mesh.faces) assert.ok(f.uvs.every((u) => u[0] >= -1e-6 && u[0] <= 16 + 1e-6));
  }
});

test("wrap: cylinder front samples the sprite left to right, back is mirrored", () => {
  const mesh = wrapMesh("cylinder");
  const sides = cylinderSides(mesh);
  const front = sides.filter((f) => centroid(mesh, f)[2] > 1e-3);
  const back = sides.filter((f) => centroid(mesh, f)[2] < -1e-3);
  assert.ok(front.length > 0 && back.length > 0);
  const pairs = (faces: typeof sides): Array<[number, number]> =>
    faces.flatMap((f) => f.verts.map((v, i): [number, number] => [mesh.vertices[v][0], f.uvs[i][0]]));
  for (const group of [front, back]) {
    // u grows with x on both sides: from behind that reads as the mirrored sprite
    const p = pairs(group).sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < p.length; i++) assert.ok(p[i][1] >= p[i - 1][1] - 1e-6, "u monotonic in x");
  }
  const fp = pairs(front);
  assert.ok(Math.min(...fp.map((q) => q[1])) < 1.5, "front starts at the left edge");
  assert.ok(Math.max(...fp.map((q) => q[1])) > 14.5, "front ends at the right edge");
  // a front vertex and its mirror vertex behind share u (same x, same y)
  const uAt = new Map<string, number[]>();
  for (const f of sides) {
    f.verts.forEach((v, i) => {
      const [x, y, z] = mesh.vertices[v];
      if (Math.abs(z) < 1e-3) return;
      const key = `${x},${y}`;
      uAt.set(key, [...(uAt.get(key) ?? []), f.uvs[i][0]]);
    });
  }
  let checked = 0;
  for (const us of uAt.values()) {
    if (us.length < 2) continue;
    checked++;
    assert.ok(Math.max(...us) - Math.min(...us) < 1e-4);
  }
  assert.ok(checked > 0);
});

test("wrap: cylinder side u extent is proportional to arc length", () => {
  const mesh = wrapMesh("cylinder", 16, (m) => {
    m.segments = 12;
  });
  const cx = mesh.vertices.reduce((a, v) => a + v[0], 0) / mesh.vertices.length;
  const cz = mesh.vertices.reduce((a, v) => a + v[2], 0) / mesh.vertices.length;
  const ratios: number[] = [];
  for (const f of cylinderSides(mesh)) {
    const angles = f.verts.map((v) => Math.atan2(mesh.vertices[v][0] - cx, mesh.vertices[v][2] - cz));
    let da = Math.max(...angles) - Math.min(...angles);
    if (da > Math.PI) da = 2 * Math.PI - da;
    const r = Math.hypot(mesh.vertices[f.verts[0]][0] - cx, mesh.vertices[f.verts[0]][2] - cz);
    const us = f.uvs.map((u) => u[0]);
    ratios.push((Math.max(...us) - Math.min(...us)) / (da * r));
  }
  const mean = ratios.reduce((a, b) => a + b, 0) / ratios.length;
  for (const r of ratios) assert.ok(Math.abs(r - mean) / mean < 0.02, "uniform u per arc length");
});

test("wrap: cylinder caps sample a single sprite row instead of smearing the picture", () => {
  const mesh = wrapMesh("cylinder");
  const top = mesh.faces.filter((f) => f.id.startsWith("cyl-top-"));
  const bot = mesh.faces.filter((f) => f.id.startsWith("cyl-bot-"));
  assert.ok(top.length > 0 && bot.length > 0);
  for (const f of top) assert.ok(f.uvs.every((u) => Math.abs(u[1] - 0.5) < 1e-6));
  for (const f of bot) assert.ok(f.uvs.every((u) => Math.abs(u[1] - 15.5) < 1e-6));
});

test("wrap: sphere, capsule, cone and icosphere stay inside the texture with small per-face u spans", () => {
  for (const shape of ["sphere", "ellipsoid", "capsule", "cone", "icosphere"] as const) {
    const mesh = wrapMesh(shape);
    for (const f of mesh.faces) {
      const us = f.uvs.map((u) => u[0]);
      assert.ok(Math.min(...us) >= -1e-6 && Math.max(...us) <= 16 + 1e-6, `${shape} ${f.id} in range`);
      // an icosphere triangle on the pole genuinely covers 180 degrees of the wrap
      if (shape !== "icosphere") assert.ok(Math.max(...us) - Math.min(...us) <= 8, `${shape} ${f.id} no seam smear`);
    }
  }
});

test("wrap: boxy shapes project per face; sides spread the sprite over the depth", () => {
  const prism = wrapMesh("prism");
  const front = prism.faces.find((f) => f.id === "prism-front")!;
  const fu = front.uvs.map((u) => u[0]);
  assert.ok(Math.min(...fu) < 0.5 && Math.max(...fu) > 15.5);
  const wedge = wrapMesh("wedge");
  const left = wedge.faces.find((f) => f.id === "wedge-left")!;
  const right = wedge.faces.find((f) => f.id === "wedge-right")!;
  for (const f of [left, right]) {
    const us = f.uvs.map((u) => u[0]);
    assert.ok(Math.max(...us) - Math.min(...us) > 4, `${f.id} not collapsed to one column`);
  }
  // seen from outside the sprite reads left to right on both sides
  const zOf = (mesh: PolyMeshData, f: (typeof left)): number[] => f.verts.map((v) => mesh.vertices[v][2]);
  const slope = (f: typeof left, sign: number): number => {
    const zs = zOf(wedge, f);
    const us = f.uvs.map((u) => u[0]);
    const iMaxZ = zs.indexOf(Math.max(...zs));
    const iMinZ = zs.indexOf(Math.min(...zs));
    return sign * (us[iMaxZ] - us[iMinZ]);
  };
  assert.ok(slope(left, 1) > 0, "-X side: u grows with z");
  assert.ok(slope(right, -1) > 0, "+X side: u grows with -z");
  const pyramid = wrapMesh("pyramid");
  assert.ok(pyramid.faces.every((f) => f.uvs.every((u) => u[0] >= -1e-6 && u[0] <= 16 + 1e-6 && u[1] >= -1e-6 && u[1] <= 16 + 1e-6)));
});

test("wrap: clipToAlpha still drops transparent faces on a sphere", () => {
  const round = px(16, 16, (x, y) => (Math.hypot(x - 7.5, y - 7.5) < 8 ? 255 : 0));
  installResolver({ composite: round, layers: [], rev: 99 });
  const mod = createModifier("spriteShape") as SpriteShapeModifier;
  mod.shape = "sphere";
  const full = getEvaluatedMesh(spriteNode([mod], 16, 16), "export") as PolyMeshData;
  mod.clipToAlpha = true;
  const clipped = getEvaluatedMesh(spriteNode([mod], 16, 16), "export") as PolyMeshData;
  assert.ok(clipped.faces.length > 0 && clipped.faces.length < full.faces.length);
});
