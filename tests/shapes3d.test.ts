import test from "node:test";
import assert from "node:assert/strict";

import {
  SPRITE_SHAPE_CATALOG,
  SPRITE_SHAPE_DEFAULTS,
  SPRITE_SHAPE_KINDS,
  SPRITE_SHAPE_MAX_RINGS,
  SPRITE_SHAPE_MAX_SEGMENTS,
  SPRITE_SHAPE_MAX_SIZE,
  SPRITE_SHAPE_PRESETS,
  buildShapeSurface,
  isFlatShapeKind,
  normalizeSpriteShape,
  shapeParamFlags,
  spriteShapeCatalogDefaults,
  spriteShapeLabel,
  withAlphaClip,
  type ShapeSurface,
  type SpriteShapeKind,
  type SpriteShapeOptions,
} from "../src/engine/tools/shapes3d.ts";

const FORMAT = { width: 32, height: 32 };
const OPAQUE = { minU: 8, maxU: 23, minV: 8, maxV: 23 };

function makeShape(
  kind: SpriteShapeKind,
  overrides: Partial<SpriteShapeOptions> = {}
): SpriteShapeOptions {
  return normalizeSpriteShape(
    { kind, sizeX: 16, sizeY: 16, sizeZ: 16, ...overrides },
    OPAQUE,
    FORMAT
  );
}

function build(
  kind: SpriteShapeKind,
  overrides: Partial<SpriteShapeOptions> = {},
  format = FORMAT
): ShapeSurface {
  return buildShapeSurface(makeShape(kind, overrides), format, 1);
}

/** Deterministic 0..1 generator so the ray tests are reproducible. */
function makeRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function surfaceHits(surface: ShapeSurface, count = 200): Array<{
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
}> {
  const rand = makeRandom(0x5eed + count);
  const out: Array<{
    x: number;
    y: number;
    z: number;
    nx: number;
    ny: number;
    nz: number;
  }> = [];
  const b = surface.bounds;
  const reach =
    Math.max(
      b.maxX - b.minX,
      b.maxY - b.minY,
      b.maxZ - b.minZ,
      surface.faceCount === 2 ? 2 : 1
    ) *
      2 +
    4;
  const normal: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < count * 20 && out.length < count; i++) {
    const tx = rand() * 2 - 1;
    const ty = rand() * 2 - 1;
    const tz = rand() * 2 - 1;
    const len = Math.hypot(tx, ty, tz);
    if (len < 1e-3) continue;
    const dx = tx / len;
    const dy = ty / len;
    const dz = tz / len;
    const ox = dx * reach;
    const oy = dy * reach;
    const oz = dz * reach;
    const hit = surface.intersect(ox, oy, oz, -dx, -dy, -dz);
    if (!hit) continue;
    const x = ox - hit.t * dx;
    const y = oy - hit.t * dy;
    const z = oz - hit.t * dz;
    surface.normalAt(x, y, z, normal);
    out.push({ x, y, z, nx: normal[0], ny: normal[1], nz: normal[2] });
  }
  return out;
}

test("shapes3d: catalog covers the twelve primitives with defaults and groups", () => {
  assert.equal(SPRITE_SHAPE_CATALOG.length, 12);
  assert.equal(SPRITE_SHAPE_KINDS.length, 12);
  assert.deepEqual(
    SPRITE_SHAPE_CATALOG.map((entry) => entry.kind).sort(),
    [...SPRITE_SHAPE_KINDS].sort()
  );
  for (const entry of SPRITE_SHAPE_CATALOG) {
    assert.ok(entry.label.length > 0, entry.kind);
    assert.ok(
      entry.group === "Flat" || entry.group === "Round" || entry.group === "Angular",
      entry.kind
    );
    assert.ok(entry.defaults, entry.kind);
    assert.equal(spriteShapeLabel(entry.kind), entry.label);
    assert.deepEqual(
      spriteShapeCatalogDefaults(entry.kind),
      entry.defaults,
      entry.kind
    );
  }
  // Groups: 3 flat, 4 round, 5 angular
  const groups = SPRITE_SHAPE_CATALOG.reduce<Record<string, number>>(
    (acc, entry) => {
      acc[entry.group] = (acc[entry.group] ?? 0) + 1;
      return acc;
    },
    {}
  );
  assert.deepEqual(groups, { Flat: 3, Round: 4, Angular: 5 });

  assert.deepEqual(
    SPRITE_SHAPE_CATALOG.filter((entry) => entry.group === "Flat").map((e) => e.kind),
    ["slab", "card", "triangleCard"]
  );
  assert.deepEqual(
    SPRITE_SHAPE_CATALOG.filter((entry) => entry.group === "Round").map((e) => e.kind),
    ["sphere", "ellipsoid", "icosphere", "capsule"]
  );
  assert.deepEqual(
    SPRITE_SHAPE_CATALOG.filter((entry) => entry.group === "Angular").map((e) => e.kind),
    ["cylinder", "cone", "prism", "pyramid", "wedge"]
  );
});

test("shapes3d: presets reference catalog kinds and stay inside the clamps", () => {
  assert.ok(SPRITE_SHAPE_PRESETS.length >= 4);
  for (const preset of SPRITE_SHAPE_PRESETS) {
    assert.ok(SPRITE_SHAPE_KINDS.includes(preset.kind), preset.id);
    assert.ok(preset.label.length > 0);
    const shape = makeShape(preset.kind, preset.options);
    assert.equal(shape.kind, preset.kind);
    assert.ok(shape.segments >= 3 && shape.segments <= SPRITE_SHAPE_MAX_SEGMENTS);
    assert.ok(shape.rings >= 2 && shape.rings <= SPRITE_SHAPE_MAX_RINGS);
  }
});

test("shapes3d: normalizeSpriteShape resolves, clamps and forces flat kinds to decal", () => {
  const auto = normalizeSpriteShape({ kind: "sphere" }, OPAQUE, FORMAT);
  assert.equal(auto.sizeX, 16);
  assert.equal(auto.sizeY, 16);
  assert.equal(auto.sizeZ, 16);
  assert.equal(auto.mapping, "wrap");
  assert.equal(auto.facetShading, true);
  assert.equal(auto.subdiv, 0);
  assert.equal(auto.apex, "up");

  const clamped = normalizeSpriteShape(
    {
      kind: "cone",
      sizeX: 0,
      sizeY: 500,
      sizeZ: -12,
      segments: 99,
      rings: 0,
      slope: 4,
      subdiv: 7 as unknown as 0 | 1,
    },
    OPAQUE,
    FORMAT
  );
  assert.equal(clamped.sizeX, 16);
  assert.equal(clamped.sizeY, SPRITE_SHAPE_MAX_SIZE);
  assert.equal(clamped.sizeZ, 16);
  assert.equal(clamped.segments, SPRITE_SHAPE_MAX_SEGMENTS);
  assert.equal(clamped.rings, 2);
  assert.equal(clamped.slope, 1);
  assert.equal(clamped.subdiv, 0);

  for (const kind of SPRITE_SHAPE_KINDS) {
    const flat = normalizeSpriteShape(
      { kind, mapping: "wrap", clipToAlpha: true },
      OPAQUE,
      FORMAT
    );
    if (isFlatShapeKind(kind)) {
      assert.equal(flat.mapping, "decal", kind);
      assert.equal(flat.clipToAlpha, false, kind);
    } else {
      assert.equal(flat.mapping, "wrap", kind);
      assert.equal(flat.clipToAlpha, true, kind);
    }
  }

  // Unknown kind falls back to the slab, preserving today's behaviour.
  const unknown = normalizeSpriteShape(
    { kind: "torus" as unknown as SpriteShapeKind },
    OPAQUE,
    FORMAT
  );
  assert.equal(unknown.kind, "slab");

  // Empty sprite: no opaque pixels -> 1 px slab so the renderer early-returns.
  const empty = normalizeSpriteShape(
    { kind: "sphere" },
    { minU: 32, maxU: -1, minV: 32, maxV: -1 },
    FORMAT
  );
  assert.equal(empty.sizeX, 1);
  assert.equal(empty.sizeY, 1);
  assert.equal(empty.sizeZ, 1);

  // Zero-sized format keeps everything at 1 px without throwing.
  const zero = normalizeSpriteShape({ kind: "sphere" }, OPAQUE, {
    width: 0,
    height: 0,
  });
  assert.equal(zero.sizeX, 1);
  assert.equal(zero.sizeY, 1);
});

test("shapes3d: shapeParamFlags matches the parameter table", () => {
  const expected: Record<
    SpriteShapeKind,
    {
      size: boolean;
      segments: boolean;
      rings: boolean;
      subdiv: boolean;
      apex: boolean;
      slope: boolean;
      caps: boolean;
      mapping: boolean;
      profile: boolean;
      sideSources: boolean;
    }
  > = {
    slab: {
      size: false,
      segments: false,
      rings: false,
      subdiv: false,
      apex: false,
      slope: false,
      caps: false,
      mapping: false,
      profile: true,
      sideSources: true,
    },
    card: {
      size: true,
      segments: false,
      rings: false,
      subdiv: false,
      apex: false,
      slope: false,
      caps: false,
      mapping: true,
      profile: false,
      sideSources: true,
    },
    triangleCard: {
      size: true,
      segments: false,
      rings: false,
      subdiv: false,
      apex: true,
      slope: false,
      caps: false,
      mapping: true,
      profile: false,
      sideSources: true,
    },
    sphere: {
      size: true,
      segments: true,
      rings: true,
      subdiv: false,
      apex: false,
      slope: false,
      caps: false,
      mapping: true,
      profile: false,
      sideSources: false,
    },
    ellipsoid: {
      size: true,
      segments: true,
      rings: true,
      subdiv: false,
      apex: false,
      slope: false,
      caps: false,
      mapping: true,
      profile: false,
      sideSources: false,
    },
    icosphere: {
      size: true,
      segments: false,
      rings: false,
      subdiv: true,
      apex: false,
      slope: false,
      caps: false,
      mapping: true,
      profile: false,
      sideSources: false,
    },
    capsule: {
      size: true,
      segments: true,
      rings: true,
      subdiv: false,
      apex: false,
      slope: false,
      caps: false,
      mapping: true,
      profile: false,
      sideSources: false,
    },
    cylinder: {
      size: true,
      segments: true,
      rings: false,
      subdiv: false,
      apex: false,
      slope: false,
      caps: true,
      mapping: true,
      profile: false,
      sideSources: true,
    },
    cone: {
      size: true,
      segments: true,
      rings: false,
      subdiv: false,
      apex: true,
      slope: false,
      caps: true,
      mapping: true,
      profile: false,
      sideSources: false,
    },
    prism: {
      size: true,
      segments: true,
      rings: false,
      subdiv: false,
      apex: false,
      slope: false,
      caps: true,
      mapping: true,
      profile: false,
      sideSources: true,
    },
    pyramid: {
      size: true,
      segments: true,
      rings: false,
      subdiv: false,
      apex: true,
      slope: false,
      caps: false,
      mapping: true,
      profile: false,
      sideSources: true,
    },
    wedge: {
      size: true,
      segments: false,
      rings: false,
      subdiv: false,
      apex: false,
      slope: true,
      caps: false,
      mapping: true,
      profile: false,
      sideSources: true,
    },
  };
  for (const kind of SPRITE_SHAPE_KINDS) {
    assert.deepEqual(shapeParamFlags(kind), expected[kind], kind);
  }
});

test("shapes3d: every kind reports finite bounds and a sane face count", () => {
  for (const kind of SPRITE_SHAPE_KINDS) {
    const surface = build(kind);
    for (const key of [
      "minX",
      "maxX",
      "minY",
      "maxY",
      "minZ",
      "maxZ",
    ] as const) {
      assert.ok(Number.isFinite(surface.bounds[key]), `${kind}.${key}`);
    }
    assert.ok(surface.bounds.maxX >= surface.bounds.minX, kind);
    if (kind === "card" || kind === "triangleCard") {
      assert.equal(surface.bounds.minZ, 0, kind);
      assert.equal(surface.bounds.maxZ, 0, kind);
    } else {
      assert.ok(surface.bounds.maxZ > surface.bounds.minZ, kind);
    }
    if (surface.faceCount > 0) {
      const normal: [number, number, number] = [0, 0, 0];
      surface.faceNormal(0, normal);
      assert.ok(
        Math.abs(Math.hypot(normal[0], normal[1], normal[2]) - 1) < 1e-6,
        `${kind} faceNormal is unit length`
      );
    }
  }
});

test("shapes3d: inside() agrees with known sample points per kind", () => {
  const cases: Array<{
    kind: SpriteShapeKind;
    overrides?: Partial<SpriteShapeOptions>;
    inside: Array<[number, number, number]>;
    outside: Array<[number, number, number]>;
  }> = [
    {
      kind: "slab",
      inside: [
        [0, 0, 0],
        [7, 7, 7],
      ],
      outside: [
        [9, 0, 0],
        [0, 0, 9],
      ],
    },
    {
      kind: "card",
      inside: [
        [0, 0, 0],
        [7, 7, 0],
      ],
      outside: [
        [0, 0, 1],
        [9, 0, 0],
      ],
    },
    {
      kind: "triangleCard",
      inside: [
        [0, 6, 0],
        [0, 0, 0],
      ],
      outside: [
        [7.5, 6, 0],
        [0, -9, 0],
      ],
    },
    {
      kind: "sphere",
      inside: [
        [0, 0, 0],
        [5.5, 5.5, 0],
      ],
      outside: [
        [8.2, 0, 0],
        [0, 0, -8.2],
      ],
    },
    {
      kind: "ellipsoid",
      overrides: { sizeX: 16, sizeY: 8, sizeZ: 4 },
      inside: [
        [0, 0, 0],
        [7.5, 0, 0],
        [0, 3.5, 0],
        [0, 0, 1.5],
      ],
      outside: [
        [8.2, 0, 0],
        [0, 4.2, 0],
        [0, 0, 2.2],
      ],
    },
    {
      kind: "icosphere",
      inside: [
        [0, 0, 0],
        [0, 0, 4],
      ],
      outside: [
        [0, 0, 9],
        [9, 9, 9],
      ],
    },
    {
      kind: "capsule",
      overrides: { sizeX: 8, sizeY: 16, sizeZ: 8 },
      inside: [
        [0, 0, 0],
        [3.5, 0, 0],
        [0, 7.5, 0],
        [0, -7.5, 0],
      ],
      outside: [
        [4.2, 0, 0],
        [0, 8.2, 0],
        [0, 0, 4.5],
      ],
    },
    {
      kind: "cylinder",
      overrides: { sizeX: 16, sizeY: 10, sizeZ: 16 },
      inside: [
        [0, 0, 0],
        [7, 0, 0],
        [0, 4.9, 0],
      ],
      outside: [
        [8.2, 0, 0],
        [0, 5.2, 0],
      ],
    },
    {
      kind: "cone",
      inside: [
        [0, 0, 0],
        [3.5, 0, 0],
        [0, 7.9, 0],
      ],
      outside: [
        [5, 0, 0],
        [0, -8.2, 0],
      ],
    },
    {
      kind: "prism",
      overrides: { segments: 3 },
      inside: [
        [0, 0, 0],
        [0, 0, 2],
      ],
      outside: [
        [0, 0, 7],
        [0, 9, 0],
      ],
    },
    {
      kind: "pyramid",
      overrides: { segments: 4 },
      inside: [
        [0, 0, 0],
        [0, 7.9, 0],
      ],
      outside: [
        [0, 0, 5],
        [0, -8.2, 0],
      ],
    },
    {
      kind: "wedge",
      inside: [
        [0, 7.9, 7],
        [0, 7, -7],
        [0, 1, -7],
      ],
      outside: [
        [0, -1, -7],
        [0, 9, 0],
        [0, 0, 9],
      ],
    },
  ];

  for (const entry of cases) {
    const surface = build(entry.kind, entry.overrides);
    for (const [x, y, z] of entry.inside) {
      assert.equal(
        surface.inside(x, y, z),
        true,
        `${entry.kind} expected inside (${x},${y},${z})`
      );
    }
    for (const [x, y, z] of entry.outside) {
      assert.equal(
        surface.inside(x, y, z),
        false,
        `${entry.kind} expected outside (${x},${y},${z})`
      );
    }
  }
});

test("shapes3d: round bodies are symmetric in x and z", () => {
  for (const kind of [
    "sphere",
    "ellipsoid",
    "icosphere",
    "capsule",
    "cylinder",
    "cone",
    "prism",
    "pyramid",
  ] as const) {
    const surface = build(kind);
    for (const [x, y, z] of [
      [3, 2, 1],
      [-3, -2, 1],
      [0, 4, -2],
    ]) {
      assert.equal(
        surface.inside(x, y, z),
        surface.inside(-x, y, z),
        `${kind} x-symmetry`
      );
      assert.equal(
        surface.inside(x, y, z),
        surface.inside(x, y, -z),
        `${kind} z-symmetry`
      );
    }
  }
});

test("shapes3d: face counts match the analytic face lists", () => {
  assert.equal(build("cylinder", { segments: 8 }).faceCount, 10);
  assert.equal(build("cylinder", { segments: 8, caps: false }).faceCount, 8);
  assert.equal(build("icosphere", { subdiv: 0 }).faceCount, 20);
  assert.equal(build("icosphere", { subdiv: 1 }).faceCount, 80);
  assert.equal(build("wedge").faceCount, 5);
  assert.equal(build("prism", { segments: 3 }).faceCount, 5);
  assert.equal(build("cone", { segments: 8 }).faceCount, 9);
  assert.equal(build("pyramid", { segments: 4 }).faceCount, 5);
  assert.equal(build("card").faceCount, 2);
  assert.equal(build("triangleCard").faceCount, 2);
});

test("shapes3d: all hits sit inside the bounds and their normals are unit and outward", () => {
  const origin: [number, number, number] = [0, 0, 0];
  for (const kind of SPRITE_SHAPE_KINDS) {
    const surface = build(kind);
    const hits = surfaceHits(surface, 120);
    assert.ok(hits.length >= 40, `${kind} produced ${hits.length} hits`);
    const b = surface.bounds;
    // Mean of boundary samples is inside a convex body.
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const hit of hits) {
      cx += hit.x;
      cy += hit.y;
      cz += hit.z;
    }
    cx /= hits.length;
    cy /= hits.length;
    cz /= hits.length;
    for (const hit of hits) {
      assert.ok(
        hit.x >= b.minX - 0.05 &&
          hit.x <= b.maxX + 0.05 &&
          hit.y >= b.minY - 0.05 &&
          hit.y <= b.maxY + 0.05 &&
          hit.z >= b.minZ - 0.05 &&
          hit.z <= b.maxZ + 0.05,
        `${kind} hit (${hit.x},${hit.y},${hit.z}) inside bounds`
      );
      assert.ok(
        Math.abs(Math.hypot(hit.nx, hit.ny, hit.nz) - 1) < 1e-5,
        `${kind} normal is unit length`
      );
      if (surface.bounds.minZ === surface.bounds.maxZ) continue; // flat cards
      // Outward: the normal points away from the interior (the mean of the
      // boundary samples) and a step along it leaves the solid.
      const dot =
        hit.nx * (hit.x - cx) + hit.ny * (hit.y - cy) + hit.nz * (hit.z - cz);
      assert.ok(dot > 0, `${kind} normal points outward (${dot})`);
      assert.equal(
        surface.inside(
          hit.x + hit.nx * 0.08,
          hit.y + hit.ny * 0.08,
          hit.z + hit.nz * 0.08
        ),
        false,
        `${kind} normal step leaves the solid`
      );
    }
    void origin;
  }
});

test("shapes3d: facet shading quantizes to exactly `segments` azimuth normals", () => {
  for (const kind of ["sphere", "ellipsoid", "capsule"] as const) {
    const surface = build(kind, { segments: 8, rings: 4 });
    const hits = surfaceHits(surface, 300);
    const azimuths = new Set<number>();
    for (const hit of hits) {
      const az = Math.atan2(hit.nx, hit.nz);
      azimuths.add(Math.round(az * 1e4) / 1e4);
    }
    assert.equal(
      azimuths.size,
      8,
      `${kind} should produce 8 distinct facet azimuths, got ${azimuths.size}`
    );
  }

  // Smooth shading keeps the continuous normal (many more distinct azimuths).
  const smooth = build("sphere", {
    segments: 8,
    rings: 4,
    facetShading: false,
  });
  const smoothAzimuths = new Set<number>();
  for (const hit of surfaceHits(smooth, 300)) {
    smoothAzimuths.add(Math.round(Math.atan2(hit.nx, hit.nz) * 1e4) / 1e4);
  }
  assert.ok(smoothAzimuths.size > 20, `smooth sphere azimuths=${smoothAzimuths.size}`);
});

test("shapes3d: wrap UVs stay inside the sprite and the seam sits behind the camera", () => {
  const width = 32;
  const height = 32;
  for (const kind of [
    "sphere",
    "ellipsoid",
    "icosphere",
    "capsule",
    "cylinder",
    "cone",
    "prism",
    "pyramid",
    "wedge",
  ] as const) {
    const surface = build(kind);
    for (const hit of surfaceHits(surface, 120)) {
      const uv = surface.surfaceUv(hit.x, hit.y, hit.z);
      assert.ok(uv, `${kind} has wrap UVs`);
      assert.ok(uv[0] >= 0 && uv[0] <= width, `${kind} u=${uv[0]}`);
      assert.ok(uv[1] >= 0 && uv[1] <= height, `${kind} v=${uv[1]}`);
    }
  }

  // Sphere seam: just left/right of -Z wraps between u≈W and u≈0.
  const sphere = build("sphere", { facetShading: false });
  const r = 8;
  const uvRight = sphere.surfaceUv(Math.sin(0.01) * r, 0, -Math.cos(0.01) * r);
  const uvLeft = sphere.surfaceUv(-Math.sin(0.01) * r, 0, -Math.cos(0.01) * r);
  assert.ok(uvRight && uvRight[0] > width - 1, `seam right u=${uvRight?.[0]}`);
  assert.ok(uvLeft && uvLeft[0] < 1, `seam left u=${uvLeft?.[0]}`);

  // Pole rows clamp to the first/last texel row and keep a wide u span.
  const poleV = new Set<number>();
  let minU = Infinity;
  let maxU = -Infinity;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const x = Math.cos(a) * 1.5;
    const z = Math.sin(a) * 1.5;
    const y = -Math.sqrt(r * r - 2.25);
    const uv = sphere.surfaceUv(x, y, z);
    assert.ok(uv);
    poleV.add(Math.round(uv[1] * 100) / 100);
    minU = Math.min(minU, uv[0]);
    maxU = Math.max(maxU, uv[0]);
  }
  assert.equal(poleV.size, 1, "pole row does not collapse into many rows");
  const firstV = [...poleV][0];
  assert.ok(firstV >= 0.5 && firstV <= 1, `pole v=${firstV}`);
  assert.ok(maxU - minU > width * 0.5, "pole keeps a wide u span");

  // Cards are decal-only.
  assert.equal(build("card").surfaceUv(0, 0, 0), null);
  assert.equal(build("triangleCard").surfaceUv(0, 0, 0), null);
});

test("shapes3d: intersect() agrees with a brute-force march on 500 random rays", () => {
  const rand = makeRandom(0xbeef);
  for (const kind of SPRITE_SHAPE_KINDS) {
    if (kind === "card" || kind === "triangleCard") continue; // zero thickness
    const surface = build(kind);
    const b = surface.bounds;
    const reach =
      Math.max(b.maxX - b.minX, b.maxY - b.minY, b.maxZ - b.minZ, 2) * 2 + 2;
    let compared = 0;
    let hits = 0;
    for (let i = 0; i < 500; i++) {
      const tx = rand() * 2 - 1;
      const ty = rand() * 2 - 1;
      const tz = rand() * 2 - 1;
      const len = Math.hypot(tx, ty, tz);
      if (len < 1e-3) continue;
      const dx = tx / len;
      const dy = ty / len;
      const dz = tz / len;
      const ox = dx * reach;
      const oy = dy * reach;
      const oz = dz * reach;
      // March towards the origin in 0.02 px steps.
      let marchT = -1;
      const maxT = reach * 2;
      for (let t = 0; t <= maxT; t += 0.02) {
        if (surface.inside(ox - t * dx, oy - t * dy, oz - t * dz)) {
          marchT = t;
          break;
        }
      }
      const hit = surface.intersect(ox, oy, oz, -dx, -dy, -dz);
      if (hit) {
        hits++;
        assert.ok(
          marchT >= 0,
          `${kind} analytic hit t=${hit.t} but the march found none`
        );
        assert.ok(
          Math.abs(hit.t - marchT) <= 0.05,
          `${kind} analytic t=${hit.t} vs march t=${marchT}`
        );
        compared++;
      } else if (marchT >= 0) {
        assert.fail(`${kind} march hit t=${marchT} but intersect() returned null`);
      }
    }
    assert.ok(hits > 20, `${kind} should hit on many rays (${hits})`);
    assert.equal(compared, hits);
  }
});

test("shapes3d: withAlphaClip rejects surface points over transparent texels", () => {
  const w = 8;
  const h = 8;
  const data = new Uint8ClampedArray(w * h * 4);
  // Only the top-left 2x2 texels are opaque.
  for (const [u, v] of [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ]) {
    const idx = (v * w + u) * 4;
    data[idx] = 255;
    data[idx + 1] = 0;
    data[idx + 2] = 0;
    data[idx + 3] = 255;
  }
  const base = buildShapeSurface(
    normalizeSpriteShape(
      { kind: "sphere", sizeX: 16, sizeY: 16, sizeZ: 16 },
      OPAQUE,
      { width: w, height: h }
    ),
    { width: w, height: h },
    1
  );
  const clipped = withAlphaClip(base, data, w, h, 1);
  // Texel (0,0) centre: u=0,v=0 -> shape space (-3.5,-3.5).
  assert.equal(base.inside(-3.5, -3.5, 0), true);
  assert.equal(clipped.inside(-3.5, -3.5, 0), true);
  // Texel (6,6) is transparent.
  assert.equal(base.inside(2.5, 2.5, 0), true);
  assert.equal(clipped.inside(2.5, 2.5, 0), false);
  // The convex entry bracket and the face metadata are preserved.
  const hit = clipped.intersect(-3.5, -3.5, 40, 0, 0, -1);
  assert.ok(hit);
  assert.equal(clipped.kind, "sphere");
  assert.equal(clipped.faceCount, base.faceCount);
  assert.deepEqual(clipped.bounds, base.bounds);
});

test("shapes3d: card and triangleCard are two-sided planes with decal regions", () => {
  const card = build("card");
  const front = card.intersect(0, 0, 10, 0, 0, -1);
  const back = card.intersect(0, 0, -10, 0, 0, 1);
  assert.ok(front && back);
  assert.equal(card.faceRegion(front.face), "front");
  assert.equal(card.faceRegion(back.face), "back");
  const n: [number, number, number] = [0, 0, 0];
  card.faceNormal(front.face, n);
  assert.deepEqual(n, [0, 0, 1]);
  card.faceNormal(back.face, n);
  assert.deepEqual(n, [0, 0, -1]);
  // Rays parallel to the plane miss it.
  assert.equal(card.intersect(0, 0, 0, 1, 0, 0), null);

  const tri = build("triangleCard");
  assert.ok(tri.intersect(0, 6, 10, 0, 0, -1));
  assert.equal(tri.intersect(7.5, 6, 10, 0, 0, -1), null);
  // Apex down flips the triangle vertically: the wide base moves to the top
  // and the apex to the bottom.
  const flipped = build("triangleCard", { apex: "down" });
  assert.ok(flipped.intersect(0, -6, 10, 0, 0, -1));
  assert.ok(flipped.intersect(0, 6, 10, 0, 0, -1));
  assert.equal(flipped.intersect(3, 6, 10, 0, 0, -1), null);
  assert.equal(flipped.intersect(0, -8.5, 10, 0, 0, -1), null);
});

test("shapes3d: wedge slope raises the ramp on the back edge", () => {
  // The ramp runs from the front-bottom edge (z=+8, y=+8) up to the back-top
  // edge (z=-8, y=8-16*slope); the material sits below that line.
  const rampY = (slope: number, z: number): number =>
    8 + ((8 - z) * (8 - 16 * slope - 8)) / 16;
  for (const slope of [0.2, 0.5, 1]) {
    const wedge = build("wedge", { slope });
    for (const z of [-6, 0, 6]) {
      const yTop = rampY(slope, z);
      assert.equal(
        wedge.inside(0, Math.min(7.9, yTop + 0.3), z),
        true,
        `slope=${slope} z=${z} just below the ramp`
      );
      assert.equal(
        wedge.inside(0, yTop - 0.3, z),
        false,
        `slope=${slope} z=${z} just above the ramp`
      );
    }
  }
  // A steeper slope fills more of the back, so its back is taller.
  const shallow = build("wedge", { slope: 0.2 });
  const steep = build("wedge", { slope: 0.8 });
  assert.equal(steep.inside(0, 0, -7), true);
  assert.equal(shallow.inside(0, 0, -7), false);
});

test("shapes3d: defaults object is complete and frozen defaults are stable", () => {
  assert.equal(SPRITE_SHAPE_DEFAULTS.kind, "slab");
  assert.equal(SPRITE_SHAPE_DEFAULTS.segments, 12);
  assert.equal(SPRITE_SHAPE_DEFAULTS.rings, 8);
  assert.equal(SPRITE_SHAPE_DEFAULTS.mapping, "decal");
  assert.equal(SPRITE_SHAPE_DEFAULTS.clipToAlpha, false);
});
