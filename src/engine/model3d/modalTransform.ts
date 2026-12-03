import { clonePolyMeshData } from "./Model3DEngine.ts";
import { vec3Add, vec3Cross, vec3Dot, vec3Length, vec3Normalize, vec3Scale, vec3Sub } from "./quatMath.ts";
import type { PolyMeshData, Vec2, Vec3 } from "./types.ts";

/**
 * Pure (React-free, three-free) math for Blender-style modal operators:
 * G (grab), R (rotate), S (scale), plus the scalar "distance" modals used by
 * inset and bevel. The viewport feeds in pointer positions and a camera basis;
 * this module returns a world-space operation that can then be applied to mesh
 * vertices (edit mode) or node transforms (object mode).
 */

export type ModalTransformKind = "grab" | "rotate" | "scale";
export type ModalAxis = "x" | "y" | "z";

export const MODAL_AXIS_VECTORS: Record<ModalAxis, Vec3> = {
  x: [1, 0, 0],
  y: [0, 1, 0],
  z: [0, 0, 1],
};

/** Camera basis in world space plus the world size of one screen pixel at the pivot depth. */
export interface ModalViewBasis {
  right: Vec3;
  up: Vec3;
  /** Direction the camera looks along (away from the viewer). */
  forward: Vec3;
  worldPerPixel: number;
}

export interface ModalResolveInput {
  kind: ModalTransformKind;
  /** Pivot position in viewport pixels. */
  pivotScreen: Vec2;
  /** Pointer position when the modal started (viewport pixels). */
  startPointer: Vec2;
  /** Current pointer position (viewport pixels). */
  pointer: Vec2;
  /** Unit world-space constraint axis, or null for free (view plane / view axis / uniform). */
  axis: Vec3 | null;
  /**
   * Plane lock (Shift+X/Y/Z): unit normal of the plane a grab / scale stays in. Grab moves freely
   * inside the plane; scale leaves the normal direction alone. Rotate uses it as its axis.
   */
  planeNormal?: Vec3 | null;
  /** Raw typed numeric buffer (see `appendTypedChar`). */
  typed: string;
  snap: boolean;
  /** Grab snap step in mesh pixels. */
  snapPx: number;
  /** Mesh pixels per world unit. */
  ppu: number;
  view: ModalViewBasis;
}

export type ResolvedModalOp =
  | {
      kind: "grab";
      /** World-space translation (world units). */
      translation: Vec3;
      /** Signed distance along the axis, or the in-plane magnitude when free (mesh px). */
      valuePx: number;
    }
  | {
      kind: "rotate";
      /** Unit world-space rotation axis. */
      axis: Vec3;
      angleRad: number;
    }
  | {
      kind: "scale";
      factor: number;
      /** When set, scale only along this world axis. */
      axis: Vec3 | null;
      /** When set, scale everything except along this world axis (plane lock). */
      planeNormal?: Vec3 | null;
    };

export const ROTATE_SNAP_DEG = 15;
export const SCALE_SNAP_STEP = 0.1;
const MIN_SCALE_START_DIST_PX = 4;

// ---------------------------------------------------------------------------
// Typed numeric input
// ---------------------------------------------------------------------------

/**
 * Applies one keystroke to a typed-number buffer. Accepts digits, `.` (once),
 * `-` (toggles the sign) and Backspace. Returns the new buffer, or null when
 * the key is not a numeric-entry key.
 */
export function appendTypedChar(typed: string, key: string): string | null {
  if (key === "Backspace") return typed.slice(0, -1);
  if (key === "-") return typed.startsWith("-") ? typed.slice(1) : `-${typed}`;
  if (key === ".") return typed.includes(".") ? typed : `${typed}.`;
  if (key.length === 1 && key >= "0" && key <= "9") return typed + key;
  return null;
}

/** Parses the typed buffer; null while it is empty or incomplete (e.g. "-", "."). */
export function parseTypedNumber(typed: string): number | null {
  if (!/\d/.test(typed)) return null;
  const n = Number(typed);
  return Number.isFinite(n) ? n : null;
}

// ---------------------------------------------------------------------------
// Resolving pointer motion into an operation
// ---------------------------------------------------------------------------

function snapTo(value: number, step: number): number {
  return step > 0 ? Math.round(value / step) * step : value;
}

function screenAngle(pivot: Vec2, p: Vec2): number {
  return Math.atan2(p[1] - pivot[1], p[0] - pivot[0]);
}

function wrapAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

/** Screen-space (y down) direction of a world axis, in world-units-per-pixel-agnostic terms. */
function axisScreenDir(axis: Vec3, view: ModalViewBasis): Vec2 {
  return [vec3Dot(axis, view.right), -vec3Dot(axis, view.up)];
}

export function resolveModalOp(input: ModalResolveInput): ResolvedModalOp {
  const { kind, view, typed, snap } = input;
  const planeNormal = input.planeNormal ?? null;
  const axis = kind === "rotate" && planeNormal ? planeNormal : input.axis;
  const typedValue = parseTypedNumber(typed);
  const ppu = Math.max(1e-6, input.ppu);

  if (kind === "grab") {
    if (typedValue !== null) {
      const dir = axis ?? (planeNormal ? perpendicularInPlane(planeNormal) : MODAL_AXIS_VECTORS.x);
      return {
        kind: "grab",
        translation: vec3Scale(dir, typedValue / ppu),
        valuePx: typedValue,
      };
    }
    const dx = input.pointer[0] - input.startPointer[0];
    const dy = input.pointer[1] - input.startPointer[1];
    const wpp = view.worldPerPixel;
    const snapStep = snap ? Math.max(1e-6, input.snapPx) : 0;

    if (axis) {
      const s = axisScreenDir(axis, view);
      const sLenSq = Math.max(s[0] * s[0] + s[1] * s[1], 0.05);
      // Minimise |mouse - t * s / wpp|: t in world units along the axis.
      let t = (wpp * (dx * s[0] + dy * s[1])) / sLenSq;
      if (snapStep > 0) t = snapTo(t * ppu, snapStep) / ppu;
      return {
        kind: "grab",
        translation: vec3Scale(axis, t),
        valuePx: t * ppu,
      };
    }

    let u = dx * wpp;
    let v = -dy * wpp;
    if (snapStep > 0) {
      u = snapTo(u * ppu, snapStep) / ppu;
      v = snapTo(v * ppu, snapStep) / ppu;
    }
    let translation = vec3Add(vec3Scale(view.right, u), vec3Scale(view.up, v));
    if (planeNormal) {
      translation = planeConstrainedTranslation(translation, planeNormal, view.forward);
      if (snapStep > 0) {
        const snapped = translation.map((c) => snapTo(c * ppu, snapStep) / ppu) as Vec3;
        translation = vec3Sub(snapped, vec3Scale(planeNormal, vec3Dot(snapped, planeNormal)));
      }
    }
    return {
      kind: "grab",
      translation,
      valuePx: vec3Length(translation) * ppu,
    };
  }

  if (kind === "rotate") {
    // The rotation axis vector: the constraint axis, or the direction toward the viewer.
    const towardViewer = vec3Scale(view.forward, -1);
    const rotAxis = axis ?? towardViewer;
    if (typedValue !== null) {
      return { kind: "rotate", axis: rotAxis, angleRad: (typedValue * Math.PI) / 180 };
    }
    const startDist = Math.hypot(
      input.startPointer[0] - input.pivotScreen[0],
      input.startPointer[1] - input.pivotScreen[1]
    );
    const a0 = startDist < 1 ? screenAngle(input.pivotScreen, input.pointer) : screenAngle(input.pivotScreen, input.startPointer);
    const a1 = screenAngle(input.pivotScreen, input.pointer);
    // Screen y grows downward, so a growing screen angle is a clockwise sweep.
    const clockwise = wrapAngle(a1 - a0);
    // A positive angle about the viewer-facing vector is counter-clockwise on screen.
    const facing = vec3Dot(rotAxis, towardViewer);
    const sign = facing < 0 ? 1 : -1;
    let angle = sign * clockwise;
    if (snap) angle = snapTo(angle, (ROTATE_SNAP_DEG * Math.PI) / 180);
    return { kind: "rotate", axis: rotAxis, angleRad: angle };
  }

  // scale
  if (typedValue !== null) {
    return { kind: "scale", factor: typedValue, axis, planeNormal };
  }
  const startDist = Math.hypot(
    input.startPointer[0] - input.pivotScreen[0],
    input.startPointer[1] - input.pivotScreen[1]
  );
  const dist = Math.hypot(
    input.pointer[0] - input.pivotScreen[0],
    input.pointer[1] - input.pivotScreen[1]
  );
  let factor: number;
  if (startDist < MIN_SCALE_START_DIST_PX) {
    // Pointer began on top of the pivot: grow from 1 by 1 per 100px.
    factor = 1 + dist / 100;
  } else {
    factor = dist / startDist;
  }
  if (snap) factor = snapTo(factor, SCALE_SNAP_STEP);
  return { kind: "scale", factor, axis, planeNormal };
}

/**
 * Scalar modal value (inset / bevel width) in mesh px: the change in the
 * pointer's screen distance from the pivot, converted to mesh pixels.
 * A typed number overrides the mouse.
 */
export function resolveDistanceValue(input: {
  pivotScreen: Vec2;
  startPointer: Vec2;
  pointer: Vec2;
  typed: string;
  snap: boolean;
  snapPx: number;
  ppu: number;
  worldPerPixel: number;
}): number {
  const typedValue = parseTypedNumber(input.typed);
  if (typedValue !== null) return Math.max(0, typedValue);
  const d0 = Math.hypot(
    input.startPointer[0] - input.pivotScreen[0],
    input.startPointer[1] - input.pivotScreen[1]
  );
  const d1 = Math.hypot(
    input.pointer[0] - input.pivotScreen[0],
    input.pointer[1] - input.pivotScreen[1]
  );
  let value = Math.abs(d1 - d0) * input.worldPerPixel * input.ppu;
  if (input.snap) value = snapTo(value, Math.max(1e-6, input.snapPx));
  return Math.max(0, value);
}

/**
 * Signed scalar modal value (Shrink / Fatten) in mesh px: positive when the pointer moved away
 * from the pivot, negative when it moved toward it. A typed number overrides the mouse.
 */
export function resolveSignedDistanceValue(input: {
  pivotScreen: Vec2;
  startPointer: Vec2;
  pointer: Vec2;
  typed: string;
  snap: boolean;
  snapPx: number;
  ppu: number;
  worldPerPixel: number;
}): number {
  const typedValue = parseTypedNumber(input.typed);
  if (typedValue !== null) return typedValue;
  const d0 = Math.hypot(input.startPointer[0] - input.pivotScreen[0], input.startPointer[1] - input.pivotScreen[1]);
  const d1 = Math.hypot(input.pointer[0] - input.pivotScreen[0], input.pointer[1] - input.pivotScreen[1]);
  let value = (d1 - d0) * input.worldPerPixel * input.ppu;
  if (input.snap) value = snapTo(value, Math.max(1e-6, input.snapPx));
  return value;
}

// ---------------------------------------------------------------------------
// Axis / plane constraints, orientations, precision
// ---------------------------------------------------------------------------

/** Orientation a constraint axis is measured in. */
export type ConstraintSpace = "global" | "local" | "normal";

export const TRANSFORM_ORIENTATION_ENTRIES: ReadonlyArray<{ id: ConstraintSpace; label: string }> = [
  { id: "global", label: "Global" },
  { id: "local", label: "Local" },
  { id: "normal", label: "Normal" },
];

export function transformOrientationLabel(space: ConstraintSpace): string {
  return TRANSFORM_ORIENTATION_ENTRIES.find((e) => e.id === space)?.label ?? "Global";
}

/** An active X / Y / Z constraint: one axis, or (plane) everything but that axis. */
export interface ModalConstraint {
  axis: ModalAxis;
  /** Shift+axis: constrain to the plane orthogonal to the axis. */
  plane: boolean;
  space: ConstraintSpace;
}

/**
 * Next constraint after the X / Y / Z key (`shift` = plane lock). The first press uses the
 * header's transform orientation; a second press of the same key switches Global to Local
 * (Edit Mode: Normal) and Local / Normal back to Global; a third press clears the constraint.
 */
export function nextConstraint(
  prev: ModalConstraint | null,
  axis: ModalAxis,
  shift: boolean,
  headerOrientation: ConstraintSpace,
  editMode: boolean
): ModalConstraint | null {
  // Normal only exists in Edit Mode; Object Mode falls back to the object's own axes.
  const primary: ConstraintSpace = headerOrientation === "normal" && !editMode ? "local" : headerOrientation;
  const secondary: ConstraintSpace = primary === "global" ? (editMode ? "normal" : "local") : "global";
  if (!prev || prev.axis !== axis || prev.plane !== shift) return { axis, plane: shift, space: primary };
  if (prev.space === primary) return { axis, plane: shift, space: secondary };
  return null;
}

/** Orthonormal frame (x, y, z axes) for a space; `normal` / `local` fall back to world axes. */
export type OrientationFrame = [Vec3, Vec3, Vec3];
export const GLOBAL_FRAME: OrientationFrame = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

export interface OrientationFrames {
  local: OrientationFrame | null;
  normal: OrientationFrame | null;
}

/** Frame with Z along `normal` and a stable X / Y (Edit Mode "Normal" orientation). */
export function buildNormalFrame(normal: Vec3): OrientationFrame {
  const z = vec3Length(normal) > 1e-9 ? vec3Normalize(normal) : ([0, 0, 1] as Vec3);
  const ref: Vec3 = Math.abs(z[1]) < 0.99 ? [0, 1, 0] : [1, 0, 0];
  const x = vec3Normalize(vec3Cross(ref, z));
  const y = vec3Cross(z, x);
  return [x, y, z];
}

export interface ResolvedConstraint {
  /** Single constraint axis, or null for plane locks. */
  axis: Vec3 | null;
  /** Plane normal for plane locks, else null. */
  planeNormal: Vec3 | null;
  /** The axes to draw (one for an axis lock, two for a plane lock) with their X/Y/Z identity. */
  lines: Array<{ dir: Vec3; name: ModalAxis }>;
}

const AXIS_INDEX: Record<ModalAxis, 0 | 1 | 2> = { x: 0, y: 1, z: 2 };
const ALL_AXES: ModalAxis[] = ["x", "y", "z"];

export function resolveConstraint(c: ModalConstraint, frames: OrientationFrames): ResolvedConstraint {
  const frame = (c.space === "local" ? frames.local : c.space === "normal" ? (frames.normal ?? frames.local) : null) ?? GLOBAL_FRAME;
  const dir = (a: ModalAxis): Vec3 => frame[AXIS_INDEX[a]];
  if (!c.plane) return { axis: dir(c.axis), planeNormal: null, lines: [{ dir: dir(c.axis), name: c.axis }] };
  return {
    axis: null,
    planeNormal: dir(c.axis),
    lines: ALL_AXES.filter((a) => a !== c.axis).map((a) => ({ dir: dir(a), name: a })),
  };
}

/** "X axis", "X axis (Local)", "YZ plane (Normal)". */
export function constraintLabel(c: ModalConstraint): string {
  const space = c.space === "global" ? "" : ` (${transformOrientationLabel(c.space)})`;
  if (c.plane) {
    return `${ALL_AXES.filter((a) => a !== c.axis).map((a) => a.toUpperCase()).join("")} plane${space}`;
  }
  return `${c.axis.toUpperCase()} axis${space}`;
}

/** Some unit vector perpendicular to `n` (used for typed values on a plane lock). */
export function perpendicularInPlane(n: Vec3): Vec3 {
  const k = vec3Normalize(n);
  const ref: Vec3 = Math.abs(k[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  return vec3Normalize(vec3Sub(ref, vec3Scale(k, vec3Dot(ref, k))));
}

/**
 * Projects a view-plane translation `d` onto the plane through the pivot with unit normal `n`,
 * along the view direction (what the cursor would hit on that plane). Falls back to dropping the
 * normal component when the plane is nearly edge-on to the camera.
 */
export function planeConstrainedTranslation(d: Vec3, n: Vec3, forward: Vec3): Vec3 {
  const k = vec3Normalize(n);
  const nf = vec3Dot(k, forward);
  if (Math.abs(nf) < 0.2) return vec3Sub(d, vec3Scale(k, vec3Dot(d, k)));
  const s = -vec3Dot(k, d) / nf;
  return vec3Add(d, vec3Scale(forward, s));
}

/** Holding Shift scales pointer motion by this much (Blender's precision mode). */
export const PRECISION_FACTOR = 0.1;

/**
 * Advances the effective pointer used by a modal: raw motion since the previous event, scaled
 * by PRECISION_FACTOR while Shift is held. Toggling Shift mid-drag never makes the value jump.
 */
export function advancePrecisionPointer(effective: Vec2, prevRaw: Vec2, raw: Vec2, precise: boolean): Vec2 {
  const k = precise ? PRECISION_FACTOR : 1;
  return [effective[0] + (raw[0] - prevRaw[0]) * k, effective[1] + (raw[1] - prevRaw[1]) * k];
}

// ---------------------------------------------------------------------------
// Applying an operation
// ---------------------------------------------------------------------------

/** Rotates `v` around unit `axis` by `angle` (Rodrigues). */
export function rotateAroundAxis(v: Vec3, axis: Vec3, angle: number): Vec3 {
  const k = vec3Normalize(axis);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const kxv = vec3Cross(k, v);
  const kdv = vec3Dot(k, v) * (1 - c);
  return [
    v[0] * c + kxv[0] * s + k[0] * kdv,
    v[1] * c + kxv[1] * s + k[1] * kdv,
    v[2] * c + kxv[2] * s + k[2] * kdv,
  ];
}

/** Applies a resolved operation to a world-space point about `pivot`. */
export function applyOpToWorldPoint(op: ResolvedModalOp, pivot: Vec3, p: Vec3): Vec3 {
  if (op.kind === "grab") return vec3Add(p, op.translation);
  const rel = vec3Sub(p, pivot);
  if (op.kind === "rotate") {
    return vec3Add(pivot, rotateAroundAxis(rel, op.axis, op.angleRad));
  }
  if (op.axis) {
    const k = vec3Normalize(op.axis);
    const along = vec3Dot(rel, k);
    return vec3Add(pivot, vec3Add(rel, vec3Scale(k, (op.factor - 1) * along)));
  }
  if (op.planeNormal) {
    // Scale inside the plane: the component along the normal is untouched.
    const k = vec3Normalize(op.planeNormal);
    const along = vec3Dot(rel, k);
    const inPlane = vec3Sub(rel, vec3Scale(k, along));
    return vec3Add(pivot, vec3Add(vec3Scale(inPlane, op.factor), vec3Scale(k, along)));
  }
  return vec3Add(pivot, vec3Scale(rel, op.factor));
}

/** Column-major 4x4 affine matrix (same layout as THREE.Matrix4.elements). */
export type Mat4Array = ReadonlyArray<number>;

export function mat4MulPoint(m: Mat4Array, p: Vec3): Vec3 {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
}

/** Transforms a direction (ignores translation). */
export function mat4MulDir(m: Mat4Array, d: Vec3): Vec3 {
  return [
    m[0] * d[0] + m[4] * d[1] + m[8] * d[2],
    m[1] * d[0] + m[5] * d[1] + m[9] * d[2],
    m[2] * d[0] + m[6] * d[1] + m[10] * d[2],
  ];
}

/** Describes how a mesh node's local pixel space maps into world space. */
export interface MeshWorldSpace {
  worldMatrix: Mat4Array;
  inverseWorldMatrix: Mat4Array;
  ppu: number;
  /** `node.transform.pivot` (local mesh px that maps to the object origin). */
  nodePivot: Vec3;
}

export function meshLocalToWorld(space: MeshWorldSpace, v: Vec3): Vec3 {
  const ppu = space.ppu;
  return mat4MulPoint(space.worldMatrix, [
    (v[0] - space.nodePivot[0]) / ppu,
    (v[1] - space.nodePivot[1]) / ppu,
    (v[2] - space.nodePivot[2]) / ppu,
  ]);
}

export function meshWorldToLocal(space: MeshWorldSpace, w: Vec3): Vec3 {
  const l = mat4MulPoint(space.inverseWorldMatrix, w);
  return [
    l[0] * space.ppu + space.nodePivot[0],
    l[1] * space.ppu + space.nodePivot[1],
    l[2] * space.ppu + space.nodePivot[2],
  ];
}

function clean(n: number): number {
  const r = Math.round(n * 1e5) / 1e5;
  return r === 0 ? 0 : r;
}

/**
 * Applies a world-space modal operation to a subset of mesh vertices.
 * The input mesh is not mutated; vertices outside `vertexIndices` are untouched.
 */
export function transformMeshVerticesByOp(
  mesh: PolyMeshData,
  vertexIndices: ReadonlyArray<number>,
  space: MeshWorldSpace,
  op: ResolvedModalOp,
  pivotWorld: Vec3
): PolyMeshData {
  const out = clonePolyMeshData(mesh);
  for (const vi of vertexIndices) {
    const v = out.vertices[vi];
    if (!v) continue;
    const w = meshLocalToWorld(space, v);
    const w2 = applyOpToWorldPoint(op, pivotWorld, w);
    const l = meshWorldToLocal(space, w2);
    out.vertices[vi] = [clean(l[0]), clean(l[1]), clean(l[2])];
  }
  return out;
}

// ---------------------------------------------------------------------------
// HUD text
// ---------------------------------------------------------------------------

export type ModalHudKind =
  | ModalTransformKind
  | "inset"
  | "bevel"
  | "extrude"
  | "slide"
  | "vslide"
  | "shrinkFatten"
  | "extrudeNormals"
  | "extrudeIndividual";

const HUD_LABELS: Record<ModalHudKind, string> = {
  grab: "Grab",
  rotate: "Rotate",
  scale: "Scale",
  inset: "Inset",
  bevel: "Bevel",
  extrude: "Extrude",
  slide: "Edge Slide",
  vslide: "Vertex Slide",
  shrinkFatten: "Shrink/Fatten",
  extrudeNormals: "Extrude Along Normals",
  extrudeIndividual: "Extrude Individual Faces",
};

/** Modals driven by one scalar distance (type a value, no axis keys). */
export function isScalarModal(kind: ModalHudKind): boolean {
  return (
    kind === "inset" ||
    kind === "bevel" ||
    kind === "shrinkFatten" ||
    kind === "extrudeNormals" ||
    kind === "extrudeIndividual"
  );
}

function trimNumber(n: number, digits: number): string {
  const s = n.toFixed(digits);
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}

/** Operation name shown in the undo history and the HUD. */
export function modalLabel(kind: ModalHudKind): string {
  return HUD_LABELS[kind];
}

export function formatModalHud(args: {
  kind: ModalHudKind;
  axis: ModalAxis | null;
  /** Replaces the "X axis" chip (plane locks and Local / Normal spaces). */
  constraintLabel?: string;
  /** True when a custom axis (extrude normal) is active and no X/Y/Z override is set. */
  normalAxis?: boolean;
  typed: string;
  op?: ResolvedModalOp;
  /** Scalar value for inset / bevel (mesh px). */
  value?: number;
  snap?: boolean;
  /** Extra status chips, e.g. "PE Smooth 12 px" or "Snap Vertex". */
  extras?: string[];
}): string {
  const parts: string[] = [HUD_LABELS[args.kind]];
  const scalar = isScalarModal(args.kind);
  if (!scalar) {
    if (args.constraintLabel) parts.push(args.constraintLabel);
    else if (args.axis) parts.push(`${args.axis.toUpperCase()} axis`);
    else if (args.normalAxis) parts.push("Normal axis");
  }

  let valueText = "";
  if (args.typed) {
    const unit =
      args.kind === "rotate" ? "°" : args.kind === "scale" ? "×" : " px";
    valueText = `${args.typed}${unit}`;
  } else if (args.op) {
    if (args.op.kind === "grab") valueText = `${trimNumber(args.op.valuePx, 2)} px`;
    else if (args.op.kind === "rotate") valueText = `${trimNumber((args.op.angleRad * 180) / Math.PI, 1)}°`;
    else valueText = `${trimNumber(args.op.factor, 3)}×`;
  } else if (args.value !== undefined) {
    valueText = `${trimNumber(args.value, 2)} px`;
  }
  if (valueText) parts.push(valueText);
  if (args.snap) parts.push("snap");
  if (args.extras) parts.push(...args.extras);

  const tail = scalar
    ? "click/Enter confirm, Esc cancel, type a value, Ctrl snap, Shift precision"
    : "click/Enter confirm, Esc cancel, X/Y/Z axis (Shift+X/Y/Z plane, again = Local), Ctrl snap, Shift precision";
  return `${parts.join(" · ")} — ${tail}`;
}

/** Axis color for the constraint line (hex). */
export const MODAL_AXIS_COLORS: Record<ModalAxis, number> = {
  x: 0xe5484d,
  y: 0x4cc38a,
  z: 0x4c8bf5,
};

/** Average of a list of vectors (null when empty). */
export function averageVec3(list: ReadonlyArray<Vec3>): Vec3 | null {
  if (list.length === 0) return null;
  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (const v of list) {
    sx += v[0];
    sy += v[1];
    sz += v[2];
  }
  return [sx / list.length, sy / list.length, sz / list.length];
}

/** Normalises a vector, returning null for (near) zero length. */
export function safeNormalize(v: Vec3): Vec3 | null {
  return vec3Length(v) > 1e-9 ? vec3Normalize(v) : null;
}
