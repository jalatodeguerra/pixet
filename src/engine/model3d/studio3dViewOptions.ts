// Pure option lists and helpers for the 3D viewport header overlay (Shading, Views, axis gizmo).
// React-free so they can be unit tested with `node --test`.
import { ROTATE3D_CAMERA_PRESETS, type Rotate3DCameraPreset } from "../tools/rotate3d.ts";
import type { ShadingMode } from "./types.ts";

export interface ShadingMenuEntry {
  id: ShadingMode | "wire";
  label: string;
  /** "wire" is an overlay toggle that combines with the shading mode. */
  overlay?: boolean;
}

export const SHADING_MENU_ENTRIES: readonly ShadingMenuEntry[] = [
  { id: "solid", label: "Solid" },
  { id: "unlit", label: "Unlit" },
  { id: "flat", label: "Flat" },
  { id: "ps1", label: "PS1" },
  { id: "pbr", label: "PBR" },
  { id: "wire", label: "Wire", overlay: true },
];

/** Label of the Shading dropdown button, e.g. "Solid" or "Flat + Wire". */
export function shadingButtonLabel(mode: ShadingMode, wire: boolean): string {
  const base = SHADING_MENU_ENTRIES.find((e) => e.id === mode)?.label ?? "Solid";
  return wire ? `${base} + Wire` : base;
}

export interface ViewMenuEntry {
  id: string;
  label: string;
  preset: Rotate3DCameraPreset;
}

export const SIDE_VIEW_PRESET: Rotate3DCameraPreset = {
  id: "side",
  label: "Side",
  yawDeg: 90,
  pitchDeg: 0,
  rollDeg: 0,
};

export const VIEW_MENU_ENTRIES: readonly ViewMenuEntry[] = [
  { id: "front", label: "Front", preset: ROTATE3D_CAMERA_PRESETS.front },
  { id: "side", label: "Side", preset: SIDE_VIEW_PRESET },
  { id: "threeQuarter", label: "3/4", preset: ROTATE3D_CAMERA_PRESETS.threeQuarterR },
  { id: "iso", label: "Iso 2:1", preset: ROTATE3D_CAMERA_PRESETS.iso2to1 },
  { id: "top", label: "Top", preset: ROTATE3D_CAMERA_PRESETS.topDown },
];

export type GizmoAxis = "x" | "y" | "z";

/** Camera preset the axis gizmo snaps to. Positive ends look down the axis (Front = +Z). */
export function gizmoViewPreset(axis: GizmoAxis, negative: boolean): Rotate3DCameraPreset {
  const mk = (yawDeg: number, pitchDeg: number): Rotate3DCameraPreset => ({
    id: `gizmo-${negative ? "-" : "+"}${axis}`,
    label: `${negative ? "-" : "+"}${axis.toUpperCase()}`,
    yawDeg,
    pitchDeg,
    rollDeg: 0,
  });
  if (axis === "z") return mk(negative ? 180 : 0, 0);
  if (axis === "x") return mk(negative ? -90 : 90, 0);
  return mk(0, negative ? -89 : 89);
}

export interface GizmoAxisPoint {
  axis: GizmoAxis;
  negative: boolean;
  /** Offset from the gizmo center, x right and y down, in unit length. */
  x: number;
  y: number;
  /** View-space depth: larger is nearer the camera. */
  z: number;
}

/**
 * Projects the six axis ends for a camera. `q` is the camera quaternion as [x, y, z, w];
 * the world axes are rotated by its inverse into view space.
 */
export function gizmoAxisPoints(q: readonly [number, number, number, number]): GizmoAxisPoint[] {
  const [qx, qy, qz, qw] = [-q[0], -q[1], -q[2], q[3]]; // inverse of a unit quaternion
  const rotate = (vx: number, vy: number, vz: number): [number, number, number] => {
    const tx = 2 * (qy * vz - qz * vy);
    const ty = 2 * (qz * vx - qx * vz);
    const tz = 2 * (qx * vy - qy * vx);
    return [
      vx + qw * tx + (qy * tz - qz * ty),
      vy + qw * ty + (qz * tx - qx * tz),
      vz + qw * tz + (qx * ty - qy * tx),
    ];
  };
  const out: GizmoAxisPoint[] = [];
  const axes: Array<[GizmoAxis, [number, number, number]]> = [
    ["x", [1, 0, 0]],
    ["y", [0, 1, 0]],
    ["z", [0, 0, 1]],
  ];
  for (const [axis, v] of axes) {
    for (const negative of [false, true]) {
      const s = negative ? -1 : 1;
      const [x, y, z] = rotate(v[0] * s, v[1] * s, v[2] * s);
      out.push({ axis, negative, x, y: -y, z });
    }
  }
  return out.sort((a, b) => a.z - b.z);
}
