import assert from "node:assert/strict";
import test from "node:test";
import {
  SHADING_MENU_ENTRIES,
  VIEW_MENU_ENTRIES,
  gizmoAxisPoints,
  gizmoViewPreset,
  shadingButtonLabel,
} from "../src/engine/model3d/studio3dViewOptions.ts";

test("shading menu lists Solid, Unlit, Flat, PS1, PBR, Wire", () => {
  assert.deepEqual(
    SHADING_MENU_ENTRIES.map((e) => e.label),
    ["Solid", "Unlit", "Flat", "PS1", "PBR", "Wire"]
  );
  assert.equal(SHADING_MENU_ENTRIES.find((e) => e.id === "wire")?.overlay, true);
});

test("shading button label appends the wire overlay", () => {
  assert.equal(shadingButtonLabel("solid", false), "Solid");
  assert.equal(shadingButtonLabel("flat", true), "Flat + Wire");
});

test("views menu lists the five camera views", () => {
  assert.deepEqual(
    VIEW_MENU_ENTRIES.map((e) => e.label),
    ["Front", "Side", "3/4", "Iso 2:1", "Top"]
  );
});

test("gizmo axes map to camera presets", () => {
  assert.equal(gizmoViewPreset("z", false).yawDeg, 0);
  assert.equal(gizmoViewPreset("z", true).yawDeg, 180);
  assert.equal(gizmoViewPreset("x", false).yawDeg, 90);
  assert.equal(gizmoViewPreset("y", false).pitchDeg, 89);
  assert.equal(gizmoViewPreset("y", true).pitchDeg, -89);
});

test("identity camera shows Y up and Z toward the viewer", () => {
  const pts = gizmoAxisPoints([0, 0, 0, 1]);
  const y = pts.find((p) => p.axis === "y" && !p.negative)!;
  assert.ok(Math.abs(y.y + 1) < 1e-9, "screen y is down-positive so +Y is -1");
  const z = pts.find((p) => p.axis === "z" && !p.negative)!;
  assert.ok(z.z > 0.99);
  assert.equal(pts.length, 6);
});
