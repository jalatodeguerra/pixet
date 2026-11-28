# Pixet — Sprite-to-3D Shape Library (Phase 1 Implementation Plan)

> **Status**: plan only — no production code written.
> **Hand-off note**: read §0 before touching code. Work milestone by milestone (`S0` → `S7`). Every milestone must end green on §0.4. Phase 1 is CPU-only; the mesh/export half of the feature is deliberately deferred to `S8` (optional).
> **Decisions confirmed with the user**: (1) *phased hybrid* — extend the CPU 2.5D renderer now, emit real meshes later; (2) shape set = slab, stack, card/plane, triangle card, sphere, ellipsoid, icosphere, capsule, cylinder, cone, prism (triangular prism), pyramid, wedge — **no torus**; (3) sprite mapping = **wrap skin by default plus a per-shape “Clip to Alpha” toggle**.

---

## 0. Context & Rules

### 0.1 What “Sprite to 3D” is today (verified end-to-end)

The feature lives in the **`sprite25d` workspace** (`Sprite Extrude` / `Sprite Stack` / `Rig Preview`, `src/engine/model3d/studio3dModes.ts:36-64`). There is **no mesh and no Three.js** anywhere in that path — a sprite is turned into 3D by **ray-marching a volumetric extrusion** per output pixel and writing a `PixelBuffer`.

| Stage | File / symbol | What happens today |
|---|---|---|
| Mode list | `src/engine/model3d/studio3dModes.ts:36-64` `STUDIO3D_FLAT_MODES` | `extrude` → `spriteMode:"extruded"`, `stack`, `rigPreview`; lowpoly entries are a different workspace |
| Store state | `src/store/editorStore.ts:285-378` `Studio3DState`, defaults `:380-473` | flat fields: `mode`, `depthProfile:"slab"` (`:411`), `extrudeDepth:4` (`:412`), `sliceSpacing`, `supersample:true`, lighting fields… mutated only through `patchStudio3D` (`:1611`) |
| Source gathering | `src/components/studio3d/studio3dActions.ts:85-224` `collectStudio3DSources` | composites visible layers → `singleSource: PixelBuffer`, plus `backSourceBuffer`, left/right/top/bottom side buffers, `heightMapBuffer`, `normalMapBuffer`, `stackSlices`, per-frame timeline buffers |
| Options mapping | `studio3dActions.ts:318-497` `renderStudio3DPreviewBuffer` | builds `Rotate25DOptions` (`opts25d`, `:444-496`) or `SpriteStackOptions` (`:396-422`) |
| **Geometry (today)** | `src/engine/tools/rotate3d.ts:445` `render25DSprite(src, opts)` | Per output pixel: build a camera ray, move to local sprite space via `Rᵀ` (`:1090-1103`), clip the ray against the opaque AABB (`:1116-1175`), then **march** in `stepSize = min(0.45, 0.5/sampleScale)` steps (`:679`, `:1182-1227`) with 3-step binary refinement. `sampleSolidAt(x,y,z)` (`:711-771`) is the entire “geometry”: *inside = sprite alpha at texel `(x,y)` is > 0 and `|z| ≤ halfDepth · thicknessMap[texel]`*. So the body is a **per-pixel column of depth `extrudeDepth`** — i.e. exactly one shape: an alpha-extruded slab. `DepthProfile` (`:19`, `buildThicknessMap` `:538`) only reshapes that column: `slab` (flat), `bevel`, `pillow`, `heightmap` (luminance-scaled) |
| Depth 0 | `rotate3d.ts:1105-1114` | `extrudeDepth === 0` → a single plane intersect at `z = 0` (a flat card) |
| Shading | `rotate3d.ts:822-1050` `shadeHit` | Normal from the thickness-map Sobel gradient (`:869-878`), front/back `±Z` for caps, silhouette edge normal on side walls (`:857-868`); point/spot/sun light with attenuation, cel quantization, spec, rim, depth-shade cue; `renderPass` `lit`/`normal`/`height`/`depth` |
| Side walls | `rotate3d.ts:773-820` `sampleSideWallColor` | left/right/top/bottom layer buffers, mirror-right-from-left, solid `sideColor` |
| Post | `applyPixelOutline` + `applyPixelCleanup` (palette lock, orphan removal, hole fill) via `buildStudio3DCleanup` `studio3dActions.ts:225` | pixel-art crispness, palette containment |
| Second shape | `rotate3d.ts:1333` `renderSpriteStack(slices, opts)` | the only other “shape”: bottom-to-top slice column |
| Turntable / apply | `rotate3d.ts:1781-1848` `bakeTurntableFrames`, `studio3dActions.ts:539` `applyStudio3DToCurrentFrameAction`, `:596` `bakeStudio3DTurntableAction` | spreads `opts25d` (`...options.opts25d`) — **any new option flows through for free** |
| Maps | `studio3dActions.ts:834` / `:905` map-layer generation | normal/height/depth maps from the rendered buffer |
| Viewport | `src/components/studio3d/Studio3DViewport.tsx:263-281` (memo render), `:298-452` (canvas blit, `imageSmoothingEnabled = false`), `:648-655` (`lowpoly3d` → `ThreeViewport`, **everything else → 2D canvas**), `:626-631` mode label, `:411-412` floor-shadow size from `extrudeDepth` | CPU preview only |
| UI | `src/components/studio3d/Studio3DSidebar.tsx:512-622` “Group 3: Extrusion / Stack”, `Studio3DToolOptionsBar.tsx`, `Studio3DToolRail.tsx` (grid buttons only for sprite25d) | where the shape picker goes |
| Tests | `tests/rotate3d.test.ts` (26 tests: depth profiles `:169`, lighting `:247`, sides `:1305`, passes `:1148`, palette lock `:444`, watertight 90° views `:941`), `tests/engine.test.ts:618` (`render25DSprite` identity + extruded silhouette), `tests/studio3dModes.test.ts` | existing safety net |

**Shapes supported today: exactly two** — the alpha-extruded slab (with 4 depth profiles, `extrudeDepth` 0–16 px) and the sprite slice stack. A new shape plugs in at **`sampleSolidAt` (`rotate3d.ts:711`)** (the solid test) and at **`shadeHit`'s normal block (`rotate3d.ts:843-927`)**; the three surrounding stages (ray setup, march/refine, shading/lighting/post) are shape-agnostic and must stay so.

> The lowpoly workspace has an unrelated mesh primitive library (`src/engine/model3d/primitives.ts:17-26` `PrimitiveKind`, `:45` `PRIMITIVE_CATALOG`, `:670` `createPrimitiveNode`, `:106-108` `clampSegments` 3–16), with builders for plane, crossBillboard, wedge, prism, cylinder, cone, pyramid, icosphere. It has **no** sphere/torus/capsule and no sprite texturing. Phase 1 does not touch it; `S8` maps our shape descriptors onto it.

### 0.2 Locked architectural decisions

1. **Pure shape core.** All shape mathematics goes in one new React-free module, `src/engine/tools/shapes3d.ts`, with explicit `.ts` relative imports (required by `node --test`). No Three.js, no store, no DOM. `rotate3d.ts` only *calls* it.
2. **`shape` is optional and defaults to the current slab.** With `opts.shape` absent or `kind:"slab"` with default parameters, `render25DSprite` must be **byte-identical** to today (asserted by a golden digest, see `S1`). Existing callers (`PixelEngine` rig path, `bakeTurntableFrames`, `tests/engine.test.ts:618`) must not change behaviour.
3. **Geometry = analytic closed surfaces, not a voxel crawl.** Every proposed primitive is convex, so:
   - *Polyhedra* (prism, pyramid, wedge, triangular card, faceted cylinder/cone/icosphere) are an **intersection of half-spaces** `nᵢ·p ≤ dᵢ`; ray entry/exit is solved by **analytic plane clipping** (`tEnter = max`, `tExit = min`) — exact front surface, no march, no striping.
   - *Quadrics* (sphere, ellipsoid, capsule) use the **analytic ray-quadric / ray-capsule solve**.
   - The existing **march is kept only as the fallback** for non-convex solids created by `clipToAlpha` (intersection with the sprite silhouette prism) — where no closed-form entry exists.
   This is both cheaper and more robust than marching a general field, and it removes the “gap/stripe at grazing angles” class of bug that `tests/rotate3d.test.ts:1009` already guards for slabs.
4. **Segment counts are facet counts, and shading facets are pixel-snapped.** `segments` (azimuth) and `rings` (latitude) decide how many discrete surface planes the analytic solid is built from; the face index is computed from the **hit position rounded to the sprite texel grid**, so facet edges land on whole pixels and never shimmer during orbit.
5. **Pixel-art style preservation, non-negotiably:** nearest-texel sampling only (`Math.floor` into the sprite data, as today at `rotate3d.ts:715-716`); shape dimensions expressed in **sprite pixels** so texel density stays ≈1:1; palette lock / orphan removal / hole fill / 1 px outline unchanged (`applyPixelCleanup`, `applyPixelOutline`); quantized shading via the existing `celSteps`; no gradients, no AA, no smooth normals by default (`facetShading: true`).
6. **Wrap + Clip are orthogonal.** `mapping: "wrap" | "decal"` decides *where texels come from* (`wrap` = per-surface UV, `decal` = screen-projected `(x,y)`, which reproduces today's slab look and reuses `backSource`/`mirrorBack`); `clipToAlpha` decides *whether the solid is cut to the sprite silhouette* (emboss). Both defaults keep slab unchanged (`decal` + `clipToAlpha:false` for `slab`).
7. **Stack and Rig are untouched.** `renderSpriteStack` and the rig compositing path (`PixelEngine.compositeRigFrame`) do not gain shapes in Phase 1.

### 0.3 Hard rules (house style, unchanged from previous plans)

1. **UI style (strictly enforced)**: flat neutral dark-gray using the exact tokens in `src/styles/theme.css:2-37` — `--bg-root:#141414`, `--bg-panel:#1a1a1a`, `--bg-surface:#202020`, `--bg-elevated:#272727`, `--bg-hover:#303030`, `--border-subtle:#2b2b2b`, `--border-strong:#3d3d3d`, `--text-primary:#e8e8e8`, `--text-secondary:#9e9e9e`, `--text-muted:#6e6e6e`, `--accent:#4c8bf5`, `--accent-hover:#5e97f6`, `--accent-soft:rgba(76,139,245,.16)`, `--danger:#e05d6f`, `--font-mono`, `--radius-sm:0px`, `--radius-md:0px`. **0 px border-radius, no box-shadow, no text-shadow, no backdrop-filter, no gradients, no glows.**
2. **Reuse existing classes**, do not invent a new CSS family: `rotate3d-group`, `rotate3d-group-title`, `rotate3d-slider-row`, `rotate3d-val`, `rotate3d-toggles` (`src/styles/layout.css:1492-1586`), `modal-field` (`:1244`), `palette-select` (`:1043`), `modal-checkbox`, `mini-btn`, `icon-action-btn`. If a new rule is genuinely needed, add it to `layout.css` under the `rotate3d-*` prefix — never a new shadowy/rounded variant.
3. **Engine purity**: everything under `src/engine/**` is React-free, uses explicit `.ts` relative imports, `strict`, `noUnusedLocals`, `noUnusedParameters`, **no `any`**.
4. **No behaviour change on the default path.** Anything that cannot be expressed must be rejected in `normalizeSpriteShape()` rather than silently clamped inside the render loop.
5. **Do not weaken existing tests.** `tests/rotate3d.test.ts`, `tests/engine.test.ts`, `tests/studio3dModes.test.ts`, `tests/rig3d.test.ts`, `tests/rotate3d.test.ts` side/source tests must stay green as written.

### 0.4 Definition of Done (every milestone)

```bash
rg -n "box-shadow|text-shadow|backdrop-filter|border-radius:\s*[1-9]" src/styles/   # must print nothing
node --test tests/shapes3d.test.ts tests/rotate3d.test.ts tests/engine.test.ts tests/studio3dModes.test.ts
pnpm run build                                                                      # tsc && vite build, 0 errors
```

At `S6` (and again at `S8` if taken) also run the full suite: `node --test tests/*.test.ts`.

---

## 1. Proposed shape library

Twelve selectable primitives (plus the untouched Stack mode). All dimensions are **sprite pixels**, `x` right, `y` down, `z` toward the viewer (the renderer's existing convention), inscribed in the sprite's opaque bounding box by default (`rotate3d.ts:586-601`).

| # | Shape id | Label | Solid test | Surface normal | Wrap UV | Segment-ish params |
|---|---|---|---|---|---|---|
| 1 | `slab` | Slab (extruded sprite) | **unchanged**: alpha column ∩ `|z| ≤ d/2·profile` | unchanged (Sobel gradient / silhouette edge) | decal `(x,y)` | `sizeZ` = Thickness 0–16, depth profile |
| 2 | `card` | Card / Plane | `z = 0`, two-sided | `±Z` | decal | — (Thickness 0) |
| 3 | `triangleCard` | Triangle Card | 2-D triangle in XY (base on the bottom edge, apex on the top edge), two-sided | `±Z` | decal | `apex` up/down |
| 4 | `sphere` | Sphere | `x²+y²+z² ≤ r²`, `r = min(sx,sy,sz)/2` | `p / r` | `u = (atan2(x, z)/2π + 0.5)·W`, `v = (y/(2r) + 0.5)·H` (seam at −Z, wrapped) | `segments` 3–24, `rings` 2–16, `facetShading` |
| 5 | `ellipsoid` | Ellipsoid | `(x/rx)²+(y/ry)²+(z/rz)² ≤ 1` | `(x/rx², y/ry², z/rz²)` normalized | same, per-axis | `segments`, `rings`, `facetShading` |
| 6 | `icosphere` | Icosphere | intersection of 20 (`subdiv 0`) or 80 (`subdiv 1`) half-spaces from the golden-ratio icosahedron, scaled per axis | face plane normal (flat by construction) | per-face cell of a `5×4` (or `10×8`) UV grid + barycentric corner mapping, seam-unwrapped like `primitives.ts:570` | `subdiv` 0/1, `facetShading` on |
| 7 | `capsule` | Capsule | `dist(p, (0, clamp(y, −L, L), 0)) ≤ r` | `(x, y−clamp, z)/r` | `u` from azimuth, `v` from arc length over `[−L−r, L+r]` so the caps do not pinch | `segments`, `rings` (cap bands) |
| 8 | `cylinder` | Cylinder | `segments` side planes (elliptic X/Z) + optional `±Y` caps | side facet normal / `±Y` | side: `u = ((i + t)/N)·W`, `v` from `y`; caps: disc → `(x,z)` | `segments` 3–24, `caps` |
| 9 | `cone` | Cone | `segments` side planes + base plane | side / base | side: azimuth `u`, `v` apex→base; base disc | `segments`, `apex`, `caps` |
| 10 | `prism` | Prism (N-gon) | `segments`-gon extruded along Y (`segments = 3` ⇒ **triangular prism**) | per face | per face planar | `segments`, `caps` |
| 11 | `pyramid` | Pyramid | `segments`-gon base + apex (default 4) | per face | per face planar; base disc | `segments`, `apex` |
| 12 | `wedge` | Wedge / ramp | 6-vertex right triangular prism (5 faces), matches `primitives.ts:244` | per face | per face planar | `slope` 0–1, `apex` |

*Note for the implementer:* `triangleCard`, `prism` and `wedge` are all the same generic `convexFromPlanes(faces)` builder with different face lists — build **one** plane-intersection core and express every polyhedron as data. The quadrics (4, 5, 7) share a `convexFromQuadric` path with per-axis radii.

### 1.1 User-facing parameters

Global (all shapes): `shape` (select), `Auto size from sprite` toggle + `Size X / Y / Z` (px, 1–96, default = opaque bounds; `Z` doubles as Thickness for slab/card), `Segments` (3–24, default 12), `Rings` (2–16, default 8), `Flat facets` (default on), `Mapping` (`wrap` | `decal`), `Clip to Alpha` (default off).

Per shape, only the relevant rows are rendered (a pure `shapeParamFlags(kind)` in `shapes3d.ts` drives the gating, so it is unit-testable):

| Shape | Extra rows shown | Rows hidden that are shown today |
|---|---|---|
| `slab` | Depth Profile, Thickness, Height-Map Layer (unchanged) | Size X/Y/Z, Segments, Rings, Mapping |
| `card`, `triangleCard` | Size X/Y, Apex (triangle only), Mapping (=decal fixed) | Thickness, profile, Segments |
| `sphere`, `ellipsoid` | Size X/Y/Z, Segments, Rings, Flat facets, Mapping, Clip to Alpha | Depth Profile, Height-Map Layer, side-face pickers |
| `icosphere` | Size X/Y/Z, Subdiv, Clip to Alpha | Segments/Rings (fixed by subdiv), profile |
| `capsule` | Size X/Y/Z, Segments, Rings, Mapping, Clip | profile, side pickers |
| `cylinder`, `cone`, `prism`, `pyramid`, `wedge` | Size X/Y/Z, Segments (+ Caps for cylinder/cone/prism, Apex for cone/pyramid, Slope for wedge), Flat facets, Mapping, Clip, side-face pickers (decal only) | profile, Height-Map Layer |

`extrudeDepth` keeps its meaning as **`sizeZ` when `shape === "slab"`**, so nothing about the existing slab wiring moves.

### 1.2 What plays badly and how it is handled

- **Side-face layer pickers** (`leftSideChoice` … `bottomSideChoice`, `mirrorRightFromLeft`, `sideColorHex`) only make sense for axis-aligned faces. Rule: they apply for `slab`, `card`, `triangleCard`, `prism`, `wedge`, `pyramid`, `cylinder` caps when `mapping === "decal"`; for round bodies the sides come from the mapped texel, falling back to `sideColor` only if the texel is transparent. The pickers are greyed out (not removed) otherwise, with `mode-hint` text explaining why.
- **Depth profiles** (`bevel`/`pillow`/`heightmap`) are slab-only in Phase 1. `heightmap` as a *per-texel radius modulation* of a shape is a nice creative option but non-convex → march-only → deferred (documented in “not in scope”).
- **Normal maps** are tangent-space and front-facing. For `decal`/`slab` the existing code path is unchanged; for `wrap` a TBN is derived from the UV mapping's finite differences (`dP/du`, `dP/dv`) in `S4`. Until then `useNormalLayer` is silently ignored for `wrap`.

---

## 2. Architecture

### 2.1 New / touched files

```text
src/engine/tools/shapes3d.ts          (new)  pure shape core: catalog, params, normalize, solids, UV/normal/region, plane+quadric solvers
src/engine/tools/rotate3d.ts          (+~350) Rotate25DOptions.shape; surface build; analytic intersect; sampleSolidAt/shadeHit dispatch; bounds/auto-fit/floor hooks
src/components/studio3d/studio3dActions.ts (+~40) map Studio3DState.shape* → Rotate25DOptions.shape
src/store/editorStore.ts              (+~25) 11 shape fields + defaults; resetStudio3DCamera untouched
src/components/studio3d/Studio3DSidebar.tsx (+~200) "Shape" group replacing/extending Group 3, gated rows
src/components/studio3d/Studio3DToolOptionsBar.tsx (+~15) shape name chip + "Clip" toggle
src/components/studio3d/Studio3DViewport.tsx (+~10) mode label shows the shape; floor shadow uses shape size
src/styles/layout.css                 (+~15)  optgroup + shape-row tweaks under rotate3d-* (0px radius)
tests/shapes3d.test.ts                (new)  shape core unit suite
tests/rotate3d.test.ts                (+~10 tests) renderer integration
tests/studio3dShapes.test.ts          (new)  catalog/UI gating/patch normalization
[S8] src/engine/model3d/shapeMesh.ts  (new)  PolyMeshData emission for export ("Send to Model")
```

### 2.2 Shape core API (`src/engine/tools/shapes3d.ts`)

```ts
export type SpriteShapeKind =
  | "slab" | "card" | "triangleCard"
  | "sphere" | "ellipsoid" | "icosphere" | "capsule"
  | "cylinder" | "cone" | "prism" | "pyramid" | "wedge";

export type SurfaceRegion = "front" | "back" | "side" | "cap" | "base";

export interface SpriteShapeOptions {
  kind: SpriteShapeKind;
  sizeX: number; sizeY: number; sizeZ: number; // px; 0 = auto from opaque bounds
  segments: number;   // 3..24
  rings: number;      // 2..16
  subdiv: 0 | 1;      // icosphere
  apex: "up" | "down";
  slope: number;      // 0..1 wedge
  caps: boolean;
  facetShading: boolean;
  mapping: "wrap" | "decal";
  clipToAlpha: boolean;
}

export const SPRITE_SHAPE_CATALOG: ReadonlyArray<{
  kind: SpriteShapeKind; label: string; group: "Flat" | "Round" | "Angular";
  defaults: Partial<SpriteShapeOptions>;
}>;

/** Clamp + fill defaults. Zero-size inputs resolve against the opaque sprite box. */
export function normalizeSpriteShape(
  raw: Partial<SpriteShapeOptions> | undefined,
  opaque: { minU: number; maxU: number; minV: number; maxV: number },
  format: { width: number; height: number }
): SpriteShapeOptions;

/** Which sidebar rows a kind owns (pure, drives UI gating). */
export function shapeParamFlags(kind: SpriteShapeKind): {
  segments: boolean; rings: boolean; subdiv: boolean; apex: boolean;
  slope: boolean; caps: boolean; mapping: boolean; profile: boolean; sideSources: boolean;
};

export interface ShapeSurface {
  readonly kind: SpriteShapeKind;
  readonly bounds: { minX: number; maxX: number; minY: number; maxY: number;
                     minZ: number; maxZ: number };
  /** Convex half-space / quadric interior test (local px, y down). */
  inside(x: number, y: number, z: number): boolean;
  /** Exact first-hit parameter along a local-space ray, or null. Convex, closed shapes only. */
  intersect(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number):
    { t: number; face: number } | null;
  /** Index of the boundary face owning a (near-)surface point; -1 for smooth quadrics. */
  faceAt(x: number, y: number, z: number): number;
  faceNormal(face: number, out: [number, number, number]): void;
  /** Smooth normal when `facetShading === false`; otherwise quantized to the facet grid. */
  normalAt(x: number, y: number, z: number, out: [number, number, number]): void;
  /** Sprite texel coordinates for `mapping === "wrap"`; null for decal shapes. */
  surfaceUv(x: number, y: number, z: number): [number, number] | null;
  faceRegion(face: number): SurfaceRegion;
}

export function buildShapeSurface(
  shape: SpriteShapeOptions,
  format: { width: number; height: number },
  sampleScale: number
): ShapeSurface;

/** Wrap a surface so the solid is intersected with the sprite silhouette prism. */
export function withAlphaClip(
  surface: ShapeSurface, srcData: Uint8ClampedArray, sw: number, sh: number,
  sampleScale: number
): ShapeSurface;
```

Internal builders: `convexFromPlanes(faces: PlaneFace[])`, `convexFromQuadric(radii)`, `convexFromCapsule(r, halfLength)`, `icosahedronPlanes(subdiv)`, `textureWrap(...)`.

### 2.3 Renderer integration (`rotate3d.ts`)

1. **Option plumbing** (`Rotate25DOptions:23-69`): add `shape?: SpriteShapeOptions`. Nothing else in the struct changes.
2. **Surface build** (near `:465-546`, after `extrudeDepth` clamping): `const surface = opts.shape && opts.shape.kind !== "slab" ? buildShapeSurface(...) : null;` (slab keeps the legacy path verbatim — that is the byte-identical guarantee).
3. **Bounds** (`:624-629`): when `surface`, `boxMin/Max*` come from `surface.bounds` instead of the opaque box, so `autoFitBounds` (`:639-675`) and the ray-AABB clip (`:1116-1175`) stay correct for round bodies.
4. **Hit test** (`:1116-1182`): when `surface` is convex (i.e. `!clipToAlpha`), replace the march with `surface.intersect(...)`; keep `stepSize` march + binary refine only for the alpha-clipped case. This is the single biggest correctness *and* performance win.
5. **`sampleSolidAt`** (`:711-771`): add a branch — compute `(u,v)` from `surface.surfaceUv(hit)` (wrap) or `(x,y)` (decal), then run the *existing* front/back/side buffer resolution and alpha test on that texel. Everything downstream (texel fetch, mirror-back, EPX scaling, thickness) is reused unchanged.
6. **`shadeHit`** (`:843-927`): when `surface`, take the normal from `surface.normalAt()` / `faceNormal(faceAt())` instead of the Sobel/thickness block; `isSideWall` becomes `surface.faceRegion(face) === "side"`. Lighting, cel steps, rim, spec, depth cue (`:929-1050`) are untouched. `renderPass: "depth"` should use the surface hit `z` rather than the slice position.
7. **Post** (`:1429+` outline, cleanup): untouched — palette lock, orphan removal, hole fill and 1 px outline keep working identically, which is what keeps the shapes “pixel-art”.
8. **Turntable/bake**: no change needed (`bakeTurntableFrames:1815-1848` spreads `opts25d`); add one regression test that a shaped turntable yields N frames with differing coverage.

### 2.4 Store & UI

Store (`editorStore.ts:285-378` + defaults `:380-473`), flat like every existing field:

```ts
shape: SpriteShapeKind;      // "slab"
shapeAutoSize: boolean;      // true
shapeSizeX: number; shapeSizeY: number; shapeSizeZ: number; // 0 = auto
shapeSegments: number;       // 12
shapeRings: number;          // 8
shapeSubdiv: 0 | 1;          // 0
shapeApex: "up" | "down";    // "up"
shapeSlope: number;          // 0.5
shapeCaps: boolean;          // true
shapeFacetShading: boolean;  // true
shapeMapping: "wrap" | "decal"; // "wrap" for non-slab; slab forces decal internally
shapeClipToAlpha: boolean;   // false
```

No persistence/migration concern: `Studio3DState` is session state — it is not written to `.pixet`/project files (no `studio3d` reference in `src/engine/io/projectBridge.ts`). `patchStudio3D` (`:1611`) needs no change; `studio3dActions.ts` `opts25d` gains one `shape: buildShapeOptionsFromState(s)` call.

Sidebar: convert Group 3 into “Shape & Extrusion” (`Studio3DSidebar.tsx:512-622`), keeping the existing extrusion block *inside* the `slab` branch so nothing moves for current users. Pattern to copy exactly:

```tsx
<div className="rotate3d-group">
  <div className="rotate3d-group-title">Shape</div>

  <label className="modal-field">
    <span>Primitive</span>
    <select
      className="palette-select"
      value={studio3d.shape}
      onChange={(e) => patchStudio3D({ shape: e.target.value as SpriteShapeKind })}
    >
      <optgroup label="Flat">
        <option value="slab">Slab (Extruded Sprite)</option>
        <option value="card">Card / Plane</option>
        <option value="triangleCard">Triangle Card</option>
      </optgroup>
      <optgroup label="Round">
        <option value="sphere">Sphere</option>
        <option value="ellipsoid">Ellipsoid</option>
        <option value="icosphere">Icosphere</option>
        <option value="capsule">Capsule</option>
      </optgroup>
      <optgroup label="Angular">
        <option value="cylinder">Cylinder</option>
        <option value="cone">Cone</option>
        <option value="prism">Prism (Triangular)</option>
        <option value="pyramid">Pyramid</option>
        <option value="wedge">Wedge</option>
      </optgroup>
    </select>
  </label>

  {flags.segments && (
    <label className="rotate3d-slider-row">
      <span>Segments</span>
      <input
        type="range" min={3} max={24} step={1}
        value={studio3d.shapeSegments}
        onChange={(e) => patchStudio3D({ shapeSegments: Number(e.target.value) })}
      />
      <span className="rotate3d-val">{studio3d.shapeSegments}</span>
    </label>
  )}
  {/* … rings / size X-Y-Z / apex / slope / caps follow the same two blocks … */}

  <label className="modal-checkbox">
    <input type="checkbox" checked={studio3d.shapeClipToAlpha}
      onChange={(e) => patchStudio3D({ shapeClipToAlpha: e.target.checked })} />
    <span>Clip to Alpha (emboss)</span>
  </label>
</div>
```

Also: `Studio3DViewport.tsx:626-631` mode label becomes the shape label (e.g. `2.5D Sphere`), floor-shadow radius at `:411-412` uses `shapeSizeZ` instead of `extrudeDepth`, and `Studio3DToolOptionsBar` gets a read-only shape chip plus the `Clip to Alpha` toggle. No new keyboard shortcuts in Phase 1 (documented as intentionally avoided — the sprite25d workspace has no letter-shortcut branch today, and adding one risks colliding with Draw shortcuts in `App.tsx`).

---

## 3. Milestones

| Milestone | Depends on | Size | Touches |
|---|---|---|---|
| `S0` — Baseline & shape core | — | L | `shapes3d.ts` (new), `tests/shapes3d.test.ts` (new) |
| `S1` — Renderer plumbing + flat shapes | S0 | M | `rotate3d.ts`, `tests/rotate3d.test.ts` |
| `S2` — Round shapes (sphere/ellipsoid/icosphere) | S1 | L | `shapes3d.ts`, `rotate3d.ts`, tests |
| `S3` — Angular shapes + capsule | S2 | M | `shapes3d.ts`, `rotate3d.ts`, tests |
| `S4` — Mapping, clipping, passes, side rules | S3 | L | `shapes3d.ts`, `rotate3d.ts`, `studio3dActions.ts`, tests |
| `S5` — Store, sidebar, gating, presets | S4 | M | `editorStore.ts`, `Studio3DSidebar.tsx`, `Studio3DToolOptionsBar.tsx`, `Studio3DViewport.tsx`, `layout.css`, `tests/studio3dShapes.test.ts` |
| `S6` — Bake/apply/maps, performance, QA | S5 | M | `studio3dActions.ts`, `rotate3d.ts`, full suite |
| `S7` (optional) — Mesh emission & export | S6 | L | `src/engine/model3d/shapeMesh.ts` (new), `Model3DSidebar.tsx`, exporter tests |

```mermaid
flowchart LR
  S0[S0 shape core] --> S1[S1 plumbing + flat]
  S1 --> S2[S2 round]
  S2 --> S3[S3 angular + capsule]
  S3 --> S4[S4 mapping/clip/passes]
  S4 --> S5[S5 store + UI]
  S5 --> S6[S6 bake/perf/QA]
  S6 --> S7[S7 optional mesh export]
```

### Milestone `S0` — Shape core (pure, no renderer change)

- `SPRITE_SHAPE_CATALOG` (12 entries, groups Flat/Round/Angular, `defaults`) + `normalizeSpriteShape()` (all clamps: size 1–96 px, `segments` 3–24, `rings` 2–16, `subdiv` 0/1, `slope` 0–1; `0`/absent size resolves to the opaque box, and if the sprite has no opaque pixels the shape collapses to a 1 px slab so `render25DSprite` still early-returns like today at `:620-622`).
- `shapeParamFlags()`; `ShapeSurface` interface; `convexFromPlanes`, `convexFromQuadric`, `convexFromCapsule`, `icosahedronPlanes`, `textureWrap`, `withAlphaClip`.
- Analytic ray entry: plane clipping for polyhedra, quadratic solve for quadrics, capsule solve for capsule.
- `tests/shapes3d.test.ts`: catalog/defaults/flags; per-kind inside/outside sample points; symmetry; every solid inside its own `bounds`; face counts (`cylinder segments=8 → 10 planes`, `icosphere subdiv0 → 20`, `wedge → 5`); normals unit-length and outward (`dot(n, p − center) > 0`); facet quantization yields exactly `segments` distinct azimuth normals; UV ranges inside `[0,W]×[0,H]`, seam continuity across ±π, no pole collapse; `withAlphaClip` rejects a transparent-texel surface point; `intersect()` agrees with a brute-force 0.02 px march on 500 random rays per kind.
- **DoD**: §0.4 + `node --test tests/shapes3d.test.ts`.

### Milestone `S1` — Renderer plumbing + flat shapes

- `Rotate25DOptions.shape`; surface build; `boxMin/Max` from `surface.bounds`; `sampleSolidAt`/`shadeHit` dispatch; keep the legacy slab path *literally untouched* behind `surface === null`.
- Flat kinds wired first: `slab` (regression), `card`, `triangleCard` (decals, two-sided, `backSource`/`mirrorBack` honoured).
- Golden-digest guard: hash the rendered buffer of three fixtures (16×16 sprite, 32×32, 64×64 with alpha holes) at yaw 28/pitch 20/roll 0, supersample on and off, `shape` absent — assert the digest recorded *before* the change.
- **DoD**: §0.4 + `node --test tests/rotate3d.test.ts` green with the new tests: card at 0°/180° shows the front/back sources, triangle card coverage shrinks to the triangle area, `autoFitBounds` on a card at 45° does not clip, slab digest unchanged.

### Milestone `S2` — Round shapes

- `sphere`, `ellipsoid`, `icosphere`; `segments`/`rings`/`subdiv`; `facetShading` (facet normal computed from the **rounded** hit position so facet edges are pixel-crisp); equirect wrap with the seam pushed to −Z (behind the default camera) and pole rows clamped to avoid texel stretching; icosphere per-face UV cells.
- Tests: sphere silhouette area ≈ `π r²` within 12 % and equal at yaw 0 / 90 / 45; no interior gaps at 85° yaw or 85° pitch (mirroring `tests/rotate3d.test.ts:1009`); ellipsoid with `ry > rx` is taller than wide; icosphere `subdiv 0` produces ≤ 20 flat shading bands vs. many for `facetShading:false`; wrap seam produces no full-height dark/duplicate column at yaw 180; normal pass (`renderPass:"normal"`) on a sphere is a smooth radial gradient (assert center ≈ `[128,128,255]`).
- **DoD**: §0.4.

### Milestone `S3` — Angular shapes + capsule

- `capsule`, `cylinder`, `cone`, `prism`, `pyramid`, `wedge` on the shared plane/quadric builders; `caps`, `apex`, `slope`.
- Tests: cylinder `segments=8` silhouette at yaw 0 has flat top and bottom rows and 8 visible facet bands; `segments=3` equals the triangular prism vertex-for-vertex in projection; cone apex pixel is a single pixel row; wedge slope raises coverage on one side; cap faces sample the disc mapping (no radial smear); capsule at `sizeY >> sizeX` renders as a stadium silhouette.

### Milestone `S4` — Mapping, clipping, passes, side rules

- `mapping:"wrap" | "decal"` end-to-end (decal reuses the existing `(x,y)` sampler and back/side buffers, which is also the slab regression path); `withAlphaClip` + the march fallback; `shapeParamFlags.sideSources` gating applied in `sampleSideWallColor` (`:773-820`); `faceRegion` rules from §1.2; TBN for wrap-mode normal maps; `renderPass:"depth"` from surface `z`; `height`/`normal` passes on shapes re-verified.
- Tests: `clipToAlpha` on a circle sprite yields ≈ the silhouette coverage (±2 px) while `wrap` without clip yields ≈ the primitive coverage; alpha-clipped shape renders deterministically (digest stable across 3 runs); side layer binned as `solid` tints only side regions; normal maps are ignored on wrap until TBN lands, then a tilted normal map changes the lit side's brightness.
- **DoD**: §0.4 + `node --test tests/rotate3d.test.ts tests/engine.test.ts`.

### Milestone `S5` — Store, UI, gating

- 11 store fields + defaults; `buildShapeOptionsFromState()` in `studio3dActions.ts`; sidebar “Shape & Extrusion” group with the exact classes from §2.4; options-bar chip; viewport mode label; floor-shadow size; greyed-out controls with `mode-hint` explanations; 4 presets (`Pixel Sphere 12`, `Low-Poly Capsule 8`, `Gem (Prism 6)`, `Card`) implemented as catalog `defaults` so no new CSS is needed.
- `tests/studio3dShapes.test.ts`: every catalog kind has defaults; `shapeParamFlags` matches the parameter table in §1.1 (table-driven); `normalizeSpriteShape` clamping; `buildShapeOptionsFromState` round-trip; sidebar option list is generated from the catalog (no hand-written duplicate list that could drift).
- **DoD**: §0.4 with the style grep in the command list + `pnpm run build`.

### Milestone `S6` — Bake, maps, performance, QA

- Verify `applyStudio3DToCurrentFrameAction` (`studio3dActions.ts:539`) and `bakeStudio3DTurntableAction` (`:596`) with shapes; per-frame map generation (`:834`, `:905`); `spinTimelineFrames`.
- Performance budget: 64×64 canvas, supersample on, `segments 16`, worst case `icosphere subdiv 1` — target ≤ 16 ms per preview frame on the dev machine; add an early-out (shape AABB reject before building closures, no `array.push` inside the loop, preallocated normal out-params). If the budget misses, ship a preview-quality flag that halves `rings`/`subdiv` during orbit drag only (never for bakes).
- Full suite + build; record the numbers in the milestone report.
- **DoD**: `node --test tests/*.test.ts` and `pnpm run build`.

### Milestone `S7` (optional) — Mesh emission & export

- `src/engine/model3d/shapeMesh.ts`: `buildShapeMesh(shape: SpriteShapeOptions, format): PolyMeshData` producing the *same* geometry the renderer evaluates (planes for polyhedra, `segments×rings` quads for quadrics), with `PolyFace.uvs` in sprite pixels taken from the same `surfaceUv` math, `flatShading: true`, `triSplit: "02"`, and outward winding validated like `primitives.ts:123-137`.
- UI: “Send to Model” button in the Shape group → creates a `ModelNode` (`kind:"mesh"`) in the lowpoly scene with the draw canvas as `ModelMaterial` (`source:{kind:"draw-canvas"}`), so the existing `sceneSync`/`retroMaterials`/`modelSpriteBaker` pipeline can render and export it (`glTF`/`obj`).
- Tests: for every kind, sample 50 face centroids — `inside()` is true within ε and `dot(faceNormal, normalAt) > 0.99`; UVs non-negative and inside the sprite; `syncModel3DScene` triangle counts match expectation; a GLB round-trip keeps the mesh watertight (`assertClosedOutwardMesh` helper already in `tests/model3d_meshops.test.ts`).
- **DoD**: full suite + build; export smoke test.

---

## 4. Risks & mitigations

| # | Risk | Impact | Mitigation |
|---|---|---|---|
| 1 | **Default-path regression** — a refactor of `sampleSolidAt`/`shadeHit` changes slab pixels and breaks `tests/engine.test.ts:618` or the palette-lock test (`rotate3d.test.ts:444`) | High | Legacy slab path kept branch-free (`surface === null`), golden digests captured *before* the change, `slab` never routed through `ShapeSurface` in Phase 1 |
| 2 | **Performance** — analytic per-pixel intersection is cheap, but the alpha-clip fallback still marches with a plane test per sample, and `icosphere subdiv 1` is 80 planes | High | Convex shapes use `intersect()` (no march); AABB reject first; `subdiv` capped at 1; caps `segments` at 24; measured budget in `S6`; preview-quality degradation only during drag |
| 3 | **Wrap seam & pole artifacts** at 1 px resolution (duplicated texel column at ±180°, stretch at poles) | Medium | Seam oriented to −Z; wrapped nearest fetch; pole rows clamped; `mirrorWrap` not needed in Phase 1 but the seam position is a catalog default so it can be tuned without code churn; explicit tests at 180° yaw in `S2` |
| 4 | **`clipToAlpha` holes look “chewed”** — a boolean cut exposes the far wall / background | Medium | Documented look (“emboss”); the cut is applied to the *silhouette prism* so the drawing stays readable; deterministic tests; a future `clipMode:"displace"` (height-mapped, non-convex) is listed as out of scope |
| 5 | **Semantic collisions** — `extrudeDepth` vs `sizeZ`, `depthProfile` for non-slab, side-face pickers on a sphere, floor-shadow size, `renderPass:"depth"` | Medium | `shapeParamFlags()` gating (tested), greyed-out controls with hints, `extrudeDepth` aliases `sizeZ` for slab, side sources restricted by `faceRegion`, floor shadow driven by `shapeSizeZ` |
| 6 | **Store field growth** (11 fields) and stale/clamped values | Low | `normalizeSpriteShape()` is the single clamp point, called by both the renderer and the UI; defaults keep the slab identical; session-only state (no file migration) |
| 7 | **Texel-density surprises** — a 16 px sprite wrapped on a 64 px sphere looks magnified/blurry even with nearest sampling | Medium | Shape size default = opaque sprite bounds (≈1:1 density today), explicit `Size` sliders, and a `mode-hint` stating texel density in the sidebar; nearest-only sampling guarantees no interpolation blur, only magnification |
| 8 | **Normal-map tangent space on curved surfaces** | Low | Ignored for `wrap` until `S4`'s TBN from `dP/du`, `dP/dv`; unchanged for `decal`/`slab` |
| 9 | **Engine purity / TS strictness** — `shapes3d.ts` must stay React-free with explicit `.ts` imports, zero `any`, no unused params | Low | `pnpm run build` in every milestone DoD; module has no imports at all in `S0` |
| 10 | **Scope creep into the mesh path** (`S7`) while Phase 1 is unfinished | Medium | `S7` is explicitly optional and comes last; the CPU path is the shipped feature |

### Out of scope for this plan

Torus (dropped by decision), per-texel heightmap modulation of shapes, animated/vertex-deformed shapes, sprite-stack shapes, rig-bone shapes, GPU/Three preview inside the sprite25d workspace, and keyboard shortcuts for shape cycling.

---

## 5. Test plan (summary)

| Suite | Status | Covers |
|---|---|---|
| `tests/shapes3d.test.ts` | new | catalog, `normalizeSpriteShape`, `shapeParamFlags`, per-kind `inside`/`bounds`/face counts, normals outward + unit, facet quantization, wrap UV range/seam/pole, `withAlphaClip`, `intersect` vs. brute-force march |
| `tests/rotate3d.test.ts` | extended (~10 tests) | golden digests for the untouched slab, card/triangle card front+back, sphere/ellipsoid/icosphere silhouettes and gap-free grazing angles, faceting band counts, cylinder/cone/prism/wedge/capsule silhouettes, `clipToAlpha` coverage, wrap-mode seam, normal/height/depth passes, turntable bake with a shape |
| `tests/studio3dShapes.test.ts` | new | store defaults, `buildShapeOptionsFromState`, sidebar option list generated from the catalog, parameter gating table |
| `tests/engine.test.ts`, `tests/rig3d.test.ts`, `tests/studio3dModes.test.ts`, `tests/export.test.ts` | unchanged | must stay green — they are the backward-compatibility contract |
| `tests/model3d_*.test.ts` | unchanged (`S7` extended) | mesh emission watertightness/UV/normals agreement with the implicit surface |

Manual QA checklist (recorded in the `S6` report): orbit-drag fluidity on a 64×64 sprite at every shape; single-step shape switching keeps the camera; turntable bake of 8 directions for a sphere and a prism has no flicker; palette lock keeps every output color inside the source palette; outline enabled produces a 1 px silhouette for all shapes; Apply-to-frame writes a cel that survives undo/redo.

---

## 6. Guidance for the implementing agent

1. Do not touch `renderSpriteStack` or the rig compositing path in this plan.
2. Land `S0` alone and get `tests/shapes3d.test.ts` green before touching `rotate3d.ts`; the shape core is where all the mathematics is testable and where mistakes are cheap to fix.
3. In `rotate3d.ts`, prefer **adding a branch at the top of `sampleSolidAt`/`shadeHit`** over rewriting them. The legacy slab body must stay readable next to the new path.
4. Capture the slab golden digests on the commit *before* your first `rotate3d.ts` edit — that is the only honest proof of “no behaviour change”.
5. Keep every new number in the store flat and clamped by `normalizeSpriteShape()`; never clamp inside the render loop.
6. If a milestone's DoD cannot pass without weakening an existing assertion, stop and report instead of adjusting the assertion.

---

## 7. Confirmed scope decisions

1. Pipeline: **phased hybrid** — CPU implicit shapes now (`S0`–`S6`), mesh emission + export later (`S7`).
2. Shape set: sphere, ellipsoid, icosphere, capsule, cylinder, cone, triangular prism, wedge/prism, plane/billboard card, flat triangle card, plus slab and stack kept as-is. **No torus.**
3. Mapping: wrap skin by default, with a per-shape **Clip to Alpha** toggle for the embossed look.
4. Segment counts drive facet counts, and facets are pixel-snapped so the flat-shaded low-poly look survives at sprite resolution.
5. All lighting, render passes, outline, pixel cleanup, Apply-to-frame and turntable bake keep running through the existing `PixelBuffer` path — that is the reason this design is low-risk.
