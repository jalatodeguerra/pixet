import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_PROPERTIES_TAB,
  PROPERTIES_TAB_GROUPS,
  PROPERTIES_TAB_ORDER,
  resolvePropertiesTab,
  sanitizePropertiesPrefs,
  setPropertiesTab,
  toggleSectionCollapsed,
  createDefaultPropertiesPrefs,
  visiblePropertiesTabs,
} from "../src/engine/ui/propertiesTabs.ts";
import {
  clampOutlinerRatio,
  createDefaultPanelLayout,
  createLayoutSnapshot,
  applyLayoutSnapshot,
  DEFAULT_OUTLINER_RATIO,
  MAX_OUTLINER_RATIO,
  MIN_OUTLINER_RATIO,
  deserializePanelLayout,
  resetWorkspaceLayoutState,
  serializePanelLayout,
} from "../src/engine/ui/panelLayout.ts";

const mesh = { kind: "mesh" };
const sprite = { kind: "mesh", sprite: { layerId: "x" } };

test("tab groups cover every tab exactly once", () => {
  const flat = PROPERTIES_TAB_GROUPS.flat();
  assert.deepEqual([...flat].sort(), [...PROPERTIES_TAB_ORDER].sort());
});

test("defaults per sub-mode", () => {
  assert.deepEqual(DEFAULT_PROPERTIES_TAB, {
    model: "object",
    tile: "tool",
    uv: "data",
    paint: "tool",
    animate: "animation",
    bake: "output",
  });
  for (const m of Object.keys(DEFAULT_PROPERTIES_TAB) as (keyof typeof DEFAULT_PROPERTIES_TAB)[]) {
    assert.equal(resolvePropertiesTab({ subMode: m, node: mesh }), DEFAULT_PROPERTIES_TAB[m]);
  }
});

test("sprite tab only for sprite objects", () => {
  assert.ok(!visiblePropertiesTabs({ subMode: "model", node: mesh }).includes("sprite"));
  assert.ok(visiblePropertiesTabs({ subMode: "model", node: sprite }).includes("sprite"));
  assert.ok(!visiblePropertiesTabs({ subMode: "tile", node: sprite }).includes("sprite"));
});

test("modifiers and data hidden without a mesh/cuboid selection", () => {
  const none = visiblePropertiesTabs({ subMode: "model", node: null });
  assert.ok(!none.includes("modifiers"));
  assert.ok(!none.includes("data"));
  const group = visiblePropertiesTabs({ subMode: "model", node: { kind: "group" } });
  assert.ok(!group.includes("modifiers"));
  assert.ok(visiblePropertiesTabs({ subMode: "model", node: { kind: "cuboid" } }).includes("modifiers"));
});

test("sub-mode specific tabs", () => {
  assert.ok(visiblePropertiesTabs({ subMode: "uv", node: null }).includes("material"));
  assert.ok(!visiblePropertiesTabs({ subMode: "model", node: mesh }).includes("material"));
  assert.ok(visiblePropertiesTabs({ subMode: "animate", node: null }).includes("animation"));
  assert.ok(visiblePropertiesTabs({ subMode: "bake", node: null }).includes("output"));
  assert.ok(visiblePropertiesTabs({ subMode: "tile", node: null }).includes("tool"));
});

test("fallback when remembered tab is hidden", () => {
  assert.equal(resolvePropertiesTab({ subMode: "model", node: mesh }, "sprite"), "object");
  assert.equal(resolvePropertiesTab({ subMode: "model", node: sprite }, "sprite"), "sprite");
  assert.equal(resolvePropertiesTab({ subMode: "model", node: null }, "modifiers"), "object");
  // default hidden too -> first visible
  assert.equal(resolvePropertiesTab({ subMode: "bake", node: null }, "tool"), "output");
});

test("prefs helpers and sanitizing", () => {
  let p = createDefaultPropertiesPrefs();
  p = setPropertiesTab(p, "tile", "object");
  assert.equal(p.tabs.tile, "object");
  assert.equal(setPropertiesTab(p, "tile", "object"), p);
  p = toggleSectionCollapsed(p, "a");
  assert.equal(p.collapsed.a, true);
  p = toggleSectionCollapsed(p, "a");
  assert.deepEqual(p.collapsed, {});
  const s = sanitizePropertiesPrefs({ tabs: { model: "bogus", uv: "data", zzz: "tool" }, collapsed: { a: true, b: false } });
  assert.deepEqual(s, { tabs: { uv: "data" }, collapsed: { a: true } });
  assert.deepEqual(sanitizePropertiesPrefs(undefined), createDefaultPropertiesPrefs());
});

test("panel layout persists, loads legacy, resets per workspace", () => {
  const layout = createDefaultPanelLayout();
  layout.properties = { tabs: { paint: "object" }, collapsed: { x: true } };
  const round = deserializePanelLayout(serializePanelLayout(layout));
  assert.deepEqual(round.properties, layout.properties);
  const legacy = JSON.parse(serializePanelLayout(createDefaultPanelLayout()));
  delete legacy.properties;
  assert.deepEqual(deserializePanelLayout(JSON.stringify(legacy)).properties, createDefaultPropertiesPrefs());
  assert.deepEqual(resetWorkspaceLayoutState(layout, "studio3d").properties, createDefaultPropertiesPrefs());
  assert.deepEqual(resetWorkspaceLayoutState(layout, "draw").properties, layout.properties);
});

test("outliner ratio clamps, persists, loads legacy, and resets per workspace", () => {
  assert.equal(clampOutlinerRatio(0.5), 0.5);
  assert.equal(clampOutlinerRatio(0), MIN_OUTLINER_RATIO);
  assert.equal(clampOutlinerRatio(-3), MIN_OUTLINER_RATIO);
  assert.equal(clampOutlinerRatio(0.99), MAX_OUTLINER_RATIO);
  assert.equal(clampOutlinerRatio(Number.NaN), DEFAULT_OUTLINER_RATIO);
  assert.equal(clampOutlinerRatio(undefined), DEFAULT_OUTLINER_RATIO);
  assert.equal(clampOutlinerRatio("0.5"), DEFAULT_OUTLINER_RATIO);
  assert.equal(createDefaultPanelLayout().outlinerRatio, DEFAULT_OUTLINER_RATIO);

  const layout = createDefaultPanelLayout();
  layout.outlinerRatio = 0.6;
  assert.equal(deserializePanelLayout(serializePanelLayout(layout)).outlinerRatio, 0.6);
  const legacy = JSON.parse(serializePanelLayout(createDefaultPanelLayout()));
  delete legacy.outlinerRatio;
  assert.equal(deserializePanelLayout(JSON.stringify(legacy)).outlinerRatio, DEFAULT_OUTLINER_RATIO);
  legacy.outlinerRatio = 5;
  assert.equal(deserializePanelLayout(JSON.stringify(legacy)).outlinerRatio, MAX_OUTLINER_RATIO);

  assert.equal(resetWorkspaceLayoutState(layout, "studio3d").outlinerRatio, DEFAULT_OUTLINER_RATIO);
  assert.equal(resetWorkspaceLayoutState(layout, "draw").outlinerRatio, 0.6);

  // saved layouts carry the ratio
  const snap = applyLayoutSnapshot(
    createLayoutSnapshot(layout, { rightPanelWidth: 276, leftPanelWidth: 276, timelineHeight: 204 })
  );
  assert.equal(snap.panelLayout.outlinerRatio, 0.6);
});
