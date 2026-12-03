import { test } from "node:test";
import assert from "node:assert/strict";
import {
  allContextMenuOperatorIds,
  clampMenuPosition,
  contextMenuEntries,
  tidyMenuEntries,
  type QuickMenuEntry,
} from "../src/engine/model3d/contextMenus.ts";

const opIds = (entries: readonly QuickMenuEntry[]) =>
  entries.filter((e) => e.kind === "op").map((e) => (e as { id: string }).id);

test("context menu is mode-aware", () => {
  const obj = opIds(contextMenuEntries("object"));
  assert.ok(obj.includes("toggleEdit"));
  assert.ok(obj.includes("joinObjects"));
  assert.ok(obj.includes("deleteObjects"));
  assert.ok(obj.includes("shadeSmooth") && obj.includes("shadeFlat"));
  assert.ok(!obj.includes("extrude"));

  const face = opIds(contextMenuEntries("face"));
  assert.ok(face.includes("inset"));
  assert.ok(face.includes("trisToQuads"));
  assert.ok(["dissolveFaces", "flipNormals", "recalcNormals", "shadeSmooth", "shadeFlat", "shrinkFatten", "extrudeMenu", "delete", "merge"].every((id) => face.includes(id)));
  assert.ok(!face.includes("joinObjects"));

  const edge = opIds(contextMenuEntries("edge"));
  assert.ok(edge.includes("loopCut"));
  assert.ok(edge.includes("dissolveEdges") && edge.includes("merge") && edge.includes("delete"));
  assert.ok(edge.includes("edgeSlide"));
  assert.ok(!edge.includes("inset"));

  const vert = opIds(contextMenuEntries("vertex"));
  assert.ok(vert.includes("vertexSlide"));
  assert.ok(vert.includes("merge"));
  assert.ok(vert.includes("dissolveVertices") && vert.includes("shrinkFatten"));
});

test("each menu starts with a header and has no duplicate ops", () => {
  for (const mode of ["object", "vertex", "edge", "face"] as const) {
    const entries = contextMenuEntries(mode);
    assert.equal(entries[0].kind, "header");
    const ids = opIds(entries);
    assert.equal(new Set(ids).size, ids.length, `duplicate in ${mode}`);
  }
  assert.ok(allContextMenuOperatorIds().length > 15);
});

test("tidyMenuEntries drops dangling and doubled separators", () => {
  const sep: QuickMenuEntry = { kind: "separator" };
  const out = tidyMenuEntries([
    { kind: "header", label: "H" },
    sep,
    { kind: "op", id: "a" },
    sep,
    sep,
    { kind: "op", id: "b" },
    sep,
  ]);
  assert.deepEqual(out.map((e) => e.kind), ["header", "op", "separator", "op"]);
});

test("clampMenuPosition keeps the popup on screen", () => {
  assert.deepEqual(clampMenuPosition(100, 100, 200, 300, 1000, 800), [100, 100]);
  assert.deepEqual(clampMenuPosition(950, 700, 200, 300, 1000, 800), [796, 496]);
  assert.deepEqual(clampMenuPosition(-20, -20, 200, 300, 1000, 800), [4, 4]);
});
