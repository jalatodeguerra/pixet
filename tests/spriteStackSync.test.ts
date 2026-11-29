import test from "node:test";
import assert from "node:assert/strict";

import { collectUsedMaterialIds, planStackSync } from "../src/engine/model3d/spriteStackSync.ts";
import type { ModelNode } from "../src/engine/model3d/types.ts";

const mats = [
  { id: "m0", source: { kind: "draw-canvas" as const } },
  { id: "mA", source: { kind: "draw-canvas" as const, layerId: "A" } },
  { id: "mB", source: { kind: "draw-canvas" as const, layerId: "B" } },
];

test("stack sync: in sync when every wanted layer has a live material", () => {
  const plan = planStackSync(["A", "B"], { A: "mA", B: "mB" }, mats, new Set());
  assert.equal(plan.inSync, true);
  assert.deepEqual(plan.missing, []);
  assert.deepEqual(plan.stale, []);
});

test("stack sync: new layers are missing, reordering changes nothing", () => {
  assert.deepEqual(planStackSync(["C", "A", "B"], { A: "mA", B: "mB" }, mats, new Set()).missing, ["C"]);
  assert.equal(planStackSync(["B", "A"], { A: "mA", B: "mB" }, mats, new Set()).inSync, true);
});

test("stack sync: a mapped material that no longer exists counts as missing", () => {
  const plan = planStackSync(["A", "B"], { A: "mA", B: "gone" }, mats, new Set());
  assert.deepEqual(plan.missing, ["B"]);
});

test("stack sync: removed layers are stale; their material goes only when unused", () => {
  const plan = planStackSync(["A"], { A: "mA", B: "mB" }, mats, new Set());
  assert.deepEqual(plan.stale, ["B"]);
  assert.deepEqual(plan.removableMaterialIds, ["mB"]);
  assert.equal(plan.inSync, false);
  const kept = planStackSync(["A"], { A: "mA", B: "mB" }, mats, new Set(["mB"]));
  assert.deepEqual(kept.stale, ["B"]);
  assert.deepEqual(kept.removableMaterialIds, []);
  // a non-layer material is never removed
  const shared = planStackSync([], { X: "m0" }, mats, new Set());
  assert.deepEqual(shared.removableMaterialIds, []);
});

test("stack sync: used-material collection skips the node's own stack but keeps face materials", () => {
  const stack = (id: string, lm: Record<string, string>): ModelNode =>
    ({
      id,
      kind: "mesh",
      mesh: { vertices: [], faces: [{ id: "f", verts: [], uvs: [], materialId: "m0" }] },
      modifiers: [{ type: "spriteStack", layerMaterials: lm }],
    }) as unknown as ModelNode;
  const used = collectUsedMaterialIds([stack("n1", { A: "mA" }), stack("n2", { B: "mB" })], "n1");
  assert.ok(used.has("m0") && used.has("mB") && !used.has("mA"));
});
