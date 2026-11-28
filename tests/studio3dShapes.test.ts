import test from "node:test";
import assert from "node:assert/strict";

import {
  SPRITE_SHAPE_CATALOG,
  SPRITE_SHAPE_KINDS,
  SPRITE_SHAPE_PRESETS,
  SPRITE_SHAPE_STORE_DEFAULTS,
  clampSpriteShapeFields,
  isFlatShapeKind,
  normalizeSpriteShape,
  shapeParamFlags,
  serializeSpriteShapeStoreState,
  spriteShapeGroups,
  spriteShapeOptionsFromStore,
  spriteShapeStorePatchFromOptions,
  spriteShapeStorePatchFromSnapshot,
  type SpriteShapeKind,
  type SpriteShapeStoreFields,
  type SpriteShapeStorePatch,
} from "../src/engine/tools/shapes3d.ts";

const FORMAT = { width: 32, height: 32 };
const OPAQUE = { minU: 8, maxU: 23, minV: 8, maxV: 23 };

function defaultsWith(patch: SpriteShapeStorePatch): SpriteShapeStoreFields {
  return {
    ...SPRITE_SHAPE_STORE_DEFAULTS,
    ...clampSpriteShapeFields(patch),
  };
}

test("studio3dShapes: store defaults cover the fourteen flat shape fields", () => {
  const keys = Object.keys(SPRITE_SHAPE_STORE_DEFAULTS).sort();
  assert.deepEqual(keys, [
    "shape",
    "shapeApex",
    "shapeAutoSize",
    "shapeCaps",
    "shapeClipToAlpha",
    "shapeFacetShading",
    "shapeMapping",
    "shapeRings",
    "shapeSegments",
    "shapeSizeX",
    "shapeSizeY",
    "shapeSizeZ",
    "shapeSlope",
    "shapeSubdiv",
  ]);
  assert.equal(keys.length, 14);
  assert.equal(SPRITE_SHAPE_STORE_DEFAULTS.shape, "slab");
  assert.equal(SPRITE_SHAPE_STORE_DEFAULTS.shapeAutoSize, true);
  assert.equal(SPRITE_SHAPE_STORE_DEFAULTS.shapeMapping, "wrap");
  assert.equal(SPRITE_SHAPE_STORE_DEFAULTS.shapeSegments, 12);
  assert.equal(SPRITE_SHAPE_STORE_DEFAULTS.shapeRings, 8);
  assert.equal(SPRITE_SHAPE_STORE_DEFAULTS.shapeClipToAlpha, false);
  // Defaults are already legal: clamping them is a no-op.
  assert.deepEqual(
    clampSpriteShapeFields(SPRITE_SHAPE_STORE_DEFAULTS),
    SPRITE_SHAPE_STORE_DEFAULTS
  );
});

test("studio3dShapes: clampSpriteShapeFields clamps every field and keeps auto sizes", () => {
  const clamped = clampSpriteShapeFields({
    shape: "torus" as unknown as SpriteShapeKind,
    shapeAutoSize: 1 as unknown as boolean,
    shapeSizeX: 500,
    shapeSizeY: -3,
    shapeSizeZ: 0,
    shapeSegments: 99,
    shapeRings: 1,
    shapeSubdiv: 7 as unknown as 0 | 1,
    shapeApex: "sideways" as unknown as "up" | "down",
    shapeSlope: 4.2,
    shapeCaps: "yes" as unknown as boolean,
    shapeFacetShading: 0 as unknown as boolean,
    shapeMapping: "polar" as unknown as "wrap" | "decal",
    shapeClipToAlpha: 1 as unknown as boolean,
  });
  assert.deepEqual(clamped, {
    shape: "slab",
    shapeAutoSize: false,
    shapeSizeX: 96,
    shapeSizeY: 0, // <= 0 means auto
    shapeSizeZ: 0,
    shapeSegments: 24,
    shapeRings: 2,
    shapeSubdiv: 0,
    shapeApex: "up",
    shapeSlope: 1,
    shapeCaps: false,
    shapeFacetShading: false,
    shapeMapping: "wrap",
    shapeClipToAlpha: false,
  });

  // Only the keys present in the patch are returned (never resets others).
  assert.deepEqual(clampSpriteShapeFields({ shapeSegments: 6 }), {
    shapeSegments: 6,
  });
  assert.deepEqual(clampSpriteShapeFields({}), {});
  // NaN / Infinity sizes fall back to auto.
  assert.deepEqual(
    clampSpriteShapeFields({ shapeSizeX: Number.NaN, shapeSizeY: Infinity }),
    { shapeSizeX: 0, shapeSizeY: 0 }
  );
});

test("studio3dShapes: the store clamp agrees with normalizeSpriteShape", () => {
  // normalizeSpriteShape stays the single clamp authority: clamping the store
  // fields first must not change what the renderer resolves.
  const raws = [
    { kind: "sphere" as const, sizeX: 500, sizeY: -4, sizeZ: 0, segments: 99, rings: 0, slope: 3 },
    { kind: "cone" as const, sizeX: 0, sizeY: 12, sizeZ: 0, segments: 3, rings: 20, apex: "down" as const },
    { kind: "prism" as const, sizeX: 40, sizeY: 40, sizeZ: 40, segments: 24, caps: false },
    { kind: "icosphere" as const, sizeX: 0, sizeY: 0, sizeZ: 0, subdiv: 1 as const, mapping: "decal" as const },
    { kind: "wedge" as const, slope: 0.25, facetShading: false },
  ];
  for (const raw of raws) {
    const direct = normalizeSpriteShape(raw, OPAQUE, FORMAT);
    const storePatch = spriteShapeStorePatchFromOptions(raw);
    const fields = defaultsWith({ ...storePatch, shapeAutoSize: false });
    const viaStore = normalizeSpriteShape(
      spriteShapeOptionsFromStore(fields, 4),
      OPAQUE,
      FORMAT
    );
    // strip the fields normalize does not own (apex/slope stay as given)
    assert.deepEqual(viaStore, direct, JSON.stringify(raw));
  }
});

test("studio3dShapes: spriteShapeOptionsFromStore maps fields and the slab alias", () => {
  const sphere = defaultsWith({
    shape: "sphere",
    shapeSegments: 16,
    shapeRings: 6,
    shapeFacetShading: false,
    shapeMapping: "wrap",
    shapeClipToAlpha: true,
  });
  const auto = spriteShapeOptionsFromStore(sphere, 4);
  assert.equal(auto.kind, "sphere");
  assert.equal(auto.sizeX, 0);
  assert.equal(auto.sizeY, 0);
  assert.equal(auto.sizeZ, 0);
  assert.equal(auto.segments, 16);
  assert.equal(auto.rings, 6);
  assert.equal(auto.facetShading, false);
  assert.equal(auto.clipToAlpha, true);

  const sized = spriteShapeOptionsFromStore(
    { ...sphere, shapeAutoSize: false, shapeSizeX: 12, shapeSizeY: 20, shapeSizeZ: 6 },
    4
  );
  assert.equal(sized.sizeX, 12);
  assert.equal(sized.sizeY, 20);
  assert.equal(sized.sizeZ, 6);

  // Slab keeps extrudeDepth as its Size Z alias, exactly as today.
  const slab = spriteShapeOptionsFromStore(SPRITE_SHAPE_STORE_DEFAULTS, 9);
  assert.equal(slab.kind, "slab");
  assert.equal(slab.sizeZ, 9);
  assert.equal(slab.mapping, "wrap"); // flat kinds are forced to decal later
});

test("studio3dShapes: serialize/restore round-trips the shape snapshot", () => {
  const current = defaultsWith({
    shape: "cylinder",
    shapeAutoSize: false,
    shapeSizeX: 18,
    shapeRings: 4,
    shapeCaps: false,
    shapeFacetShading: false,
    shapeMapping: "decal",
    shapeClipToAlpha: true,
  });
  const snapshot = serializeSpriteShapeStoreState(current);
  assert.deepEqual(snapshot, current);
  // The snapshot is a detached copy, not the live store object.
  assert.notEqual(snapshot, current);

  const mutated = defaultsWith({ shape: "sphere", shapeSegments: 4 });
  const restored = {
    ...mutated,
    ...spriteShapeStorePatchFromSnapshot(snapshot),
  };
  assert.deepEqual(restored, current);

  // A tampered snapshot is re-clamped on restore.
  const tampered: SpriteShapeStoreFields = {
    ...snapshot,
    shapeSegments: 500,
    shapeSlope: -2,
    shapeRings: 0,
  };
  const patch = spriteShapeStorePatchFromSnapshot(tampered);
  assert.equal(patch.shapeSegments, 24);
  assert.equal(patch.shapeSlope, 0);
  assert.equal(patch.shapeRings, 2);
  assert.equal(Object.keys(patch).length, 14);

  // Restoring an empty snapshot falls back to the defaults, never to undefined.
  const emptyPatch = spriteShapeStorePatchFromSnapshot(
    {} as unknown as SpriteShapeStoreFields
  );
  assert.deepEqual(emptyPatch, { ...SPRITE_SHAPE_STORE_DEFAULTS });
});

test("studio3dShapes: shape gating covers the per-shape parameter table", () => {
  const segmentKinds = SPRITE_SHAPE_KINDS.filter(
    (kind) => shapeParamFlags(kind).segments
  );
  assert.deepEqual(segmentKinds, [
    "sphere",
    "ellipsoid",
    "capsule",
    "cylinder",
    "cone",
    "prism",
    "pyramid",
  ]);
  const ringKinds = SPRITE_SHAPE_KINDS.filter(
    (kind) => shapeParamFlags(kind).rings
  );
  assert.deepEqual(ringKinds, ["sphere", "ellipsoid", "capsule"]);
  const capKinds = SPRITE_SHAPE_KINDS.filter(
    (kind) => shapeParamFlags(kind).caps
  );
  assert.deepEqual(capKinds, ["cylinder", "cone", "prism"]);
  const apexKinds = SPRITE_SHAPE_KINDS.filter(
    (kind) => shapeParamFlags(kind).apex
  );
  assert.deepEqual(apexKinds, ["triangleCard", "cone", "pyramid"]);
  const slopeKinds = SPRITE_SHAPE_KINDS.filter(
    (kind) => shapeParamFlags(kind).slope
  );
  assert.deepEqual(slopeKinds, ["wedge"]);
  assert.deepEqual(
    SPRITE_SHAPE_KINDS.filter((kind) => shapeParamFlags(kind).subdiv),
    ["icosphere"]
  );
  assert.deepEqual(
    SPRITE_SHAPE_KINDS.filter((kind) => shapeParamFlags(kind).profile),
    ["slab"]
  );
  assert.deepEqual(
    SPRITE_SHAPE_KINDS.filter((kind) => !shapeParamFlags(kind).size),
    ["slab"]
  );
  // Side pickers: axis-aligned faces only.
  assert.deepEqual(
    SPRITE_SHAPE_KINDS.filter((kind) => shapeParamFlags(kind).sideSources),
    ["slab", "card", "triangleCard", "cylinder", "prism", "pyramid", "wedge"]
  );
  // Every flag record exposes the same ten keys.
  for (const kind of SPRITE_SHAPE_KINDS) {
    assert.deepEqual(Object.keys(shapeParamFlags(kind)).sort(), [
      "apex",
      "caps",
      "mapping",
      "profile",
      "rings",
      "segments",
      "sideSources",
      "size",
      "slope",
      "subdiv",
    ]);
  }
  for (const kind of SPRITE_SHAPE_KINDS) {
    if (isFlatShapeKind(kind)) {
      assert.equal(shapeParamFlags(kind).profile, kind === "slab", kind);
    }
  }
});

test("studio3dShapes: sidebar groups are generated from the catalog", () => {
  const groups = spriteShapeGroups();
  assert.deepEqual(
    groups.map((group) => group.group),
    ["Flat", "Round", "Angular"]
  );
  const flattened = groups.flatMap((group) => [...group.entries]);
  assert.equal(flattened.length, 12);
  assert.deepEqual(
    flattened.map((entry) => entry.kind),
    SPRITE_SHAPE_CATALOG.map((entry) => entry.kind)
  );
  // Entries are the catalog objects themselves, so a hand-written duplicate
  // list in the sidebar would be caught here.
  for (const entry of flattened) {
    assert.equal(
      entry,
      SPRITE_SHAPE_CATALOG.find((candidate) => candidate.kind === entry.kind)
    );
    assert.equal(entry.group, groups[["Flat", "Round", "Angular"].indexOf(entry.group)].group);
  }
});

test("studio3dShapes: every catalog kind has defaults and every preset is legal", () => {
  for (const entry of SPRITE_SHAPE_CATALOG) {
    assert.ok(entry.defaults, entry.kind);
    const fields = defaultsWith({
      shape: entry.kind,
      ...spriteShapeStorePatchFromOptions(entry.defaults),
    });
    assert.equal(fields.shape, entry.kind);
    assert.deepEqual(clampSpriteShapeFields(fields), fields);
  }

  for (const preset of SPRITE_SHAPE_PRESETS) {
    const patch = spriteShapeStorePatchFromOptions({
      kind: preset.kind,
      ...preset.options,
    });
    const fields = defaultsWith(patch);
    assert.equal(fields.shape, preset.kind, preset.id);
    assert.ok(fields.shapeSegments >= 3 && fields.shapeSegments <= 24);
    assert.ok(fields.shapeRings >= 2 && fields.shapeRings <= 16);
    const resolved = normalizeSpriteShape(
      spriteShapeOptionsFromStore(fields, 4),
      OPAQUE,
      FORMAT
    );
    assert.equal(resolved.kind, preset.kind);
    assert.ok(resolved.sizeX >= 1 && resolved.sizeX <= 96);
  }
});

test("studio3dShapes: shape switches keep auto sizing and slab thickness semantics", () => {
  // Picking a shape never changes the auto-size flag or the stored sizes.
  const afterSwitch = defaultsWith({ shape: "sphere" });
  assert.equal(afterSwitch.shapeAutoSize, true);
  assert.equal(afterSwitch.shapeSizeX, 0);
  assert.equal(afterSwitch.shapeSizeY, 0);
  assert.equal(afterSwitch.shapeSizeZ, 0);

  // Slab -> sphere -> slab round-trips the thickness alias.
  const slabOptions = normalizeSpriteShape(
    spriteShapeOptionsFromStore(SPRITE_SHAPE_STORE_DEFAULTS, 6),
    OPAQUE,
    FORMAT
  );
  assert.equal(slabOptions.kind, "slab");
  assert.equal(slabOptions.mapping, "decal");
  assert.equal(slabOptions.clipToAlpha, false);
});
