import * as THREE from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { pixelEngine } from "../../../engine/document/PixelEngine";
import {
  boxSelectMode,
  collectUniqueEdges,
  combineSelection,
  normalizeRect,
  selectEdgesInRect,
  selectFacesInRect,
  selectNodesInRect,
  selectVerticesInRect,
  type ProjectedPoint,
  type ScreenRect,
} from "../../../engine/model3d/boxSelect";
import { clonePolyMeshData, DEFAULT_MODEL3D_MATERIAL_ID } from "../../../engine/model3d/Model3DEngine";
import {
  falloffLabel,
  objectProportionalWeights,
  type ObjectProportionalNode,
  proportionalWeights,
  weightedOp,
  stepProportionalSize,
  transformMeshVerticesProportional,
} from "../../../engine/model3d/proportional";
import {
  findSnapPoint,
  snapActive,
  snapSourcePoint,
  snapTargetLabel,
  snapTranslation,
} from "../../../engine/model3d/snapTargets";
import { vec3Dot, vec3Length, vec3Scale } from "../../../engine/model3d/quatMath";
import { buildEditSnapSet, buildObjectSnapSet, makeProjector, pointerRay, type SnapSet } from "./modalSnap";
import {
  edgeSlideMoves,
  pickSlideNeighbor,
  planSlide,
  slideFactorFromMouse,
  slideVertices,
  type SlideMove,
  type SlidePlan,
} from "../../../engine/model3d/edgeSlide";
import { edgeKey } from "../../../engine/model3d/boxSelect";
import {
  MAX_LOOP_CUTS,
  applyEdgeRingCut,
  findEdgeRing,
  ringCutSegments,
  type EdgeRing,
} from "../../../engine/model3d/loopCut";
import { isDepthVisible, pointSegmentDistance } from "../../../engine/model3d/pickSubElements";
import {
  CIRCLE_RADIUS_DEFAULT,
  circleSelectEdges,
  circleSelectFaces,
  circleSelectVertices,
  stepCircleRadius,
  type ScreenCircle,
} from "../../../engine/model3d/circleSelect";
import { knifeCut, type KnifeResult, type KnifeSegment } from "../../../engine/model3d/knife";
import {
  bevelEdges,
  bevelVertices,
  collectAffectedVertexIndices,
  computeFaceCentroid,
  computeFaceNormal,
  computeVerticesCentroid,
  addVertexWithLooseEdge,
  extrudeFaces,
  extrudeVerticesAndEdges,
  insetFaces,
  transformMeshVertices,
} from "../../../engine/model3d/meshOps";
import {
  commitModel3DUndoStep,
  restoreModel3DSnapshot,
} from "../../../engine/model3d/model3dActions";
import { MAX_BEVEL_SEGMENTS, MIN_BEVEL_SEGMENTS } from "../../../engine/model3d/bevelAll";
import { clipVerticesToPlanes, mirrorClipPlanes } from "../../../engine/model3d/mirrorClip";
import { anySymmetry, applySymmetry, buildSymmetryMaps, type SymmetryMap } from "../../../engine/model3d/symmetry";
import { averagedVertexNormals, extrudeIndividualFaces, shrinkFatten } from "../../../engine/model3d/normalOps";
import {
  activeElementPoint,
  pivotOfPoints,
  selectionIslands,
  type PivotPointMode,
} from "../../../engine/model3d/selectionGroups";
import {
  advancePrecisionPointer,
  appendTypedChar,
  buildNormalFrame,
  constraintLabel,
  formatModalHud,
  nextConstraint,
  resolveConstraint,
  resolveSignedDistanceValue,
  type ModalConstraint,
  type OrientationFrame,
  type OrientationFrames,
  meshLocalToWorld,
  meshWorldToLocal,
  parseTypedNumber,
  MODAL_AXIS_COLORS,
  modalLabel,
  resolveDistanceValue,
  resolveModalOp,
  safeNormalize,
  transformMeshVerticesByOp,
  type MeshWorldSpace,
  type ModalAxis,
  type ModalHudKind,
  type ModalViewBasis,
  type ResolvedModalOp,
} from "../../../engine/model3d/modalTransform";
import { visibleMesh } from "../../../engine/model3d/editMode";
import { getEvaluatedMesh } from "../../../engine/model3d/modifiers";
import { visibleVertexSet } from "../../../engine/model3d/meshSelect";
import {
  clearLastOperation,
  recordLastOperation,
} from "../../../engine/model3d/lastOperation";
import type {
  Model3DSceneSnapshot,
  ModelNode,
  PolyMeshData,
  SelectionGranularity,
  Transform3D,
  Vec2,
  Vec3,
} from "../../../engine/model3d/types";
import { useEditorStore } from "../../../store/editorStore";
import type { ModalBridgeHandlers, ModalRequestKind } from "./modalBridge";
import type { MaterialTextureInfo } from "./retroMaterials";
import {
  CAGE_PICK_FLAG,
  collectSelectedSubObjectPositions,
  objectTransformToNodeTransform,
  type MeshLookupUserData,
  updateMeshNodeGeometryInPlace,
} from "./sceneSync";

/** Everything the controller needs from the viewport component, read lazily. */
export interface ModalContext {
  getHost(): HTMLDivElement | null;
  getCamera(): THREE.PerspectiveCamera | THREE.OrthographicCamera | null;
  getOrbit(): OrbitControls | null;
  getTransform(): TransformControls | null;
  getScene(): THREE.Scene | null;
  getNodeObjects(): Map<string, THREE.Object3D>;
  getTextureInfo(): Map<string, MaterialTextureInfo>;
  /** Meshes the pointer ray can hit (for loop cut edge hover). */
  getPickables(): THREE.Mesh[];
  /** Rebuilds the vertex/edge/face selection overlay from engine state. */
  rebuildOverlay(): void;
  requestRender(): void;
  setHud(text: string | null): void;
  /** Shows the snap target indicator at a world position, or hides it. */
  setSnapIndicator(world: Vec3 | null): void;
  setBoxRect(rect: ScreenRect | null): void;
  /** Circle Select brush overlay (viewport pixels), or null to hide it. */
  setCircleBrush(circle: ScreenCircle | null): void;
}

interface EditTarget {
  nodeId: string;
  nodeObj: THREE.Object3D;
  baseMesh: PolyMeshData;
  vertexIndices: number[];
  space: MeshWorldSpace;
  /** The mesh without Edit Mode hidden faces (what proportional falloff walks). */
  visMesh?: PolyMeshData;
  /** Vertex positions in world * ppu (the proportional radius is in mesh pixels). */
  positionsPx?: Vec3[];
  /** Individual Origins: each connected selected island rotates / scales about its own center (world). */
  islands?: Array<{ vertices: number[]; pivotWorld: Vec3 }>;
  /** Live symmetry (header Mirror X / Y / Z): counterpart maps, so the mirrored vertices follow. */
  symmetry?: { maps: SymmetryMap[]; center: Vec3; label: string };
}

interface ScalarTarget {
  nodeId: string;
  nodeObj: THREE.Object3D;
  baseMesh: PolyMeshData;
  baseGranularity: SelectionGranularity;
  baseVertices: number[];
  baseEdges: Array<[number, number]>;
  baseFaces: string[];
  /** Last value applied by the live drag (recorded for the Last Operation panel). */
  lastValue: number;
  /** Applies the value, mutating the engine's node mesh + selection. */
  apply(value: number): void;
}

interface ObjectTarget {
  node: ModelNode;
  obj: THREE.Object3D;
  parentNode: ModelNode | undefined;
  baseTransform: Transform3D;
  baseWorld: THREE.Matrix4;
  /** Proportional editing: strength of the operation on this (unselected) node; undefined for selected ones. */
  weight?: number;
  /** Proportional editing: the node was moved by this session and must be restored when its weight drops to 0. */
  touched?: boolean;
  /** Individual Origins: rotate / scale about this node's own origin (world) instead of the shared pivot. */
  ownPivot?: THREE.Vector3;
}

/** Edge slide (G G) / vertex slide (Shift+V) state of a grab session. */
interface SlideState {
  plan: SlidePlan;
  /** Vertex slide: the neighbour each vertex currently slides toward. */
  choice: Map<number, number>;
  /** Last factor applied (edge slide: -1..1, vertex slide: 0..1). */
  factor: number;
}

interface LoopCutSession {
  beforeSnap: string;
  nodeId: string;
  nodeObj: THREE.Object3D;
  baseMesh: PolyMeshData;
  phase: "hover" | "slide";
  cuts: number;
  /** Digits typed for the cut count (hover) or the slide factor (slide). */
  typed: string;
  factor: number;
  hover: { edge: [number, number]; ring: EdgeRing } | null;
  /** Slide phase: the chosen edge, its ring, and the pointer's start along the edge. */
  slide: { edge: [number, number]; ring: EdgeRing; tClick: number } | null;
  previewLine: THREE.LineSegments | null;
  pointer: Vec2;
}

interface KnifePoint {
  local: Vec3;
  snap: "vert" | "edge" | null;
}

interface KnifeSession {
  beforeSnap: string;
  nodeId: string;
  nodeObj: THREE.Object3D;
  baseMesh: PolyMeshData;
  points: KnifePoint[];
  hover: KnifePoint | null;
  pointer: Vec2;
  /** Ctrl held: snapping off. */
  noSnap: boolean;
  /** C: segments are constrained to 45 degree steps on screen. */
  angle: boolean;
  /** Z: cut through faces that face away from the camera too. */
  cutThrough: boolean;
  faceIndexById: Map<string, number>;
  vertFaces: Map<number, number[]>;
  group: THREE.Group | null;
  lastCut: KnifeResult | null;
}

/** Pixels within which a knife point snaps to a vertex or an edge midpoint. */
const KNIFE_SNAP_PX = 10;

interface ModalSession {
  kind: ModalHudKind;
  beforeSnap: string;
  startPointer: Vec2;
  pointer: Vec2;
  pivotWorld: THREE.Vector3;
  pivotScreen: Vec2;
  /** Active X / Y / Z constraint (axis or plane lock, in Global / Local / Normal space). */
  constraint: ModalConstraint | null;
  /** Orientation frames for Local / Normal constraints, computed on first use. */
  frames?: OrientationFrames;
  /** Pointer used for the value: the raw pointer, slowed to 0.1x while Shift is held. */
  effPointer: Vec2;
  /** Shift is held: precision drag. */
  precise: boolean;
  /** Bevel: current segment count (wheel / PageUp / PageDown). */
  bevel?: { segments: number };
  /** Axis used when no X/Y/Z key is active (extrude normal). */
  customAxis: Vec3 | null;
  typed: string;
  /** Grid / increment snapping is in effect (header toggle XOR Ctrl, with the Increment target). */
  snap: boolean;
  /** Ctrl (or Cmd) is held. */
  ctrl: boolean;
  /** Snapping is in effect for any target (toggle XOR Ctrl). */
  snapOn: boolean;
  snapSet?: SnapSet;
  /** Cached proportional weights and the settings they were computed for. */
  prop?: { key: string; weights: Map<number, number> };
  /** Object Mode proportional editing: unselected candidates and cached weights. */
  propObjects?: ObjectTarget[];
  objProp?: { key: string; weights: Map<string, number> };
  /** Every node's origin (world * ppu) at the start of the session, for the weights. */
  propNodes?: ObjectProportionalNode[];
  propSelected?: Set<string>;
  propCircle: THREE.LineLoop | null;
  edit?: EditTarget;
  scalar?: ScalarTarget;
  slide?: SlideState;
  objects?: ObjectTarget[];
  axisLines: THREE.Line[];
}

interface BoxSession {
  start: Vec2 | null;
  current: Vec2 | null;
  shift: boolean;
  ctrl: boolean;
}

interface CircleSession {
  nodeId: string;
  gran: Exclude<SelectionGranularity, "object">;
  radius: number;
  /** Brush center in viewport pixels; null until the pointer has moved over the viewport. */
  pointer: Vec2 | null;
  /** The button being held: add (LMB), subtract (Shift+LMB / MMB), or none. */
  painting: "add" | "subtract" | null;
  projected: ProjectedPoint[];
  edges: Array<[number, number]>;
  faces: Array<{ id: string; verts: number[] }>;
}

const HUD_CIRCLE =
  "Circle Select — drag to add, Shift+drag or middle-drag to subtract, wheel / PageUp / PageDown = radius, Esc / right-click / Enter exits";
const HUD_BOX = "Box Select — drag a rectangle (Shift adds, Ctrl subtracts), Esc/right-click cancel";
const MIN_BOX_PX = 3;

/** Modals whose parameters stay editable in the Last Operation panel. */
function isRecordedModal(kind: ModalHudKind): kind is "extrude" | "inset" | "bevel" | "shrinkFatten" | "extrudeNormals" | "extrudeIndividual" {
  return (
    kind === "extrude" ||
    kind === "inset" ||
    kind === "bevel" ||
    kind === "shrinkFatten" ||
    kind === "extrudeNormals" ||
    kind === "extrudeIndividual"
  );
}

function trimFactor(n: number): string {
  return (Math.round(n * 100) / 100).toString();
}

function toVec3(v: THREE.Vector3): Vec3 {
  return [v.x, v.y, v.z];
}

/**
 * Owns the Blender-style modal operators and box select for the Model sub-mode.
 *
 * While a session is active, keydown and pointerdown are consumed in the capture
 * phase on `window` so neither App.tsx's shortcuts nor OrbitControls /
 * TransformControls ever see them; OrbitControls is additionally disabled.
 * Live edits mutate the engine directly (like the gizmo drag) and one undo step
 * is committed on confirm; cancel restores the pre-session snapshot exactly.
 */
export class ModalOperatorController implements ModalBridgeHandlers {
  private session: ModalSession | null = null;
  private box: BoxSession | null = null;
  private circle: CircleSession | null = null;
  private lc: LoopCutSession | null = null;
  private knife: KnifeSession | null = null;
  private lastClient: Vec2 | null = null;
  private orbitWasEnabled = true;

  constructor(private readonly ctx: ModalContext) {}

  isActive(): boolean {
    return (
      this.session !== null ||
      this.box !== null ||
      this.circle !== null ||
      this.lc !== null ||
      this.knife !== null
    );
  }

  trackPointer(clientX: number, clientY: number): void {
    this.lastClient = [clientX, clientY];
  }

  dispose(): void {
    if (this.session) this.cancelSession();
    if (this.box) this.endBox();
    if (this.circle) this.endCircle();
    if (this.lc) this.cancelLoopCut();
    if (this.knife) this.cancelKnife();
  }

  // -------------------------------------------------------------------------
  // Geometry helpers
  // -------------------------------------------------------------------------

  private hostRect(): DOMRect | null {
    return this.ctx.getHost()?.getBoundingClientRect() ?? null;
  }

  private pointerInHost(): Vec2 {
    const rect = this.hostRect();
    if (!rect) return [0, 0];
    const c = this.lastClient;
    if (!c) return [rect.width / 2, rect.height / 2];
    return [c[0] - rect.left, c[1] - rect.top];
  }

  /** World position -> viewport pixels (null behind a perspective camera). */
  private project(world: THREE.Vector3): ProjectedPoint {
    const cam = this.ctx.getCamera();
    const rect = this.hostRect();
    if (!cam || !rect) return null;
    cam.updateMatrixWorld();
    if (cam instanceof THREE.PerspectiveCamera) {
      const viewZ = world.clone().applyMatrix4(cam.matrixWorldInverse).z;
      if (viewZ >= -cam.near) return null;
    }
    const ndc = world.clone().project(cam);
    return [((ndc.x + 1) / 2) * rect.width, ((1 - ndc.y) / 2) * rect.height];
  }

  private viewBasis(pivot: THREE.Vector3): ModalViewBasis {
    const cam = this.ctx.getCamera();
    if (!cam) {
      return { right: [1, 0, 0], up: [0, 1, 0], forward: [0, 0, -1], worldPerPixel: 0.01 };
    }
    cam.updateMatrixWorld();
    const e = cam.matrixWorld.elements;
    const right: Vec3 = [e[0], e[1], e[2]];
    const up: Vec3 = [e[4], e[5], e[6]];
    const forward: Vec3 = [-e[8], -e[9], -e[10]];
    const p0 = this.project(pivot);
    const p1 = this.project(pivot.clone().add(new THREE.Vector3(...right)));
    let worldPerPixel = 0.01;
    if (p0 && p1) {
      const d = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      if (d > 1e-6) worldPerPixel = 1 / d;
    }
    return { right, up, forward, worldPerPixel };
  }

  private ppu(): number {
    return Math.max(1, pixelEngine.model3d.pixelsPerUnit);
  }

  private snapPx(): number {
    return Math.max(0.05, useEditorStore.getState().studio3d.snapPx || 1);
  }

  private meshSpace(obj: THREE.Object3D, node: ModelNode): MeshWorldSpace {
    obj.updateMatrixWorld(true);
    return {
      worldMatrix: Array.from(obj.matrixWorld.elements),
      inverseWorldMatrix: Array.from(obj.matrixWorld.clone().invert().elements),
      ppu: this.ppu(),
      nodePivot: node.transform.pivot,
    };
  }

  private refreshGeometry(nodeObj: THREE.Object3D, node: ModelNode): void {
    const st = useEditorStore.getState();
    updateMeshNodeGeometryInPlace(nodeObj, node, this.ppu(), {
      textureSizeByMaterialId: this.ctx.getTextureInfo(),
      defaultTextureWidth: Math.max(1, st.canvasWidth),
      defaultTextureHeight: Math.max(1, st.canvasHeight),
    });
    this.ctx.rebuildOverlay();
    this.ctx.requestRender();
  }

  // -------------------------------------------------------------------------
  // Starting modal operators
  // -------------------------------------------------------------------------

  startModal(kind: ModalRequestKind): string | null {
    if (this.isActive()) return null;
    const st = useEditorStore.getState();
    if (st.workspaceMode !== "studio3d" || st.studio3d.subMode !== "model") {
      return "Modal tools are available in the Model sub-mode";
    }
    if (!this.ctx.getCamera() || !this.ctx.getHost()) return "3D viewport is not ready";
    const engine = pixelEngine.model3d;
    const beforeSnap = pixelEngine.model3dHistory.captureSnapshot(engine);

    if (kind === "grab" || kind === "rotate" || kind === "scale") {
      return engine.selectionGranularity === "object"
        ? this.beginObjectTransform(kind, beforeSnap)
        : this.beginEditTransform(kind, beforeSnap);
    }
    if (engine.selectionGranularity === "object") {
      return "Press Tab to enter Edit Mode first";
    }
    if (kind === "loopcut") return this.beginLoopCut(beforeSnap);
    if (kind === "knife") return this.beginKnife(beforeSnap);
    if (kind === "slide" || kind === "vslide") return this.beginSlide(kind, beforeSnap);
    if (kind === "extrude") return this.beginExtrude(beforeSnap);
    if (kind === "shrinkfatten") return this.beginShrinkFatten(beforeSnap);
    if (kind === "extrudenormals") return this.beginExtrudeNormals(beforeSnap);
    if (kind === "extrudeindividual") return this.beginExtrudeIndividual(beforeSnap);
    if (kind === "inset") return this.beginInset(beforeSnap);
    return this.beginBevel(beforeSnap);
  }

  private makeSession(
    kind: ModalHudKind,
    beforeSnap: string,
    pivotWorld: THREE.Vector3,
    customAxis: Vec3 | null
  ): ModalSession {
    const pointer = this.pointerInHost();
    return {
      kind,
      beforeSnap,
      startPointer: pointer,
      pointer,
      pivotWorld,
      pivotScreen: this.project(pivotWorld) ?? pointer,
      constraint: null,
      effPointer: pointer,
      precise: false,
      customAxis,
      typed: "",
      snap: false,
      ctrl: false,
      snapOn: false,
      propCircle: null,
      axisLines: [],
    };
  }

  private activeEditableMesh():
    | { node: ModelNode; obj: THREE.Object3D; error: null }
    | { error: string } {
    const engine = pixelEngine.model3d;
    const node = engine.activeNodeId ? engine.getNode(engine.activeNodeId) : undefined;
    if (!node) return { error: "Select a mesh node first" };
    if (node.locked) return { error: `"${node.name}" is locked` };
    if (node.kind !== "mesh" || !node.mesh) {
      return { error: "The active node is not a mesh — press Tab to leave Edit Mode, then Tab again to convert it" };
    }
    const obj = this.ctx.getNodeObjects().get(node.id);
    if (!obj) return { error: "The active node is hidden" };
    return { node, obj, error: null };
  }

  private affectedVertices(node: ModelNode): number[] {
    const engine = pixelEngine.model3d;
    if (!node.mesh) return [];
    return collectAffectedVertexIndices(
      node.mesh,
      engine.selectionGranularity,
      engine.selectedVertices[node.id] ?? [],
      engine.selectedEdges[node.id] ?? [],
      engine.selectedFaces[node.id] ?? []
    );
  }

  private localPointToWorld(node: ModelNode, obj: THREE.Object3D, p: Vec3): THREE.Vector3 {
    const ppu = this.ppu();
    const piv = node.transform.pivot;
    return new THREE.Vector3((p[0] - piv[0]) / ppu, (p[1] - piv[1]) / ppu, (p[2] - piv[2]) / ppu).applyMatrix4(
      obj.matrixWorld
    );
  }

  private pivotOfVertices(node: ModelNode, obj: THREE.Object3D, verts: number[]): THREE.Vector3 | null {
    if (!node.mesh) return null;
    const c = computeVerticesCentroid(node.mesh.vertices, verts);
    if (!c) return null;
    return this.localPointToWorld(node, obj, c);
  }

  /** The header's Pivot Point for R / S; Individual Origins reports Median here (islands pivot on their own). */
  private pivotSetting(): PivotPointMode {
    return useEditorStore.getState().studio3d.pivotPoint;
  }

  /** Edit Mode pivot of a selection for the header's Pivot Point (Median / Active / Bounding Box). */
  private editPivot(node: ModelNode, obj: THREE.Object3D, verts: number[]): THREE.Vector3 | null {
    const mode = this.pivotSetting();
    if (!node.mesh || mode === "median" || mode === "individual") return this.pivotOfVertices(node, obj, verts);
    const eng = pixelEngine.model3d;
    const pts = verts.map((v) => node.mesh!.vertices[v]).filter((p): p is Vec3 => !!p);
    const gran = eng.selectionGranularity;
    const active =
      gran === "object"
        ? null
        : activeElementPoint(node.mesh, gran, {
            vertices: eng.selectedVertices[node.id] ?? [],
            edges: eng.selectedEdges[node.id] ?? [],
            faces: eng.selectedFaces[node.id] ?? [],
          });
    const p = pivotOfPoints(mode, pts, active);
    return p ? this.localPointToWorld(node, obj, p) : null;
  }

  private beginEditTransform(kind: "grab" | "rotate" | "scale", beforeSnap: string): string | null {
    const target = this.activeEditableMesh();
    if (target.error !== null) return target.error;
    const { node, obj } = target;
    const verts = this.affectedVertices(node);
    if (verts.length === 0) return "Nothing selected — click elements or press A to select all";
    const pivot = this.editPivot(node, obj, verts);
    if (!pivot || !node.mesh) return "Nothing selected";
    const session = this.makeSession(kind, beforeSnap, pivot, null);
    session.edit = {
      nodeId: node.id,
      nodeObj: obj,
      baseMesh: clonePolyMeshData(node.mesh),
      vertexIndices: verts,
      space: this.meshSpace(obj, node),
      visMesh: visibleMesh(node),
    };
    const st = useEditorStore.getState().studio3d;
    const symAxes = { x: st.mirrorX, y: st.mirrorY, z: st.mirrorZ };
    if (anySymmetry(symAxes)) {
      const label = `Mirror ${[symAxes.x ? "X" : "", symAxes.y ? "Y" : "", symAxes.z ? "Z" : ""].join("")}`;
      session.edit.symmetry = {
        maps: buildSymmetryMaps(node.mesh.vertices, symAxes, node.transform.pivot),
        center: node.transform.pivot,
        label,
      };
    }
    if (kind !== "grab" && this.pivotSetting() === "individual") {
      const eng = pixelEngine.model3d;
      const gran = eng.selectionGranularity;
      if (gran !== "object") {
        const islands = selectionIslands(node.mesh, gran, {
          vertices: eng.selectedVertices[node.id] ?? [],
          edges: eng.selectedEdges[node.id] ?? [],
          faces: eng.selectedFaces[node.id] ?? [],
        });
        if (islands.length > 1) {
          session.edit.islands = islands.map((vertices) => ({
            vertices,
            pivotWorld: toVec3(this.pivotOfVertices(node, obj, vertices) ?? pivot),
          }));
        }
      }
    }
    this.begin(session);
    return null;
  }

  private makeObjectTarget(node: ModelNode, obj: THREE.Object3D): ObjectTarget {
    const engine = pixelEngine.model3d;
    obj.updateMatrixWorld(true);
    return {
      node,
      obj,
      parentNode: node.parentId ? engine.getNode(node.parentId) : undefined,
      baseTransform: {
        position: [...node.transform.position],
        rotation: [...node.transform.rotation],
        scale: [...node.transform.scale],
        pivot: [...node.transform.pivot],
      },
      baseWorld: obj.matrixWorld.clone(),
    };
  }

  private beginObjectTransform(kind: "grab" | "rotate" | "scale", beforeSnap: string): string | null {
    const engine = pixelEngine.model3d;
    const selected = new Set(engine.selectedNodeIds);
    const objects: ObjectTarget[] = [];
    const objMap = this.ctx.getNodeObjects();
    for (const id of engine.selectedNodeIds) {
      const node = engine.getNode(id);
      if (!node || node.locked) continue;
      // A child of another selected node moves with it; transforming both would double-apply.
      let ancestorSelected = false;
      for (let p = node.parentId ? engine.getNode(node.parentId) : undefined; p; p = p.parentId ? engine.getNode(p.parentId) : undefined) {
        if (selected.has(p.id)) {
          ancestorSelected = true;
          break;
        }
      }
      if (ancestorSelected) continue;
      const obj = objMap.get(id);
      if (!obj) continue;
      objects.push(this.makeObjectTarget(node, obj));
    }
    if (objects.length === 0) return "Select an unlocked node first";
    const origins = objects.map((o) => toVec3(new THREE.Vector3().setFromMatrixPosition(o.baseWorld)));
    const mode = this.pivotSetting();
    const activeObj = objects.find((o) => o.node.id === engine.activeNodeId);
    const activeOrigin = activeObj ? toVec3(new THREE.Vector3().setFromMatrixPosition(activeObj.baseWorld)) : null;
    const pv = pivotOfPoints(mode === "individual" ? "median" : mode, origins, activeOrigin) ?? [0, 0, 0];
    const pivot = new THREE.Vector3(pv[0], pv[1], pv[2]);
    if (kind !== "grab" && mode === "individual") {
      for (const o of objects) o.ownPivot = new THREE.Vector3().setFromMatrixPosition(o.baseWorld);
    }
    const session = this.makeSession(kind, beforeSnap, pivot, null);
    session.objects = objects;
    // Unselected nodes that proportional editing may drag along (their base state is captured now).
    session.propObjects = [];
    session.propNodes = [];
    session.propSelected = selected;
    const ppu = this.ppu();
    for (const node of engine.nodes) {
      const obj = objMap.get(node.id);
      if (!obj) continue;
      obj.updateMatrixWorld(true);
      const p = new THREE.Vector3().setFromMatrixPosition(obj.matrixWorld);
      session.propNodes.push({
        id: node.id,
        parentId: node.parentId,
        locked: node.locked,
        position: [p.x * ppu, p.y * ppu, p.z * ppu],
      });
      if (node.locked || selected.has(node.id)) continue;
      session.propObjects.push({ ...this.makeObjectTarget(node, obj), weight: 0 });
    }
    this.begin(session);
    return null;
  }

  private beginExtrude(beforeSnap: string): string | null {
    const engine = pixelEngine.model3d;
    const gran = engine.selectionGranularity;
    const target = this.activeEditableMesh();
    if (target.error !== null) return target.error;
    const { node, obj } = target;
    if (!node.mesh) return "Select a mesh node first";

    if (gran === "face") {
      const faceIds = engine.selectedFaces[node.id] ?? [];
      if (faceIds.length === 0) return "Select one or more faces, edges or vertices to extrude";
      return this.beginFaceExtrude(beforeSnap, node, obj, faceIds);
    }

    if (gran === "vertex") {
      // Blender: faces whose corners are all selected extrude as a region.
      const picked = new Set(engine.selectedVertices[node.id] ?? []);
      if (picked.size >= 3) {
        const faceIds = node.mesh.faces
          .filter((f) => f.verts.every((v) => picked.has(v)))
          .map((f) => f.id);
        if (faceIds.length > 0) {
          engine.setSelectionGranularity("face");
          engine.selectedFaces[node.id] = faceIds;
          return this.beginFaceExtrude(beforeSnap, node, obj, faceIds);
        }
      }
    }

    const res = extrudeVerticesAndEdges(
      node.mesh,
      gran === "edge" ? "edge" : "vertex",
      engine.selectedVertices[node.id] ?? [],
      engine.selectedEdges[node.id] ?? [],
      this.defaultMaterialId(node)
    );
    if (res.newVertices.length === 0) {
      return gran === "edge"
        ? "Select one or more edges to extrude"
        : "Select one or more vertices to extrude";
    }
    engine.updateNode(node.id, { mesh: res.mesh });
    engine.selectedVertices[node.id] = gran === "vertex" ? res.newVertices : [];
    engine.selectedEdges[node.id] = gran === "edge" ? res.newEdges : [];
    engine.selectedFaces[node.id] = [];
    const edited = engine.getNode(node.id);
    if (!edited || !edited.mesh) return "Extrude failed";
    this.refreshGeometry(obj, edited);

    const pivot = this.pivotOfVertices(edited, obj, res.newVertices);
    if (!pivot) return "Extrude failed";
    // No normal axis: a free move in the view plane (X/Y/Z, numbers and Ctrl snap still apply).
    const session = this.makeSession("extrude", beforeSnap, pivot, null);
    session.edit = {
      nodeId: node.id,
      nodeObj: obj,
      baseMesh: clonePolyMeshData(edited.mesh),
      vertexIndices: res.newVertices,
      space: this.meshSpace(obj, edited),
    };
    this.begin(session);
    return null;
  }

  private defaultMaterialId(node: ModelNode): string {
    return (
      node.mesh?.faces[0]?.materialId ??
      pixelEngine.model3d.materials[0]?.id ??
      DEFAULT_MODEL3D_MATERIAL_ID
    );
  }

  private beginFaceExtrude(
    beforeSnap: string,
    node: ModelNode,
    obj: THREE.Object3D,
    faceIds: ReadonlyArray<string>
  ): string | null {
    const engine = pixelEngine.model3d;
    if (!node.mesh) return "Extrude failed";
    const res = extrudeFaces(node.mesh, faceIds, 0);
    if (res.extrudedFaceIds.length === 0) return "Select one or more faces, edges or vertices to extrude";
    engine.updateNode(node.id, { mesh: res.mesh });
    engine.selectedFaces[node.id] = res.extrudedFaceIds;
    const edited = engine.getNode(node.id);
    if (!edited || !edited.mesh) return "Extrude failed";
    this.refreshGeometry(obj, edited);

    // Average face normal (local -> world with the normal matrix) is the grab axis.
    let sum: Vec3 = [0, 0, 0];
    const idSet = new Set(res.extrudedFaceIds);
    for (const f of edited.mesh.faces) {
      if (!idSet.has(f.id)) continue;
      const n = computeFaceNormal(edited.mesh.vertices, f);
      sum = [sum[0] + n[0], sum[1] + n[1], sum[2] + n[2]];
    }
    obj.updateMatrixWorld(true);
    const nm = new THREE.Matrix3().getNormalMatrix(obj.matrixWorld);
    const worldNormal = safeNormalize(
      toVec3(new THREE.Vector3(...sum).applyMatrix3(nm))
    ) ?? [0, 1, 0];

    const verts = this.affectedVertices(edited);
    const pivot = this.pivotOfVertices(edited, obj, verts);
    if (!pivot) return "Extrude failed";
    const session = this.makeSession("extrude", beforeSnap, pivot, worldNormal);
    session.edit = {
      nodeId: node.id,
      nodeObj: obj,
      baseMesh: clonePolyMeshData(edited.mesh),
      vertexIndices: verts,
      space: this.meshSpace(obj, edited),
    };
    this.begin(session);
    return null;
  }

  /**
   * Ctrl+Right-click (Blender "extrude to cursor"): vertex mode adds a vertex at the cursor,
   * joined to the selected vertex by a loose edge (nothing selected: an isolated vertex); edge
   * mode extrudes the selected edges so they land on the cursor, stitching quads. The cursor
   * sits on the view-facing plane through the selection. One undo step; null on success.
   */
  extrudeToCursor(clientX: number, clientY: number): string | null {
    if (this.isActive()) return null;
    const engine = pixelEngine.model3d;
    const gran = engine.selectionGranularity;
    if (gran !== "vertex" && gran !== "edge") return "Extrude to cursor works in vertex or edge select";
    const cam = this.ctx.getCamera();
    const rect = this.hostRect();
    if (!cam || !rect) return "3D viewport is not ready";
    const target = this.activeEditableMesh();
    if (target.error !== null) return target.error;
    const { node, obj } = target;
    if (!node.mesh) return "Select a mesh node first";

    const verts = this.affectedVertices(node);
    if (gran === "edge" && verts.length === 0) return "Select an edge to extrude to the cursor";

    // View-facing plane through the selection (or the object origin when nothing is selected).
    const anchor =
      this.pivotOfVertices(node, obj, verts) ??
      new THREE.Vector3().setFromMatrixPosition(obj.matrixWorld);
    cam.updateMatrixWorld();
    const camDir = new THREE.Vector3();
    cam.getWorldDirection(camDir);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, anchor);
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, cam);
    const hit = rc.ray.intersectPlane(plane, new THREE.Vector3());
    if (!hit) return "The cursor does not reach the extrude plane";

    obj.updateMatrixWorld(true);
    const ppu = this.ppu();
    const pv = node.transform.pivot;
    const local = obj.worldToLocal(hit.clone()).multiplyScalar(ppu);
    const cursor: Vec3 = [local.x + pv[0], local.y + pv[1], local.z + pv[2]];

    const beforeSnap = pixelEngine.model3dHistory.captureSnapshot(engine);
    let mesh: PolyMeshData;
    let selVerts: number[];
    let selEdges: Array<[number, number]> = [];
    if (verts.length === 0) {
      const added = addVertexWithLooseEdge(node.mesh, null, cursor);
      mesh = added.mesh;
      selVerts = [added.vertexIndex];
    } else {
      const res = extrudeVerticesAndEdges(
        node.mesh,
        gran,
        engine.selectedVertices[node.id] ?? [],
        engine.selectedEdges[node.id] ?? [],
        this.defaultMaterialId(node)
      );
      if (res.newVertices.length === 0) {
        return gran === "edge" ? "Select an edge to extrude to the cursor" : "Select a vertex to extrude to the cursor";
      }
      const centroid = computeVerticesCentroid(res.mesh.vertices, res.newVertices) ?? cursor;
      mesh = transformMeshVertices(res.mesh, res.newVertices, {
        translation: [cursor[0] - centroid[0], cursor[1] - centroid[1], cursor[2] - centroid[2]],
      });
      selVerts = res.newVertices;
      selEdges = res.newEdges;
    }
    engine.updateNode(node.id, { mesh });
    engine.selectedVertices[node.id] = gran === "vertex" ? selVerts : [];
    engine.selectedEdges[node.id] = gran === "edge" ? selEdges : [];
    engine.selectedFaces[node.id] = [];
    const edited = engine.getNode(node.id);
    if (edited) this.refreshGeometry(obj, edited);
    commitModel3DUndoStep(beforeSnap, "Extrude to Cursor");
    clearLastOperation();
    return null;
  }

  private captureScalarBase(node: ModelNode, obj: THREE.Object3D, apply: ScalarTarget["apply"]): ScalarTarget | null {
    const engine = pixelEngine.model3d;
    if (!node.mesh) return null;
    return {
      nodeId: node.id,
      nodeObj: obj,
      baseMesh: clonePolyMeshData(node.mesh),
      baseGranularity: engine.selectionGranularity,
      baseVertices: [...(engine.selectedVertices[node.id] ?? [])],
      baseEdges: (engine.selectedEdges[node.id] ?? []).map(([a, b]) => [a, b] as [number, number]),
      baseFaces: [...(engine.selectedFaces[node.id] ?? [])],
      lastValue: 0,
      apply,
    };
  }

  private beginInset(beforeSnap: string): string | null {
    const engine = pixelEngine.model3d;
    if (engine.selectionGranularity !== "face") {
      return "Inset works on faces — press 3 for face select";
    }
    const target = this.activeEditableMesh();
    if (target.error !== null) return target.error;
    const { node, obj } = target;
    const faceIds = [...(engine.selectedFaces[node.id] ?? [])];
    if (faceIds.length === 0) return "Select one or more faces to inset";
    const verts = this.affectedVertices(node);
    const pivot = this.pivotOfVertices(node, obj, verts);
    if (!pivot) return "Nothing selected";
    const scalar = this.captureScalarBase(node, obj, (value) => {
      const n = engine.getNode(node.id);
      if (!n) return;
      const base = scalar!.baseMesh;
      if (value <= 1e-6) {
        n.mesh = clonePolyMeshData(base);
        engine.selectedFaces[node.id] = [...scalar!.baseFaces];
        return;
      }
      const res = insetFaces(base, faceIds, value);
      n.mesh = res.mesh;
      engine.selectedFaces[node.id] = res.innerFaceIds.length > 0 ? res.innerFaceIds : [...faceIds];
    });
    if (!scalar) return "Inset failed";
    const session = this.makeSession("inset", beforeSnap, pivot, null);
    session.scalar = scalar;
    this.begin(session);
    return null;
  }

  private beginBevel(beforeSnap: string): string | null {
    const engine = pixelEngine.model3d;
    const gran = engine.selectionGranularity;
    if (gran === "face") return "Bevel works on edges or vertices — press 2 for edge select";
    const target = this.activeEditableMesh();
    if (target.error !== null) return target.error;
    const { node, obj } = target;
    const edges = (engine.selectedEdges[node.id] ?? []).map(([a, b]) => [a, b] as [number, number]);
    const verts = [...(engine.selectedVertices[node.id] ?? [])];
    if (gran === "edge" && edges.length === 0) return "Select one or more edges to bevel";
    if (gran === "vertex" && verts.length === 0) return "Select one or more vertices to bevel";
    const pivotVerts = this.affectedVertices(node);
    const pivot = this.pivotOfVertices(node, obj, pivotVerts);
    if (!pivot) return "Nothing selected";
    const bevelState = { segments: MIN_BEVEL_SEGMENTS };
    const scalar = this.captureScalarBase(node, obj, (value) => {
      const n = engine.getNode(node.id);
      const s = scalar!;
      if (!n) return;
      if (value <= 1e-6) {
        n.mesh = clonePolyMeshData(s.baseMesh);
        engine.setSelectionGranularity(s.baseGranularity);
        engine.selectedVertices[node.id] = [...s.baseVertices];
        engine.selectedEdges[node.id] = s.baseEdges.map(([a, b]) => [a, b] as [number, number]);
        engine.selectedFaces[node.id] = [...s.baseFaces];
        return;
      }
      const res =
        gran === "edge" ? bevelEdges(s.baseMesh, edges, value, bevelState.segments) : bevelVertices(s.baseMesh, verts, value);
      n.mesh = res.mesh;
      engine.selectedVertices[node.id] = [];
      engine.selectedEdges[node.id] = [];
      engine.setSelectionGranularity("face");
      engine.selectedFaces[node.id] = res.bevelFaceIds;
    });
    if (!scalar) return "Bevel failed";
    const session = this.makeSession("bevel", beforeSnap, pivot, null);
    session.scalar = scalar;
    // Only edge bevels have a rounded profile; the wheel / PageUp / PageDown change its segments.
    if (gran === "edge") session.bevel = bevelState;
    this.begin(session);
    return null;
  }

  /** Alt+S: moves the selected vertices along their averaged vertex normals (negative shrinks). */
  private beginShrinkFatten(beforeSnap: string): string | null {
    const engine = pixelEngine.model3d;
    const target = this.activeEditableMesh();
    if (target.error !== null) return target.error;
    const { node, obj } = target;
    const verts = this.affectedVertices(node);
    if (verts.length === 0) return "Nothing selected — select the vertices, edges or faces to shrink / fatten";
    const pivot = this.pivotOfVertices(node, obj, verts);
    if (!pivot) return "Nothing selected";
    const scalar = this.captureScalarBase(node, obj, (value) => {
      const n = engine.getNode(node.id);
      if (!n) return;
      n.mesh = shrinkFatten(scalar!.baseMesh, verts, value);
    });
    if (!scalar) return "Shrink/Fatten failed";
    const session = this.makeSession("shrinkFatten", beforeSnap, pivot, null);
    session.scalar = scalar;
    this.begin(session);
    return null;
  }

  /** Alt+E > Extrude Faces Along Normals: region extrude, then fatten along the vertex normals. */
  private beginExtrudeNormals(beforeSnap: string): string | null {
    const engine = pixelEngine.model3d;
    if (engine.selectionGranularity !== "face") return "Extrude along normals works on faces — press 3 for face select";
    const target = this.activeEditableMesh();
    if (target.error !== null) return target.error;
    const { node, obj } = target;
    const faceIds = [...(engine.selectedFaces[node.id] ?? [])];
    if (faceIds.length === 0) return "Select one or more faces to extrude";
    const pivot = this.pivotOfVertices(node, obj, this.affectedVertices(node));
    if (!pivot) return "Nothing selected";
    const scalar = this.captureScalarBase(node, obj, (value) => {
      const n = engine.getNode(node.id);
      if (!n) return;
      const res = extrudeFaces(scalar!.baseMesh, faceIds, 0);
      const caps = new Set(res.extrudedFaceIds);
      const verts = collectAffectedVertexIndices(res.mesh, "face", [], [], res.extrudedFaceIds);
      n.mesh = shrinkFatten(res.mesh, verts, value, caps);
      engine.selectedFaces[node.id] = res.extrudedFaceIds;
    });
    if (!scalar) return "Extrude failed";
    const session = this.makeSession("extrudeNormals", beforeSnap, pivot, null);
    session.scalar = scalar;
    this.begin(session);
    return null;
  }

  /** Alt+E > Extrude Individual Faces: every face lifts off on its own along its own normal. */
  private beginExtrudeIndividual(beforeSnap: string): string | null {
    const engine = pixelEngine.model3d;
    if (engine.selectionGranularity !== "face") return "Individual extrude works on faces — press 3 for face select";
    const target = this.activeEditableMesh();
    if (target.error !== null) return target.error;
    const { node, obj } = target;
    const faceIds = [...(engine.selectedFaces[node.id] ?? [])];
    if (faceIds.length === 0) return "Select one or more faces to extrude";
    const pivot = this.pivotOfVertices(node, obj, this.affectedVertices(node));
    if (!pivot) return "Nothing selected";
    const scalar = this.captureScalarBase(node, obj, (value) => {
      const n = engine.getNode(node.id);
      if (!n) return;
      const res = extrudeIndividualFaces(scalar!.baseMesh, faceIds, value);
      n.mesh = res.mesh;
      engine.selectedFaces[node.id] = res.extrudedFaceIds;
    });
    if (!scalar) return "Extrude failed";
    const session = this.makeSession("extrudeIndividual", beforeSnap, pivot, null);
    session.scalar = scalar;
    this.begin(session);
    return null;
  }

  // -------------------------------------------------------------------------
  // Session lifecycle
  // -------------------------------------------------------------------------

  private begin(session: ModalSession): void {
    this.session = session;
    this.lockInput();
    window.addEventListener("keydown", this.onSessionKeyDown, true);
    window.addEventListener("keyup", this.onSessionKeyUp, true);
    window.addEventListener("pointerdown", this.onSessionPointerDown, true);
    window.addEventListener("pointermove", this.onSessionPointerMove, true);
    window.addEventListener("wheel", this.onSessionWheel, { capture: true, passive: false });
    window.addEventListener("contextmenu", this.onContextMenu, true);
    this.refreshSnapFlags(session);
    this.syncAxisLine();
    this.update();
  }

  private lockInput(): void {
    const orbit = this.ctx.getOrbit();
    this.orbitWasEnabled = orbit?.enabled ?? true;
    if (orbit) orbit.enabled = false;
    const transform = this.ctx.getTransform();
    if (transform) {
      transform.enabled = false;
      transform.getHelper().visible = false;
    }
  }

  private unlockInput(): void {
    const orbit = this.ctx.getOrbit();
    if (orbit) orbit.enabled = this.orbitWasEnabled;
    const transform = this.ctx.getTransform();
    if (transform) {
      transform.enabled = true;
      transform.getHelper().visible = true;
    }
  }

  private endSession(): void {
    const s = this.session;
    this.session = null;
    window.removeEventListener("keydown", this.onSessionKeyDown, true);
    window.removeEventListener("keyup", this.onSessionKeyUp, true);
    window.removeEventListener("pointerdown", this.onSessionPointerDown, true);
    window.removeEventListener("pointermove", this.onSessionPointerMove, true);
    window.removeEventListener("wheel", this.onSessionWheel, true);
    // The right-click that cancels is followed by a contextmenu event: keep suppressing it briefly.
    window.setTimeout(() => window.removeEventListener("contextmenu", this.onContextMenu, true), 300);
    if (s) for (const line of s.axisLines) this.removeAxisLine(line);
    if (s?.propCircle) this.removeAxisLine(s.propCircle);
    this.ctx.setSnapIndicator(null);
    this.unlockInput();
    this.ctx.setHud(null);
    this.ctx.requestRender();
  }

  confirmSession(): void {
    const s = this.session;
    if (!s) return;
    this.endSession();
    const label = modalLabel(s.kind);
    const changed = commitModel3DUndoStep(s.beforeSnap, label);
    if (changed) this.recordLastOp(s, label);
    else clearLastOperation();
  }

  /** Feeds the Last Operation panel after a confirmed extrude / inset / bevel. */
  private recordLastOp(s: ModalSession, label: string): void {
    if (!isRecordedModal(s.kind)) {
      clearLastOperation();
      return;
    }
    const engine = pixelEngine.model3d;
    const nodeId = s.scalar?.nodeId ?? s.edit?.nodeId;
    if (!nodeId) return;
    let before: Model3DSceneSnapshot;
    try {
      before = JSON.parse(s.beforeSnap) as Model3DSceneSnapshot;
    } catch {
      return;
    }
    const selection = {
      vertices: [...(before.selectedVertices?.[nodeId] ?? [])],
      edges: (before.selectedEdges?.[nodeId] ?? []).map(([a, b]): [number, number] => [a, b]),
      faces: [...(before.selectedFaces?.[nodeId] ?? [])],
    };
    let params: Record<string, number>;
    if (s.kind === "extrude" && s.customAxis === null) {
      // Vertex / edge extrusion: a free move; record the average offset of the new vertices.
      const node = engine.getNode(nodeId);
      const base = s.edit?.baseMesh;
      if (!node?.mesh || !base || !s.edit || s.edit.vertexIndices.length === 0) return;
      let dx = 0;
      let dy = 0;
      let dz = 0;
      for (const vi of s.edit.vertexIndices) {
        const a = base.vertices[vi];
        const b = node.mesh.vertices[vi];
        if (!a || !b) continue;
        dx += b[0] - a[0];
        dy += b[1] - a[1];
        dz += b[2] - a[2];
      }
      const cnt = s.edit.vertexIndices.length;
      params = { x: dx / cnt, y: dy / cnt, z: dz / cnt };
      for (const k of Object.keys(params)) params[k] = Math.round(params[k] * 1000) / 1000;
      recordLastOperation({
        kind: "extrudeMove",
        nodeId,
        params,
        label,
        granularity: before.selectionGranularity,
        selection,
      });
      return;
    }
    if (s.kind === "extrude") {
      const node = engine.getNode(nodeId);
      const base = s.edit?.baseMesh;
      if (!node?.mesh || !base || !s.edit) return;
      const faceIds = new Set(engine.selectedFaces[nodeId] ?? []);
      let nx = 0;
      let ny = 0;
      let nz = 0;
      for (const f of base.faces) {
        if (!faceIds.has(f.id)) continue;
        const n = computeFaceNormal(base.vertices, f);
        nx += n[0];
        ny += n[1];
        nz += n[2];
      }
      const len = Math.hypot(nx, ny, nz);
      if (len < 1e-9 || s.edit.vertexIndices.length === 0) return;
      let dx = 0;
      let dy = 0;
      let dz = 0;
      for (const vi of s.edit.vertexIndices) {
        const a = base.vertices[vi];
        const b = node.mesh.vertices[vi];
        if (!a || !b) continue;
        dx += b[0] - a[0];
        dy += b[1] - a[1];
        dz += b[2] - a[2];
      }
      const cnt = s.edit.vertexIndices.length;
      params = { distance: (dx * nx + dy * ny + dz * nz) / (len * cnt) };
    } else if (s.kind === "inset") {
      params = { thickness: s.scalar?.lastValue ?? 0, depth: 0 };
    } else if (s.kind === "shrinkFatten" || s.kind === "extrudeNormals" || s.kind === "extrudeIndividual") {
      params = { distance: s.scalar?.lastValue ?? 0 };
    } else {
      params = { width: s.scalar?.lastValue ?? 0, segments: s.bevel?.segments ?? 1 };
    }
    for (const k of Object.keys(params)) params[k] = Math.round(params[k] * 1000) / 1000;
    recordLastOperation({
      kind: s.kind,
      nodeId,
      params,
      label,
      granularity: before.selectionGranularity,
      selection,
    });
  }

  cancelSession(): void {
    const s = this.session;
    if (!s) return;
    this.endSession();
    restoreModel3DSnapshot(s.beforeSnap);
  }

  private readonly onContextMenu = (e: Event) => {
    e.preventDefault();
  };

  // -------------------------------------------------------------------------
  // Applying
  // -------------------------------------------------------------------------

  /** Axis / plane constraint for the session in world space (a constraint key overrides the extrude normal). */
  private activeConstraint(s: ModalSession): { axis: Vec3 | null; planeNormal: Vec3 | null; lines: Array<{ dir: Vec3; name: ModalAxis | null }> } {
    if (s.constraint) {
      s.frames ??= this.computeFrames(s);
      return resolveConstraint(s.constraint, s.frames);
    }
    return {
      axis: s.customAxis,
      planeNormal: null,
      lines: s.customAxis ? [{ dir: s.customAxis, name: null }] : [],
    };
  }

  /** World-space Local and Normal orientation frames for the session's target. */
  private computeFrames(s: ModalSession): OrientationFrames {
    const obj = s.edit?.nodeObj ?? s.objects?.find((o) => o.node.id === pixelEngine.model3d.activeNodeId)?.obj ?? s.objects?.[0]?.obj;
    let local: OrientationFrame | null = null;
    if (obj) {
      obj.updateMatrixWorld(true);
      const axes = [0, 1, 2].map((i) => {
        const col = new THREE.Vector3().setFromMatrixColumn(obj.matrixWorld, i).normalize();
        return toVec3(col);
      });
      local = [axes[0], axes[1], axes[2]];
    }
    let normal: OrientationFrame | null = null;
    if (s.edit && obj) {
      const normals = averagedVertexNormals(s.edit.baseMesh);
      let sum: Vec3 = [0, 0, 0];
      for (const v of s.edit.vertexIndices) {
        const n = normals.get(v);
        if (n) sum = [sum[0] + n[0], sum[1] + n[1], sum[2] + n[2]];
      }
      if (vec3Length(sum) > 1e-9) {
        const nm = new THREE.Matrix3().getNormalMatrix(obj.matrixWorld);
        const world = safeNormalize(toVec3(new THREE.Vector3(...sum).applyMatrix3(nm)));
        if (world) normal = buildNormalFrame(world);
      }
    }
    return { local, normal };
  }

  private resolveOp(s: ModalSession): ResolvedModalOp {
    const kind = s.kind === "extrude" ? "grab" : (s.kind as "grab" | "rotate" | "scale");
    const c = this.activeConstraint(s);
    return resolveModalOp({
      kind,
      pivotScreen: s.pivotScreen,
      startPointer: s.startPointer,
      pointer: s.effPointer,
      axis: c.axis,
      planeNormal: c.planeNormal,
      typed: s.typed,
      snap: s.snap,
      snapPx: this.snapPx(),
      ppu: this.ppu(),
      view: this.viewBasis(s.pivotWorld),
    });
  }

  private update(): void {
    const s = this.session;
    if (!s) return;
    const engine = pixelEngine.model3d;

    if (s.scalar) {
      const sc = s.scalar;
      const resolve = s.kind === "bevel" || s.kind === "inset" ? resolveDistanceValue : resolveSignedDistanceValue;
      const value = resolve({
        pivotScreen: s.pivotScreen,
        startPointer: s.startPointer,
        pointer: s.effPointer,
        typed: s.typed,
        snap: s.snap,
        snapPx: this.snapPx(),
        ppu: this.ppu(),
        worldPerPixel: this.viewBasis(s.pivotWorld).worldPerPixel,
      });
      sc.apply(value);
      sc.lastValue = value;
      const node = engine.getNode(sc.nodeId);
      if (node) this.refreshGeometry(sc.nodeObj, node);
      const extras: string[] = [];
      if (s.bevel) extras.push(`${s.bevel.segments} segment${s.bevel.segments === 1 ? "" : "s"} (wheel)`);
      if (s.precise) extras.push("precision");
      this.ctx.setHud(
        formatModalHud({ kind: s.kind, axis: null, typed: s.typed, value, snap: s.snap, extras })
      );
      return;
    }

    if (s.slide && s.edit) {
      this.updateSlide(s, s.edit, s.slide);
      return;
    }

    const op = this.resolveOpWithSnap(s);
    const prop = this.proportionalWeights(s);
    let objProp: Map<string, number> | null = null;
    let clipping: ReturnType<typeof mirrorClipPlanes> = [];
    if (s.edit) {
      const node = engine.getNode(s.edit.nodeId);
      if (node) {
        const edit = s.edit;
        if (edit.islands && op.kind !== "grab") {
          // Individual Origins: each island transforms about its own center.
          let mesh = edit.baseMesh;
          for (const island of edit.islands) {
            mesh = transformMeshVerticesByOp(mesh, island.vertices, edit.space, op, island.pivotWorld);
          }
          node.mesh = mesh;
        } else {
          node.mesh = prop
            ? transformMeshVerticesProportional(edit.baseMesh, edit.vertexIndices, prop, edit.space, op, toVec3(s.pivotWorld))
            : transformMeshVerticesByOp(edit.baseMesh, edit.vertexIndices, edit.space, op, toVec3(s.pivotWorld));
        }
        if (edit.symmetry && node.mesh) {
          applySymmetry(edit.baseMesh.vertices, node.mesh.vertices, edit.symmetry.maps, edit.symmetry.center);
        }
        clipping = mirrorClipPlanes(node.modifiers, node.transform.pivot);
        if (clipping.length > 0 && node.mesh) clipVerticesToPlanes(edit.baseMesh.vertices, node.mesh.vertices, clipping);
        this.refreshGeometry(edit.nodeObj, node);
      }
    } else if (s.objects) {
      objProp = this.objectProportionalWeights(s);
      const extra = s.propObjects ?? [];
      for (const t of extra) t.weight = objProp?.get(t.node.id) ?? 0;
      this.applyToObjects([...s.objects, ...extra], op, s.pivotWorld);
    }
    const hudExtras = this.hudExtras(s, prop !== null || objProp !== null);
    if (clipping.length > 0) hudExtras.push("Clipping");
    if (s.edit?.symmetry) hudExtras.push(s.edit.symmetry.label);
    this.ctx.setHud(
      formatModalHud({
        kind: s.kind,
        axis: null,
        constraintLabel: s.constraint ? constraintLabel(s.constraint) : undefined,
        normalAxis: s.constraint === null && s.customAxis !== null,
        typed: s.typed,
        op,
        snap: s.snap,
        extras: hudExtras,
      })
    );
    this.syncPropCircle(s, prop !== null || objProp !== null, op);
    this.ctx.requestRender();
  }

  // -------------------------------------------------------------------------
  // Snapping and proportional editing
  // -------------------------------------------------------------------------

  /** A grab, or a vertex / edge extrude (a free move that may snap to elements too). */
  private isGrabLike(s: ModalSession): boolean {
    return s.kind === "grab" || (s.kind === "extrude" && s.customAxis === null);
  }

  /** Recomputes the snap flags from the header toggle and the held Ctrl key. */
  private refreshSnapFlags(s: ModalSession): void {
    const st = useEditorStore.getState().studio3d;
    s.snapOn = snapActive(st.snapEnabled, s.ctrl);
    const elementSnap = this.isGrabLike(s) && st.snapTarget !== "increment";
    s.snap = s.snapOn && !elementSnap;
  }

  /** Grab op, replaced by a snapped translation when an element target is under the cursor. */
  private resolveOpWithSnap(s: ModalSession): ResolvedModalOp {
    const op = this.resolveOp(s);
    this.ctx.setSnapIndicator(null);
    const st = useEditorStore.getState().studio3d;
    if (!this.isGrabLike(s) || !s.snapOn || st.snapTarget === "increment" || s.typed || op.kind !== "grab") {
      return op;
    }
    const cam = this.ctx.getCamera();
    const rect = this.hostRect();
    if (!cam || !rect) return op;
    const set = this.ensureSnapSet(s);
    if (!set) return op;
    const project = makeProjector(cam, rect.width, rect.height);
    const hit = findSnapPoint(set.cands, {
      target: st.snapTarget,
      pointer: s.pointer,
      project,
      ray: st.snapTarget === "face" ? pointerRay(cam, rect.width, rect.height, s.pointer) : undefined,
      thresholdPx: 14,
    });
    if (!hit) return op;
    const source = snapSourcePoint({
      snapWith: st.snapWith,
      moving: set.moving,
      pivot: toVec3(s.pivotWorld),
      active: set.active,
      startPointer: s.startPointer,
      project,
    });
    let t = snapTranslation(source, hit.point);
    const c = this.activeConstraint(s);
    if (c.axis) t = vec3Scale(c.axis, vec3Dot(t, c.axis));
    else if (c.planeNormal) t = [0, 1, 2].map((i) => t[i] - c.planeNormal![i] * vec3Dot(t, c.planeNormal!)) as Vec3;
    this.ctx.setSnapIndicator(hit.point);
    return { kind: "grab", translation: t, valuePx: vec3Length(t) * this.ppu() };
  }

  private ensureSnapSet(s: ModalSession): SnapSet | null {
    if (s.snapSet) return s.snapSet;
    const engine = pixelEngine.model3d;
    if (s.edit) {
      s.snapSet = buildEditSnapSet(
        engine,
        this.ctx.getNodeObjects(),
        s.edit.nodeId,
        s.edit.baseMesh,
        s.edit.vertexIndices,
        this.ppu()
      );
    } else if (s.objects) {
      s.snapSet = buildObjectSnapSet(
        engine,
        this.ctx.getNodeObjects(),
        new Set(s.objects.map((o) => o.node.id)),
        engine.activeNodeId,
        this.ppu()
      );
    }
    return s.snapSet ?? null;
  }

  /** Proportional weights for the current settings, or null when proportional editing is off here. */
  private proportionalWeights(s: ModalSession): Map<number, number> | null {
    const st = useEditorStore.getState().studio3d;
    const edit = s.edit;
    if (!st.proportional || !edit || s.scalar || s.slide || edit.islands) return null;
    if (s.kind !== "grab" && s.kind !== "rotate" && s.kind !== "scale") return null;
    const key = `${st.proportionalSize}|${st.proportionalFalloff}|${st.proportionalConnected}`;
    if (s.prop?.key === key) return s.prop.weights;
    if (!edit.positionsPx) {
      const ppu = this.ppu();
      edit.positionsPx = edit.baseMesh.vertices.map((v): Vec3 => {
        const w = meshLocalToWorld(edit.space, v);
        return [w[0] * ppu, w[1] * ppu, w[2] * ppu];
      });
    }
    const weights = proportionalWeights({
      mesh: edit.visMesh ?? edit.baseMesh,
      positions: edit.positionsPx,
      selected: edit.vertexIndices,
      radius: st.proportionalSize,
      falloff: st.proportionalFalloff,
      connected: st.proportionalConnected,
    });
    s.prop = { key, weights };
    return weights;
  }

  /** Object Mode: weights of the unselected nodes near the selection, or null when proportional editing is off. */
  private objectProportionalWeights(s: ModalSession): Map<string, number> | null {
    const st = useEditorStore.getState().studio3d;
    if (!st.proportional || !s.objects || !s.propObjects) return null;
    if (s.kind !== "grab" && s.kind !== "rotate" && s.kind !== "scale") return null;
    const key = `${st.proportionalSize}|${st.proportionalFalloff}`;
    if (s.objProp?.key === key) return s.objProp.weights;
    const weights = objectProportionalWeights({
      nodes: s.propNodes ?? [],
      selected: s.propSelected ?? new Set(),
      radius: st.proportionalSize,
      falloff: st.proportionalFalloff,
    });
    s.objProp = { key, weights };
    return weights;
  }

  private hudExtras(s: ModalSession, proportional: boolean): string[] {
    const st = useEditorStore.getState().studio3d;
    const out: string[] = [];
    if (s.snapOn && this.isGrabLike(s) && st.snapTarget !== "increment") {
      out.push(`Snap ${snapTargetLabel(st.snapTarget)}`);
    }
    if (s.precise) out.push("precision");
    if (s.edit?.islands && s.kind !== "grab") out.push("Individual Origins");
    else if (s.objects?.some((o) => o.ownPivot)) out.push("Individual Origins");
    if (proportional) {
      out.push(
        `PE ${falloffLabel(st.proportionalFalloff)} ${trimFactor(st.proportionalSize)} px${st.proportionalConnected ? " connected" : ""}`
      );
    }
    return out;
  }

  /** Camera-facing circle at the pivot (following a grab) showing the proportional radius. */
  private syncPropCircle(s: ModalSession, on: boolean, op: ResolvedModalOp): void {
    const scene = this.ctx.getScene();
    const cam = this.ctx.getCamera();
    if (!scene || !cam) return;
    if (!on) {
      if (s.propCircle) {
        this.removeAxisLine(s.propCircle);
        s.propCircle = null;
      }
      return;
    }
    if (!s.propCircle) {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i < 64; i++) {
        const a = (i / 64) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a), Math.sin(a), 0));
      }
      const circle = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true, opacity: 0.85 })
      );
      circle.renderOrder = 32;
      circle.frustumCulled = false;
      scene.add(circle);
      s.propCircle = circle;
    }
    const st = useEditorStore.getState().studio3d;
    const p = s.pivotWorld;
    const t = op.kind === "grab" ? op.translation : [0, 0, 0];
    const r = st.proportionalSize / this.ppu();
    s.propCircle.position.set(p.x + t[0], p.y + t[1], p.z + t[2]);
    s.propCircle.scale.set(r, r, r);
    s.propCircle.quaternion.copy(cam.quaternion);
  }

  /** Wheel / PageUp / PageDown: grow or shrink the proportional radius. */
  private adjustProportionalSize(s: ModalSession, grow: boolean): void {
    const st = useEditorStore.getState();
    if (!st.studio3d.proportional || !(s.edit || s.objects) || s.scalar || s.slide) return;
    st.patchStudio3D({ proportionalSize: stepProportionalSize(st.studio3d.proportionalSize, grow) });
    this.update();
  }

  private readonly onSessionWheel = (e: WheelEvent) => {
    const s = this.session;
    if (!s) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (e.deltaY === 0) return;
    if (s.bevel) this.adjustBevelSegments(s, e.deltaY < 0);
    else this.adjustProportionalSize(s, e.deltaY < 0);
  };

  /** Bevel: wheel / PageUp / PageDown change the number of profile segments (1..6). */
  private adjustBevelSegments(s: ModalSession, more: boolean): void {
    if (!s.bevel) return;
    s.bevel.segments = Math.max(MIN_BEVEL_SEGMENTS, Math.min(MAX_BEVEL_SEGMENTS, s.bevel.segments + (more ? 1 : -1)));
    this.update();
  }

  private applyToObjects(objects: ObjectTarget[], op: ResolvedModalOp, sharedPivot: THREE.Vector3): void {
    const ppu = this.ppu();
    const matrixFor = (op: ResolvedModalOp, pivot: THREE.Vector3): THREE.Matrix4 => {
    const opMatrix = new THREE.Matrix4();
    if (op.kind === "grab") {
      opMatrix.makeTranslation(op.translation[0], op.translation[1], op.translation[2]);
    } else {
      const about = new THREE.Matrix4();
      if (op.kind === "rotate") {
        about.makeRotationAxis(new THREE.Vector3(...op.axis).normalize(), op.angleRad);
      } else if (op.axis || op.planeNormal) {
        // Axis: scale along k only. Plane lock: scale everything except along k.
        const k = new THREE.Vector3(...(op.axis ?? op.planeNormal!)).normalize();
        const f = op.axis ? op.factor - 1 : 1 - op.factor;
        const base = op.axis ? 1 : op.factor;
        about.set(
          base + f * k.x * k.x, f * k.x * k.y, f * k.x * k.z, 0,
          f * k.y * k.x, base + f * k.y * k.y, f * k.y * k.z, 0,
          f * k.z * k.x, f * k.z * k.y, base + f * k.z * k.z, 0,
          0, 0, 0, 1
        );
      } else {
        about.makeScale(op.factor, op.factor, op.factor);
      }
      opMatrix
        .makeTranslation(pivot.x, pivot.y, pivot.z)
        .multiply(about)
        .multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
    }

    return opMatrix;
    };
    const fullMatrix = matrixFor(op, sharedPivot);

    for (const t of objects) {
      const w = t.weight ?? 1;
      if (w <= 0) {
        if (t.touched) {
          // Dropped out of the radius: back to the exact starting transform.
          t.node.transform.position = [...t.baseTransform.position];
          t.node.transform.rotation = [...t.baseTransform.rotation];
          t.node.transform.scale = [...t.baseTransform.scale];
          const par = t.obj.parent;
          if (par) par.updateMatrixWorld(true);
          (par ? par.matrixWorld.clone().invert().multiply(t.baseWorld) : t.baseWorld.clone()).decompose(
            t.obj.position,
            t.obj.quaternion,
            t.obj.scale
          );
          t.obj.updateMatrixWorld(true);
          t.touched = false;
        }
        continue;
      }
      if (t.weight !== undefined) t.touched = true;
      const opMatrix = t.ownPivot
        ? matrixFor(w < 1 ? weightedOp(op, w) : op, t.ownPivot)
        : w < 1
          ? matrixFor(weightedOp(op, w), sharedPivot)
          : fullMatrix;
      const newWorld = opMatrix.clone().multiply(t.baseWorld);
      const parent = t.obj.parent;
      if (parent) parent.updateMatrixWorld(true);
      const local = parent
        ? parent.matrixWorld.clone().invert().multiply(newWorld)
        : newWorld;
      local.decompose(t.obj.position, t.obj.quaternion, t.obj.scale);
      t.obj.updateMatrixWorld(true);
      const next = objectTransformToNodeTransform(t.obj, t.node, t.parentNode, ppu);
      t.node.transform.position = next.position;
      t.node.transform.rotation = next.rotation;
      t.node.transform.scale = next.scale;
    }
  }

  // -------------------------------------------------------------------------
  // Axis line
  // -------------------------------------------------------------------------

  private removeAxisLine(line: THREE.Line): void {
    line.parent?.remove(line);
    line.geometry.dispose();
    (line.material as THREE.Material).dispose();
  }

  private syncAxisLine(): void {
    const s = this.session;
    const scene = this.ctx.getScene();
    if (!s || !scene) return;
    for (const line of s.axisLines) this.removeAxisLine(line);
    s.axisLines = [];
    if (s.scalar || s.slide) return;
    const p = s.pivotWorld;
    // One line for an axis lock, two for a plane lock; amber for the extrude normal.
    for (const { dir, name } of this.activeConstraint(s).lines) {
      const color = name ? MODAL_AXIS_COLORS[name] : 0xf5b041;
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(p.x - dir[0] * 500, p.y - dir[1] * 500, p.z - dir[2] * 500),
        new THREE.Vector3(p.x + dir[0] * 500, p.y + dir[1] * 500, p.z + dir[2] * 500),
      ]);
      const line = new THREE.Line(
        geo,
        new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.9 })
      );
      line.renderOrder = 30;
      line.frustumCulled = false;
      scene.add(line);
      s.axisLines.push(line);
    }
  }

  // -------------------------------------------------------------------------
  // Session event handlers
  // -------------------------------------------------------------------------

  private readonly onSessionKeyDown = (e: KeyboardEvent) => {
    const s = this.session;
    if (!s) return;
    // Leave function keys (reload, devtools) to the browser.
    if (/^F\d+$/.test(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    if (e.key === "Escape") {
      this.cancelSession();
      return;
    }
    if (e.key === "Enter") {
      this.confirmSession();
      return;
    }
    if (e.key === "Control" || e.key === "Meta") {
      s.ctrl = true;
      this.refreshSnapFlags(s);
      this.update();
      return;
    }
    if (e.key === "Shift") {
      // Precision drag: pointer motion counts a tenth while Shift is held.
      if (!s.precise) {
        s.precise = true;
        this.update();
      }
      return;
    }
    if (e.key === "Alt") return;

    const st = useEditorStore.getState();
    // Shift+Tab toggles snapping, O proportional editing, Alt+O connected-only, PageUp/PageDown the radius.
    if (e.key === "Tab" && e.shiftKey) {
      st.patchStudio3D({ snapEnabled: !st.studio3d.snapEnabled });
      this.refreshSnapFlags(s);
      this.update();
      return;
    }
    if (e.code === "KeyO" && !e.ctrlKey && !e.metaKey && !e.shiftKey && (s.edit || s.objects) && !s.scalar && !s.slide) {
      if (e.altKey) st.patchStudio3D({ proportionalConnected: !st.studio3d.proportionalConnected });
      else if (!e.repeat) st.patchStudio3D({ proportional: !st.studio3d.proportional });
      this.update();
      return;
    }
    if ((e.key === "PageUp" || e.key === "PageDown") && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (s.bevel) this.adjustBevelSegments(s, e.key === "PageUp");
      else this.adjustProportionalSize(s, e.key === "PageUp");
      return;
    }

    const lower = e.key.toLowerCase();
    if (!e.ctrlKey && !e.metaKey && !e.altKey && !s.scalar && !s.slide && (lower === "x" || lower === "y" || lower === "z")) {
      // X / Y / Z: axis lock; Shift = plane lock; again = Local / Normal; a third press clears.
      s.constraint = nextConstraint(s.constraint, lower, e.shiftKey, st.studio3d.transformOrientation, !!s.edit);
      this.syncAxisLine();
      this.update();
      return;
    }
    if (lower === "g" && !e.ctrlKey && !e.metaKey && !e.altKey && s.kind === "grab" && s.edit && !e.repeat) {
      this.switchToSlide(s);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const next = appendTypedChar(s.typed, e.key);
    if (next !== null) {
      s.typed = next;
      this.update();
    }
  };

  private readonly onSessionKeyUp = (e: KeyboardEvent) => {
    const s = this.session;
    if (!s) return;
    if (/^F\d+$/.test(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Control" || e.key === "Meta") {
      s.ctrl = false;
      this.refreshSnapFlags(s);
      this.update();
    }
    if (e.key === "Shift") s.precise = false;
  };

  private readonly onSessionPointerDown = (e: PointerEvent) => {
    if (!this.session) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (e.button === 0) this.confirmSession();
    else if (e.button === 2) this.cancelSession();
  };

  private readonly onSessionPointerMove = (e: PointerEvent) => {
    const s = this.session;
    if (!s) return;
    const rect = this.hostRect();
    if (!rect) return;
    this.lastClient = [e.clientX, e.clientY];
    const raw: Vec2 = [e.clientX - rect.left, e.clientY - rect.top];
    s.precise = e.shiftKey;
    s.effPointer = advancePrecisionPointer(s.effPointer, s.pointer, raw, s.precise);
    s.pointer = raw;
    s.ctrl = e.ctrlKey || e.metaKey;
    this.refreshSnapFlags(s);
    this.update();
  };

  // -------------------------------------------------------------------------
  // Edge slide (G G) and vertex slide (Shift+V)
  // -------------------------------------------------------------------------

  private localToScreen(space: MeshWorldSpace, p: Vec3): Vec2 | null {
    const w = meshLocalToWorld(space, p);
    return this.project(new THREE.Vector3(w[0], w[1], w[2]));
  }

  private beginSlide(kind: "slide" | "vslide", beforeSnap: string): string | null {
    const target = this.activeEditableMesh();
    if (target.error !== null) return target.error;
    const { node, obj } = target;
    const verts = this.affectedVertices(node);
    if (verts.length === 0 || !node.mesh) return "Nothing selected — select the vertices or edge loop to slide";
    const plan = planSlide(visibleMesh(node), verts, kind === "vslide" ? "vertex" : undefined);
    if (!plan) return "Nothing to slide along — the selection has no free neighbouring edges";
    const pivot = this.pivotOfVertices(node, obj, verts);
    if (!pivot) return "Nothing selected";
    const session = this.makeSession(plan.mode === "vertex" ? "vslide" : "slide", beforeSnap, pivot, null);
    session.edit = {
      nodeId: node.id,
      nodeObj: obj,
      baseMesh: clonePolyMeshData(node.mesh),
      vertexIndices: verts,
      space: this.meshSpace(obj, node),
    };
    session.slide = { plan, choice: new Map(), factor: 0 };
    this.begin(session);
    return null;
  }

  /** G pressed during a grab: restore the pre-grab mesh and continue as an edge / vertex slide. */
  private switchToSlide(s: ModalSession): void {
    const edit = s.edit;
    if (!edit) return;
    const plan = planSlide(visibleMesh({ id: edit.nodeId, mesh: edit.baseMesh }), edit.vertexIndices);
    if (!plan) {
      useEditorStore.getState().setStatusMessage("Nothing to slide along — the selection has no free neighbouring edges");
      return;
    }
    const node = pixelEngine.model3d.getNode(edit.nodeId);
    if (!node) return;
    node.mesh = clonePolyMeshData(edit.baseMesh);
    s.kind = plan.mode === "vertex" ? "vslide" : "slide";
    s.slide = { plan, choice: new Map(), factor: 0 };
    s.typed = "";
    s.constraint = null;
    s.startPointer = s.pointer;
    this.syncAxisLine();
    this.update();
  }

  private updateSlide(s: ModalSession, edit: EditTarget, sl: SlideState): void {
    const engine = pixelEngine.model3d;
    const node = engine.getNode(edit.nodeId);
    if (!node) return;
    const base = edit.baseMesh;
    const delta: Vec2 = [s.pointer[0] - s.startPointer[0], s.pointer[1] - s.startPointer[1]];
    const screen = (vi: number) => this.localToScreen(edit.space, base.vertices[vi]);
    const typed = parseTypedNumber(s.typed);
    let moves: SlideMove[] = [];
    let amount = 0;
    let factor = 0;

    if (sl.plan.mode === "edge") {
      const ref = sl.plan.verts[0];
      const origin = screen(ref.v);
      const a = ref.a !== null ? screen(ref.a) : null;
      const b = ref.b !== null ? screen(ref.b) : null;
      factor = typed ?? (origin ? slideFactorFromMouse(origin, a, b, delta) : 0);
      if (typed === null && s.snap) factor = Math.round(factor * 10) / 10;
      factor = Math.max(-1, Math.min(1, factor));
      ({ moves, amount } = edgeSlideMoves(sl.plan, factor));
    } else {
      for (const [v, cands] of sl.plan.candidates) {
        const origin = screen(v);
        if (!origin) continue;
        const pick = pickSlideNeighbor(origin, cands.map(screen), delta);
        if (pick >= 0) sl.choice.set(v, cands[pick]);
      }
      const [refV] = sl.plan.candidates.keys();
      const refTarget = sl.choice.get(refV);
      const refOrigin = screen(refV);
      const refTo = refTarget !== undefined ? screen(refTarget) : null;
      factor = typed ?? (refOrigin && refTo ? slideFactorFromMouse(refOrigin, refTo, null, delta) : 0);
      if (typed === null && s.snap) factor = Math.round(factor * 10) / 10;
      factor = Math.max(0, Math.min(1, factor));
      amount = factor;
      moves = [...sl.choice].map(([v, target]) => ({ v, target }));
    }
    sl.factor = factor;
    node.mesh = slideVertices(base, moves, amount);
    this.refreshGeometry(edit.nodeObj, node);
    const name = s.kind === "vslide" ? "Vertex Slide" : "Edge Slide";
    const range = sl.plan.mode === "edge" ? "-1..1" : "0..1";
    this.ctx.setHud(
      `${name} · ${s.typed || trimFactor(factor)}${s.snap ? " · snap" : ""} — move the mouse, click/Enter confirm, Esc cancel, type a factor (${range}), Ctrl snap`
    );
  }

  // -------------------------------------------------------------------------
  // Interactive loop cut (Ctrl+R)
  // -------------------------------------------------------------------------

  private beginLoopCut(beforeSnap: string): string | null {
    const target = this.activeEditableMesh();
    if (target.error !== null) return target.error;
    const { node, obj } = target;
    if (!node.mesh) return "Select a mesh node first";
    this.lc = {
      beforeSnap,
      nodeId: node.id,
      nodeObj: obj,
      baseMesh: clonePolyMeshData(node.mesh),
      phase: "hover",
      cuts: 1,
      typed: "",
      factor: 0,
      hover: null,
      slide: null,
      previewLine: null,
      pointer: this.pointerInHost(),
    };
    this.lockInput();
    window.addEventListener("keydown", this.onLcKeyDown, true);
    window.addEventListener("keyup", this.onLcKeyUp, true);
    window.addEventListener("pointerdown", this.onLcPointerDown, true);
    window.addEventListener("pointermove", this.onLcPointerMove, true);
    window.addEventListener("wheel", this.onLcWheel, { capture: true, passive: false });
    window.addEventListener("contextmenu", this.onContextMenu, true);
    this.updateLoopCutHover();
    return null;
  }

  private endLoopCut(): LoopCutSession | null {
    const lc = this.lc;
    this.lc = null;
    window.removeEventListener("keydown", this.onLcKeyDown, true);
    window.removeEventListener("keyup", this.onLcKeyUp, true);
    window.removeEventListener("pointerdown", this.onLcPointerDown, true);
    window.removeEventListener("pointermove", this.onLcPointerMove, true);
    window.removeEventListener("wheel", this.onLcWheel, true);
    window.setTimeout(() => window.removeEventListener("contextmenu", this.onContextMenu, true), 300);
    if (lc?.previewLine) this.removeAxisLine(lc.previewLine);
    this.unlockInput();
    this.ctx.setHud(null);
    this.ctx.requestRender();
    return lc;
  }

  cancelLoopCut(): void {
    const lc = this.endLoopCut();
    if (lc && lc.phase === "slide") restoreModel3DSnapshot(lc.beforeSnap);
  }

  private confirmLoopCut(): void {
    const lc = this.lc;
    if (!lc) return;
    const seed = lc.slide?.edge;
    const { cuts, factor } = lc;
    this.endLoopCut();
    if (!seed) return;
    const changed = commitModel3DUndoStep(lc.beforeSnap, "Loop Cut");
    if (!changed) {
      clearLastOperation();
      return;
    }
    recordLastOperation({
      kind: "loopCut",
      nodeId: lc.nodeId,
      params: { cuts, factor: Math.round(factor * 1000) / 1000 },
      label: "Loop Cut",
      granularity: "edge",
      selection: { vertices: [], edges: [[seed[0], seed[1]]], faces: [] },
    });
  }

  /** Face under the pointer on the edited node -> its edge nearest the pointer. */
  private pickLoopCutEdge(lc: LoopCutSession): [number, number] | null {
    const node = pixelEngine.model3d.getNode(lc.nodeId);
    const cam = this.ctx.getCamera();
    const rect = this.hostRect();
    if (!node || !node.mesh || !cam || !rect) return null;
    const ndc = new THREE.Vector2(
      (lc.pointer[0] / rect.width) * 2 - 1,
      -(lc.pointer[1] / rect.height) * 2 + 1
    );
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, cam);
    const hit = rc.intersectObjects(this.ctx.getPickables(), false)[0];
    const ud = hit?.object.userData as MeshLookupUserData | undefined;
    if (!hit || !ud || ud.nodeId !== node.id || hit.faceIndex == null || hit.faceIndex < 0) return null;
    if (!(hit.object.userData?.[CAGE_PICK_FLAG] || getEvaluatedMesh(node, "viewport") === node.mesh)) return null;
    if (hit.faceIndex >= ud.triToFaceIndex.length) return null;
    const faceId = ud.faceIds[ud.triToFaceIndex[hit.faceIndex]];
    const face = node.mesh.faces.find((f) => f.id === faceId);
    if (!face) return null;
    const space = this.meshSpace(lc.nodeObj, node);
    let best: [number, number] | null = null;
    let bestD = Infinity;
    const n = face.verts.length;
    for (let i = 0; i < n; i++) {
      const a = face.verts[i];
      const b = face.verts[(i + 1) % n];
      const pa = this.localToScreen(space, node.mesh.vertices[a]);
      const pb = this.localToScreen(space, node.mesh.vertices[b]);
      if (!pa || !pb) continue;
      const d = pointSegmentDistance(lc.pointer[0], lc.pointer[1], pa[0], pa[1], pb[0], pb[1]).dist;
      if (d < bestD) {
        bestD = d;
        best = [a, b];
      }
    }
    return best;
  }

  private updateLoopCutHover(): void {
    const lc = this.lc;
    if (!lc || lc.phase !== "hover") return;
    const node = pixelEngine.model3d.getNode(lc.nodeId);
    if (!node?.mesh) return;
    const edge = this.pickLoopCutEdge(lc);
    const prev = lc.hover?.edge;
    if (!edge) {
      lc.hover = null;
    } else if (!prev || edgeKey(prev[0], prev[1]) !== edgeKey(edge[0], edge[1])) {
      const ring = findEdgeRing(visibleMesh(node), [edge]);
      lc.hover = ring.quads.length > 0 ? { edge, ring } : null;
    }
    this.syncLoopCutPreview();
  }

  private syncLoopCutPreview(): void {
    const lc = this.lc;
    const scene = this.ctx.getScene();
    const node = lc ? pixelEngine.model3d.getNode(lc.nodeId) : undefined;
    if (!lc || !scene || !node?.mesh) return;
    if (lc.previewLine) {
      this.removeAxisLine(lc.previewLine);
      lc.previewLine = null;
    }
    if (lc.phase === "hover" && lc.hover) {
      const space = this.meshSpace(lc.nodeObj, node);
      const pts: THREE.Vector3[] = [];
      for (const [a, b] of ringCutSegments(node.mesh, lc.hover.ring, lc.cuts, 0)) {
        const wa = meshLocalToWorld(space, a);
        const wb = meshLocalToWorld(space, b);
        pts.push(new THREE.Vector3(wa[0], wa[1], wa[2]), new THREE.Vector3(wb[0], wb[1], wb[2]));
      }
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const line = new THREE.LineSegments(
        geo,
        new THREE.LineBasicMaterial({ color: 0xffd400, depthTest: false, transparent: true })
      );
      line.renderOrder = 31;
      line.frustumCulled = false;
      scene.add(line);
      lc.previewLine = line;
    }
    this.updateLoopCutHud();
    this.ctx.requestRender();
  }

  private updateLoopCutHud(): void {
    const lc = this.lc;
    if (!lc) return;
    const cutsText = `${lc.cuts} cut${lc.cuts === 1 ? "" : "s"}`;
    if (lc.phase === "hover") {
      const where = lc.hover ? "" : " · hover a quad edge";
      this.ctx.setHud(
        `Loop Cut · ${lc.typed || cutsText}${where} — click to place, wheel / PageUp / PageDown or type for cut count, Esc cancel`
      );
    } else {
      this.ctx.setHud(
        `Loop Cut Slide · ${lc.typed || trimFactor(lc.factor)} (${cutsText}) — move the mouse, click/Enter confirm, Esc/right-click keep centered, type a factor (-1..1)`
      );
    }
  }

  private setLoopCutCount(lc: LoopCutSession, cuts: number): void {
    lc.cuts = Math.max(1, Math.min(MAX_LOOP_CUTS, Math.round(cuts)));
    lc.typed = "";
    if (lc.phase === "slide") this.applyLoopCutSlide(lc);
    else this.syncLoopCutPreview();
  }

  /** Left click / Enter in the hover phase: perform the cut and start sliding. */
  private beginLoopCutSlide(lc: LoopCutSession): void {
    if (!lc.hover) return;
    const node = pixelEngine.model3d.getNode(lc.nodeId);
    const cam = this.ctx.getCamera();
    if (!node?.mesh || !cam) return;
    const { edge, ring } = lc.hover;
    const o = ring.orient.get(edgeKey(edge[0], edge[1])) as [number, number];
    const space = this.meshSpace(lc.nodeObj, node);
    const sa = this.localToScreen(space, node.mesh.vertices[o[0]]);
    const sb = this.localToScreen(space, node.mesh.vertices[o[1]]);
    let tClick = 0.5;
    if (sa && sb) {
      const dx = sb[0] - sa[0];
      const dy = sb[1] - sa[1];
      const len2 = dx * dx + dy * dy;
      if (len2 > 1) {
        tClick = ((lc.pointer[0] - sa[0]) * dx + (lc.pointer[1] - sa[1]) * dy) / len2;
      }
    }
    lc.phase = "slide";
    lc.slide = { edge, ring, tClick: Math.max(0.1, Math.min(0.9, tClick)) };
    lc.typed = "";
    lc.factor = 0;
    lc.hover = null;
    this.applyLoopCutSlide(lc);
  }

  private applyLoopCutSlide(lc: LoopCutSession): void {
    const sl = lc.slide;
    const engine = pixelEngine.model3d;
    const node = engine.getNode(lc.nodeId);
    if (!sl || !node) return;
    const res = applyEdgeRingCut(lc.baseMesh, sl.ring, lc.cuts, lc.factor);
    node.mesh = res.mesh;
    engine.setSelectionGranularity("edge");
    engine.selectedVertices[lc.nodeId] = [];
    engine.selectedFaces[lc.nodeId] = [];
    engine.selectedEdges[lc.nodeId] = res.newEdges;
    this.syncLoopCutPreview();
    this.refreshGeometry(lc.nodeObj, node);
  }

  private slideFactorAtPointer(lc: LoopCutSession): number {
    const sl = lc.slide;
    const node = pixelEngine.model3d.getNode(lc.nodeId);
    if (!sl || !node) return 0;
    const o = sl.ring.orient.get(edgeKey(sl.edge[0], sl.edge[1])) as [number, number];
    const space = this.meshSpace(lc.nodeObj, node);
    const sa = this.localToScreen(space, lc.baseMesh.vertices[o[0]]);
    const sb = this.localToScreen(space, lc.baseMesh.vertices[o[1]]);
    if (!sa || !sb) return 0;
    const dx = sb[0] - sa[0];
    const dy = sb[1] - sa[1];
    const len2 = dx * dx + dy * dy;
    if (len2 < 16) return 0;
    const tm = ((lc.pointer[0] - sa[0]) * dx + (lc.pointer[1] - sa[1]) * dy) / len2;
    const f = tm >= sl.tClick ? (tm - sl.tClick) / (1 - sl.tClick) : (tm - sl.tClick) / sl.tClick;
    return Math.max(-1, Math.min(1, f));
  }

  /** Esc / right click in the slide phase: Blender leaves the new loop centered. */
  private centerAndConfirmLoopCut(lc: LoopCutSession): void {
    lc.factor = 0;
    this.applyLoopCutSlide(lc);
    this.confirmLoopCut();
  }

  private readonly onLcKeyDown = (e: KeyboardEvent) => {
    const lc = this.lc;
    if (!lc) return;
    if (/^F\d+$/.test(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    if (e.key === "Escape") {
      if (lc.phase === "slide") this.centerAndConfirmLoopCut(lc);
      else this.cancelLoopCut();
      return;
    }
    if (e.key === "Enter") {
      if (lc.phase === "slide") this.confirmLoopCut();
      else this.beginLoopCutSlide(lc);
      return;
    }
    if (e.key === "PageUp" || e.key === "ArrowUp") {
      this.setLoopCutCount(lc, lc.cuts + 1);
      return;
    }
    if (e.key === "PageDown" || e.key === "ArrowDown") {
      this.setLoopCutCount(lc, lc.cuts - 1);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (lc.phase === "hover") {
      // Digits (and Backspace) type the number of cuts.
      if (e.key === "Backspace" || (e.key.length === 1 && e.key >= "0" && e.key <= "9")) {
        const next = appendTypedChar(lc.typed, e.key);
        if (next === null) return;
        lc.typed = next.slice(0, 2);
        const n = parseInt(lc.typed, 10);
        if (Number.isFinite(n) && n > 0) lc.cuts = Math.min(MAX_LOOP_CUTS, n);
        this.syncLoopCutPreview();
      }
      return;
    }
    const next = appendTypedChar(lc.typed, e.key);
    if (next === null) return;
    lc.typed = next;
    const v = parseTypedNumber(next);
    lc.factor = v === null ? 0 : Math.max(-1, Math.min(1, v));
    this.applyLoopCutSlide(lc);
  };

  private readonly onLcKeyUp = (e: KeyboardEvent) => {
    if (!this.lc) return;
    if (/^F\d+$/.test(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
  };

  private readonly onLcPointerDown = (e: PointerEvent) => {
    const lc = this.lc;
    if (!lc) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (e.button === 0) {
      if (lc.phase === "slide") this.confirmLoopCut();
      else this.beginLoopCutSlide(lc);
    } else if (e.button === 2) {
      if (lc.phase === "slide") this.centerAndConfirmLoopCut(lc);
      else this.cancelLoopCut();
    }
  };

  private readonly onLcPointerMove = (e: PointerEvent) => {
    const lc = this.lc;
    const rect = this.hostRect();
    if (!lc || !rect) return;
    this.lastClient = [e.clientX, e.clientY];
    lc.pointer = [e.clientX - rect.left, e.clientY - rect.top];
    if (lc.phase === "hover") {
      this.updateLoopCutHover();
    } else if (!lc.typed) {
      lc.factor = this.slideFactorAtPointer(lc);
      if (e.ctrlKey || e.metaKey) lc.factor = Math.round(lc.factor * 10) / 10;
      this.applyLoopCutSlide(lc);
    }
  };

  private readonly onLcWheel = (e: WheelEvent) => {
    const lc = this.lc;
    if (!lc) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (e.deltaY === 0) return;
    this.setLoopCutCount(lc, lc.cuts + (e.deltaY < 0 ? 1 : -1));
  };

  // -------------------------------------------------------------------------
  // Knife (K)
  // -------------------------------------------------------------------------

  private beginKnife(beforeSnap: string): string | null {
    const target = this.activeEditableMesh();
    if (target.error !== null) return target.error;
    const { node, obj } = target;
    if (!node.mesh) return "Select a mesh node first";
    const faceIndexById = new Map<string, number>();
    const vertFaces = new Map<number, number[]>();
    node.mesh.faces.forEach((f, fi) => {
      faceIndexById.set(f.id, fi);
      for (const v of f.verts) {
        const l = vertFaces.get(v);
        if (l) l.push(fi);
        else vertFaces.set(v, [fi]);
      }
    });
    this.knife = {
      beforeSnap,
      nodeId: node.id,
      nodeObj: obj,
      baseMesh: clonePolyMeshData(node.mesh),
      points: [],
      hover: null,
      pointer: this.pointerInHost(),
      noSnap: false,
      angle: false,
      cutThrough: false,
      faceIndexById,
      vertFaces,
      group: null,
      lastCut: null,
    };
    this.lockInput();
    window.addEventListener("keydown", this.onKnifeKeyDown, true);
    window.addEventListener("keyup", this.onKnifeKeyUp, true);
    window.addEventListener("pointerdown", this.onKnifePointerDown, true);
    window.addEventListener("pointermove", this.onKnifePointerMove, true);
    window.addEventListener("wheel", this.onKnifeWheel, { capture: true, passive: false });
    window.addEventListener("contextmenu", this.onContextMenu, true);
    this.updateKnife();
    return null;
  }

  private endKnife(): KnifeSession | null {
    const k = this.knife;
    this.knife = null;
    window.removeEventListener("keydown", this.onKnifeKeyDown, true);
    window.removeEventListener("keyup", this.onKnifeKeyUp, true);
    window.removeEventListener("pointerdown", this.onKnifePointerDown, true);
    window.removeEventListener("pointermove", this.onKnifePointerMove, true);
    window.removeEventListener("wheel", this.onKnifeWheel, true);
    window.setTimeout(() => window.removeEventListener("contextmenu", this.onContextMenu, true), 300);
    if (k?.group) this.disposeGroup(k.group);
    this.unlockInput();
    this.ctx.setHud(null);
    this.ctx.requestRender();
    return k;
  }

  cancelKnife(): void {
    this.endKnife();
  }

  private disposeGroup(g: THREE.Group): void {
    g.parent?.remove(g);
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose?.();
    });
  }

  /** Pointer after the C (45 degree) constraint relative to the last placed point. */
  private knifeEffectivePointer(k: KnifeSession, space: MeshWorldSpace): Vec2 {
    const last = k.points[k.points.length - 1];
    if (!k.angle || !last) return k.pointer;
    const s = this.localToScreen(space, last.local);
    if (!s) return k.pointer;
    const dx = k.pointer[0] - s[0];
    const dy = k.pointer[1] - s[1];
    const dist = Math.hypot(dx, dy);
    if (dist < 1) return k.pointer;
    const step = Math.PI / 4;
    const a = Math.round(Math.atan2(dy, dx) / step) * step;
    return [s[0] + Math.cos(a) * dist, s[1] + Math.sin(a) * dist];
  }

  /** Surface point under `pointer` on the edited mesh, snapped to nearby vertices / edge midpoints. */
  private pickKnifePoint(k: KnifeSession, pointer: Vec2, snap: boolean): KnifePoint | null {
    const node = pixelEngine.model3d.getNode(k.nodeId);
    const cam = this.ctx.getCamera();
    const rect = this.hostRect();
    if (!node?.mesh || !cam || !rect) return null;
    const rc = new THREE.Raycaster();
    const cast = (p: Vec2) => {
      rc.setFromCamera(new THREE.Vector2((p[0] / rect.width) * 2 - 1, -(p[1] / rect.height) * 2 + 1), cam);
      const h = rc.intersectObjects(this.ctx.getPickables(), false)[0];
      const ud = h?.object.userData as MeshLookupUserData | undefined;
      if (!h || !ud || ud.nodeId !== node.id || h.faceIndex == null || h.faceIndex < 0) return null;
      if (!(h.object.userData?.[CAGE_PICK_FLAG] || getEvaluatedMesh(node, "viewport") === node.mesh)) return null;
      if (h.faceIndex >= ud.triToFaceIndex.length) return null;
      const id = ud.faceIds[ud.triToFaceIndex[h.faceIndex]];
      const index = k.faceIndexById.get(id);
      return index === undefined ? null : { hit: h, fi: index };
    };
    let found0 = cast(pointer);
    // On a silhouette edge the ray can slip past the mesh: look a few pixels around for a face to snap against.
    if (!found0 && snap) {
      for (const r of [4, 8]) {
        for (let a = 0; a < 8 && !found0; a++) {
          const ang = (a * Math.PI) / 4;
          found0 = cast([pointer[0] + Math.cos(ang) * r, pointer[1] + Math.sin(ang) * r]);
        }
        if (found0) break;
      }
    }
    if (!found0) return null;
    const { hit, fi } = found0;
    const space = this.meshSpace(k.nodeObj, node);
    const local = meshWorldToLocal(space, [hit.point.x, hit.point.y, hit.point.z]);
    const mesh = k.baseMesh;
    if (!snap) return { local, snap: null };

    // Snap candidates: the hit face and the faces around its corners.
    const faceSet = new Set<number>([fi]);
    for (const v of mesh.faces[fi].verts) for (const o of k.vertFaces.get(v) ?? []) faceSet.add(o);
    let best: { d: number; p: Vec3; kind: "vert" | "edge" } | null = null;
    const consider = (p: Vec3, kind: "vert" | "edge") => {
      const sp = this.localToScreen(space, p);
      if (!sp) return;
      const d = Math.hypot(sp[0] - pointer[0], sp[1] - pointer[1]) - (kind === "vert" ? 3 : 0);
      if (d <= KNIFE_SNAP_PX && (!best || d < best.d)) best = { d, p, kind };
    };
    const seenEdges = new Set<string>();
    for (const o of faceSet) {
      const f = mesh.faces[o];
      const n = f.verts.length;
      for (let i = 0; i < n; i++) {
        const a = f.verts[i];
        const b = f.verts[(i + 1) % n];
        consider(mesh.vertices[a], "vert");
        const ek = edgeKey(a, b);
        if (seenEdges.has(ek)) continue;
        seenEdges.add(ek);
        const pa = mesh.vertices[a];
        const pb = mesh.vertices[b];
        consider([(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2], "edge");
      }
    }
    const found = best as { p: Vec3; kind: "vert" | "edge" } | null;
    return found ? { local: [found.p[0], found.p[1], found.p[2]], snap: found.kind } : { local, snap: null };
  }

  /** Cut plane (through the camera) and screen parametrisation for the path segment a -> b. */
  private knifeSegment(space: MeshWorldSpace, a: Vec3, b: Vec3): KnifeSegment | null {
    const cam = this.ctx.getCamera();
    const rect = this.hostRect();
    const sa = this.localToScreen(space, a);
    const sb = this.localToScreen(space, b);
    if (!cam || !rect || !sa || !sb) return null;
    const dx = sb[0] - sa[0];
    const dy = sb[1] - sa[1];
    const len2 = dx * dx + dy * dy;
    if (len2 < 1) return null;
    const rc = new THREE.Raycaster();
    const ray = (s: Vec2) => {
      rc.setFromCamera(new THREE.Vector2((s[0] / rect.width) * 2 - 1, -(s[1] / rect.height) * 2 + 1), cam);
      return { o: rc.ray.origin.clone(), d: rc.ray.direction.clone() };
    };
    const ra = ray(sa);
    const rb = ray(sb);
    const ortho = cam instanceof THREE.OrthographicCamera;
    const w0 = ra.o;
    const w1 = ra.o.clone().add(ra.d);
    const w2 = ortho ? rb.o : rb.o.clone().add(rb.d);
    const l0 = meshWorldToLocal(space, [w0.x, w0.y, w0.z]);
    const l1 = meshWorldToLocal(space, [w1.x, w1.y, w1.z]);
    const l2 = meshWorldToLocal(space, [w2.x, w2.y, w2.z]);
    const u: Vec3 = [l1[0] - l0[0], l1[1] - l0[1], l1[2] - l0[2]];
    const v: Vec3 = [l2[0] - l0[0], l2[1] - l0[1], l2[2] - l0[2]];
    const normal: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    return {
      a,
      b,
      origin: l0,
      normal,
      param: (p) => {
        const s = this.localToScreen(space, p);
        if (!s) return -1e9;
        return ((s[0] - sa[0]) * dx + (s[1] - sa[1]) * dy) / len2;
      },
    };
  }

  /** Faces the knife may cut: those facing the camera (all visible faces with cut-through). */
  private knifeAllowedFaces(k: KnifeSession, space: MeshWorldSpace): Set<string> {
    const node = pixelEngine.model3d.getNode(k.nodeId);
    const out = new Set<string>();
    const cam = this.ctx.getCamera();
    if (!node || !cam) return out;
    const vis = visibleMesh({ ...node, mesh: k.baseMesh } as ModelNode);
    if (k.cutThrough) {
      for (const f of vis.faces) out.add(f.id);
      return out;
    }
    const ortho = cam instanceof THREE.OrthographicCamera;
    const eye = meshWorldToLocal(space, [cam.position.x, cam.position.y, cam.position.z]);
    let viewDir: Vec3 = [0, 0, -1];
    if (ortho) {
      const d = new THREE.Vector3();
      cam.getWorldDirection(d);
      const p0 = meshWorldToLocal(space, [0, 0, 0]);
      const p1 = meshWorldToLocal(space, [d.x, d.y, d.z]);
      viewDir = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    }
    for (const f of vis.faces) {
      const n = computeFaceNormal(vis.vertices, f);
      const c = computeFaceCentroid(vis.vertices, f);
      const toEye: Vec3 = ortho
        ? [-viewDir[0], -viewDir[1], -viewDir[2]]
        : [eye[0] - c[0], eye[1] - c[1], eye[2] - c[2]];
      if (n[0] * toEye[0] + n[1] * toEye[1] + n[2] * toEye[2] > 0) out.add(f.id);
    }
    return out;
  }

  private computeKnifeCut(k: KnifeSession, withHover: boolean): KnifeResult | null {
    const node = pixelEngine.model3d.getNode(k.nodeId);
    if (!node) return null;
    const pts = k.points.map((p) => p.local);
    if (withHover && k.hover) pts.push(k.hover.local);
    if (pts.length < 2) return null;
    const space = this.meshSpace(k.nodeObj, node);
    const segments: KnifeSegment[] = [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const seg = this.knifeSegment(space, pts[i], pts[i + 1]);
      if (seg) segments.push(seg);
    }
    if (segments.length === 0) return null;
    return knifeCut(k.baseMesh, segments, { allowedFaces: this.knifeAllowedFaces(k, space) });
  }

  private updateKnife(): void {
    const k = this.knife;
    const scene = this.ctx.getScene();
    const node = k ? pixelEngine.model3d.getNode(k.nodeId) : undefined;
    if (!k || !scene || !node) return;
    const space = this.meshSpace(k.nodeObj, node);
    const pointer = this.knifeEffectivePointer(k, space);
    k.hover = this.pickKnifePoint(k, pointer, !k.noSnap && !k.angle);
    k.lastCut = this.computeKnifeCut(k, true);

    if (k.group) {
      this.disposeGroup(k.group);
      k.group = null;
    }
    const group = new THREE.Group();
    const toW = (p: Vec3) => {
      const w = meshLocalToWorld(space, p);
      return new THREE.Vector3(w[0], w[1], w[2]);
    };
    const addLine = (pts: THREE.Vector3[], color: number) => {
      if (pts.length < 2) return;
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true })
      );
      line.renderOrder = 32;
      line.frustumCulled = false;
      group.add(line);
    };
    const addDots = (pts: THREE.Vector3[], color: number, size: number) => {
      if (pts.length === 0) return;
      const dots = new THREE.Points(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.PointsMaterial({ color, size, sizeAttenuation: false, depthTest: false, transparent: true })
      );
      dots.renderOrder = 33;
      dots.frustumCulled = false;
      group.add(dots);
    };
    const placed = k.points.map((p) => toW(p.local));
    addLine(placed, 0x39e07a);
    if (k.hover && placed.length > 0) addLine([placed[placed.length - 1], toW(k.hover.local)], 0xffffff);
    if (k.lastCut) {
      const base = k.baseMesh.vertices.length;
      addDots(k.lastCut.mesh.vertices.slice(base).map(toW), 0xffffff, 6);
    }
    addDots(placed, 0x39e07a, 8);
    if (k.hover) addDots([toW(k.hover.local)], k.hover.snap ? 0xffd400 : 0xffffff, k.hover.snap ? 10 : 6);
    scene.add(group);
    k.group = group;
    this.updateKnifeHud(k);
    this.ctx.requestRender();
  }

  private updateKnifeHud(k: KnifeSession): void {
    const flags = [
      k.angle ? "angle 45" : "",
      k.cutThrough ? "cut through" : "",
      k.noSnap ? "snap off" : "",
    ].filter(Boolean);
    const cuts = k.lastCut && k.lastCut.cutFaceCount > 0 ? ` · ${k.lastCut.cutFaceCount} face(s)` : "";
    this.ctx.setHud(
      `Knife · ${k.points.length} point(s)${cuts}${flags.length ? ` · ${flags.join(", ")}` : ""} — click add point, Enter/Space confirm, Backspace remove last, C angle, Z cut through, Ctrl no snap, Esc cancel`
    );
  }

  private confirmKnife(): void {
    const k = this.knife;
    if (!k) return;
    const res = this.computeKnifeCut(k, false);
    this.endKnife();
    const say = (m: string) => useEditorStore.getState().setStatusMessage(m);
    if (!res || res.cutFaceCount === 0) {
      say(k.points.length < 2 ? "Knife: add at least two points" : "Knife: the path did not cross a face edge to edge");
      return;
    }
    const engine = pixelEngine.model3d;
    const node = engine.getNode(k.nodeId);
    if (!node) return;
    node.mesh = res.mesh;
    engine.setSelectionGranularity("edge");
    engine.selectedVertices[k.nodeId] = [];
    engine.selectedFaces[k.nodeId] = [];
    engine.selectedEdges[k.nodeId] = res.newEdges;
    this.refreshGeometry(k.nodeObj, node);
    commitModel3DUndoStep(k.beforeSnap, "Knife");
    clearLastOperation();
    say(`Knife cut ${res.cutFaceCount} face(s), ${res.newVertexCount} new vertex(es)`);
  }

  private readonly onKnifeKeyDown = (e: KeyboardEvent) => {
    const k = this.knife;
    if (!k) return;
    if (/^F\d+$/.test(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (e.key === "Escape") {
      this.cancelKnife();
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      this.confirmKnife();
      return;
    }
    if (e.key === "Control" || e.key === "Meta") {
      if (!k.noSnap) {
        k.noSnap = true;
        this.updateKnife();
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    if (e.key === "Backspace") {
      k.points.pop();
      this.updateKnife();
    } else if (e.key.toLowerCase() === "c") {
      k.angle = !k.angle;
      this.updateKnife();
    } else if (e.key.toLowerCase() === "z") {
      k.cutThrough = !k.cutThrough;
      this.updateKnife();
    }
  };

  private readonly onKnifeKeyUp = (e: KeyboardEvent) => {
    const k = this.knife;
    if (!k) return;
    if (/^F\d+$/.test(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    if ((e.key === "Control" || e.key === "Meta") && k.noSnap) {
      k.noSnap = false;
      this.updateKnife();
    }
  };

  private readonly onKnifePointerDown = (e: PointerEvent) => {
    const k = this.knife;
    if (!k) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (e.button === 2) {
      this.cancelKnife();
      return;
    }
    if (e.button !== 0) return;
    const rect = this.hostRect();
    if (rect) k.pointer = [e.clientX - rect.left, e.clientY - rect.top];
    k.noSnap = e.ctrlKey || e.metaKey;
    this.updateKnife();
    const h = k.hover;
    if (!h) return;
    const node = pixelEngine.model3d.getNode(k.nodeId);
    const last = k.points[k.points.length - 1];
    if (node && last) {
      const space = this.meshSpace(k.nodeObj, node);
      const a = this.localToScreen(space, last.local);
      const b = this.localToScreen(space, h.local);
      if (a && b && Math.hypot(a[0] - b[0], a[1] - b[1]) < 2) return;
    }
    k.points.push(h);
    this.updateKnife();
  };

  private readonly onKnifePointerMove = (e: PointerEvent) => {
    const k = this.knife;
    const rect = this.hostRect();
    if (!k || !rect) return;
    this.lastClient = [e.clientX, e.clientY];
    k.pointer = [e.clientX - rect.left, e.clientY - rect.top];
    k.noSnap = e.ctrlKey || e.metaKey;
    this.updateKnife();
  };

  private readonly onKnifeWheel = (e: WheelEvent) => {
    if (!this.knife) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  };

  // -------------------------------------------------------------------------
  // Box select
  // -------------------------------------------------------------------------

  startBoxSelect(): string | null {
    if (this.isActive()) return null;
    const st = useEditorStore.getState();
    if (st.workspaceMode !== "studio3d" || st.studio3d.subMode !== "model") {
      return "Box select is available in the Model sub-mode";
    }
    if (!this.ctx.getCamera() || !this.ctx.getHost()) return "3D viewport is not ready";
    const engine = pixelEngine.model3d;
    if (engine.selectionGranularity !== "object") {
      const target = this.activeEditableMesh();
      if (target.error !== null) return target.error;
    }
    this.box = { start: null, current: null, shift: false, ctrl: false };
    this.lockInput();
    window.addEventListener("keydown", this.onBoxKeyDown, true);
    window.addEventListener("keyup", this.onBoxKeyUp, true);
    window.addEventListener("pointerdown", this.onBoxPointerDown, true);
    window.addEventListener("pointermove", this.onBoxPointerMove, true);
    window.addEventListener("pointerup", this.onBoxPointerUp, true);
    window.addEventListener("contextmenu", this.onContextMenu, true);
    this.ctx.setHud(HUD_BOX);
    return null;
  }

  private endBox(): void {
    this.box = null;
    window.removeEventListener("keydown", this.onBoxKeyDown, true);
    window.removeEventListener("keyup", this.onBoxKeyUp, true);
    window.removeEventListener("pointerdown", this.onBoxPointerDown, true);
    window.removeEventListener("pointermove", this.onBoxPointerMove, true);
    window.removeEventListener("pointerup", this.onBoxPointerUp, true);
    window.setTimeout(() => window.removeEventListener("contextmenu", this.onContextMenu, true), 300);
    this.unlockInput();
    this.ctx.setBoxRect(null);
    this.ctx.setHud(null);
    this.ctx.requestRender();
  }

  private readonly onBoxKeyDown = (e: KeyboardEvent) => {
    const b = this.box;
    if (!b) return;
    if (/^F\d+$/.test(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (e.key === "Escape") {
      this.endBox();
      return;
    }
    if (e.key === "Shift") b.shift = true;
    if (e.key === "Control" || e.key === "Meta") b.ctrl = true;
  };

  private readonly onBoxKeyUp = (e: KeyboardEvent) => {
    const b = this.box;
    if (!b) return;
    if (/^F\d+$/.test(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Shift") b.shift = false;
    if (e.key === "Control" || e.key === "Meta") b.ctrl = false;
  };

  private readonly onBoxPointerDown = (e: PointerEvent) => {
    const b = this.box;
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (e.button === 2) {
      this.endBox();
      return;
    }
    if (e.button !== 0) return;
    const rect = this.hostRect();
    if (!rect) return;
    const p: Vec2 = [e.clientX - rect.left, e.clientY - rect.top];
    if (p[0] < 0 || p[1] < 0 || p[0] > rect.width || p[1] > rect.height) {
      this.endBox();
      return;
    }
    b.start = p;
    b.current = p;
    b.shift = e.shiftKey;
    b.ctrl = e.ctrlKey || e.metaKey;
  };

  private readonly onBoxPointerMove = (e: PointerEvent) => {
    const b = this.box;
    if (!b) return;
    const rect = this.hostRect();
    if (!rect) return;
    this.lastClient = [e.clientX, e.clientY];
    if (!b.start) return;
    b.current = [e.clientX - rect.left, e.clientY - rect.top];
    b.shift = e.shiftKey;
    b.ctrl = e.ctrlKey || e.metaKey;
    const r = normalizeRect(b.start[0], b.start[1], b.current[0], b.current[1]);
    this.ctx.setBoxRect(r);
  };

  private readonly onBoxPointerUp = (e: PointerEvent) => {
    const b = this.box;
    if (!b || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (!b.start) return;
    const rect = this.hostRect();
    if (!rect) {
      this.endBox();
      return;
    }
    const end: Vec2 = [e.clientX - rect.left, e.clientY - rect.top];
    const r = normalizeRect(b.start[0], b.start[1], end[0], end[1]);
    const mode = boxSelectMode(b.shift || e.shiftKey, b.ctrl || e.ctrlKey || e.metaKey);
    this.endBox();
    if (r.x1 - r.x0 < MIN_BOX_PX && r.y1 - r.y0 < MIN_BOX_PX) return;
    this.applyBoxSelection(r, mode);
  };

  private applyBoxSelection(rect: ScreenRect, mode: ReturnType<typeof boxSelectMode>): void {
    const engine = pixelEngine.model3d;
    const gran = engine.selectionGranularity;

    if (gran === "object") {
      const anchors: Array<{ id: string; point: ProjectedPoint }> = [];
      for (const node of engine.nodes) {
        if (!node.visible) continue;
        const obj = this.ctx.getNodeObjects().get(node.id);
        if (!obj) continue;
        obj.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(obj);
        const center = box.isEmpty()
          ? new THREE.Vector3().setFromMatrixPosition(obj.matrixWorld)
          : box.getCenter(new THREE.Vector3());
        anchors.push({ id: node.id, point: this.project(center) });
      }
      const hits = selectNodesInRect(anchors, rect);
      const next = combineSelection(engine.selectedNodeIds, hits, mode);
      const active =
        engine.activeNodeId && next.includes(engine.activeNodeId)
          ? engine.activeNodeId
          : (next[next.length - 1] ?? null);
      engine.selectNodes(next, active);
      useEditorStore.getState().bumpModel3DVersion();
      useEditorStore.getState().setStatusMessage(`Box selected ${hits.length} node(s)`);
      return;
    }

    const target = this.activeEditableMesh();
    if (target.error !== null) {
      useEditorStore.getState().setStatusMessage(target.error);
      return;
    }
    const { node } = target;
    if (!node.mesh) return;
    const { projected, vis } = this.elementProjection(node, target.obj);
    let count = 0;
    if (gran === "vertex") {
      const hits = selectVerticesInRect(projected, rect);
      engine.selectedVertices[node.id] = combineSelection(engine.selectedVertices[node.id] ?? [], hits, mode);
      count = hits.length;
    } else if (gran === "edge") {
      const hits = selectEdgesInRect(projected, collectUniqueEdges(vis), rect);
      engine.selectedEdges[node.id] = combineSelection(
        engine.selectedEdges[node.id] ?? [],
        hits,
        mode,
        (ed) => `${Math.min(ed[0], ed[1])}:${Math.max(ed[0], ed[1])}`
      );
      count = hits.length;
    } else {
      const hits = selectFacesInRect(projected, vis.faces, rect);
      engine.selectedFaces[node.id] = combineSelection(engine.selectedFaces[node.id] ?? [], hits, mode);
      count = hits.length;
    }
    useEditorStore.getState().bumpModel3DVersion();
    useEditorStore.getState().setStatusMessage(`Box ${mode === "subtract" ? "deselected" : "selected"} ${count} ${gran}(s)`);
  }

  // -------------------------------------------------------------------------
  // Selection projection shared by box and circle select
  // -------------------------------------------------------------------------

  /**
   * Screen points of the active mesh's vertices for rectangle / brush hit tests. Vertices only
   * used by hidden faces are dropped. Without X-Ray, vertices behind another surface are dropped
   * too (a raycast per vertex, so only the front of a solid can be selected).
   */
  private elementProjection(
    node: ModelNode,
    obj: THREE.Object3D
  ): { projected: ProjectedPoint[]; vis: PolyMeshData } {
    const mesh = node.mesh as PolyMeshData;
    const { vertices } = collectSelectedSubObjectPositions(node, obj, this.ppu());
    const vis = visibleMesh(node);
    const usedVerts = vis !== mesh ? visibleVertexSet(mesh, vis) : null;
    const xray = useEditorStore.getState().studio3d.xray;
    const cam = this.ctx.getCamera();
    const pickables = this.ctx.getPickables();
    const rc = new THREE.Raycaster();
    const visibleToCamera = (w: THREE.Vector3): boolean => {
      if (xray || !cam || pickables.length === 0) return true;
      const n = w.clone().project(cam);
      rc.setFromCamera(new THREE.Vector2(n.x, n.y), cam);
      const first = rc.intersectObjects(pickables, false)[0];
      return isDepthVisible(rc.ray.origin.distanceTo(w), first ? first.distance : null);
    };
    const projected = vertices.map((v, i) =>
      (!usedVerts || usedVerts.has(i)) && visibleToCamera(v) ? this.project(v) : null
    );
    return { projected, vis };
  }

  // -------------------------------------------------------------------------
  // Circle select
  // -------------------------------------------------------------------------

  startCircleSelect(): string | null {
    if (this.isActive()) return null;
    const st = useEditorStore.getState();
    if (st.workspaceMode !== "studio3d" || st.studio3d.subMode !== "model") {
      return "Circle select is available in the Model sub-mode";
    }
    if (!this.ctx.getCamera() || !this.ctx.getHost()) return "3D viewport is not ready";
    const engine = pixelEngine.model3d;
    const gran = engine.selectionGranularity;
    if (gran === "object") return "Circle select works in Edit Mode — press Tab first";
    const target = this.activeEditableMesh();
    if (target.error !== null) return target.error;
    const { projected, vis } = this.elementProjection(target.node, target.obj);
    const rect = this.hostRect();
    const c = this.lastClient;
    this.circle = {
      nodeId: target.node.id,
      gran,
      radius: this.circleRadius,
      pointer: rect && c ? [c[0] - rect.left, c[1] - rect.top] : null,
      painting: null,
      projected,
      edges: collectUniqueEdges(vis),
      faces: vis.faces.map((f) => ({ id: f.id, verts: f.verts })),
    };
    this.lockInput();
    window.addEventListener("keydown", this.onCircleKeyDown, true);
    window.addEventListener("pointerdown", this.onCirclePointerDown, true);
    window.addEventListener("pointermove", this.onCirclePointerMove, true);
    window.addEventListener("pointerup", this.onCirclePointerUp, true);
    window.addEventListener("wheel", this.onCircleWheel, { capture: true, passive: false });
    window.addEventListener("contextmenu", this.onContextMenu, true);
    this.ctx.setHud(HUD_CIRCLE);
    this.showCircle();
    return null;
  }

  /** Radius survives between sessions (like Blender's brush size). */
  private circleRadius = CIRCLE_RADIUS_DEFAULT;

  private showCircle(): void {
    const k = this.circle;
    if (!k) return;
    this.ctx.setCircleBrush(k.pointer ? { x: k.pointer[0], y: k.pointer[1], r: k.radius } : null);
  }

  private endCircle(): void {
    this.circle = null;
    window.removeEventListener("keydown", this.onCircleKeyDown, true);
    window.removeEventListener("pointerdown", this.onCirclePointerDown, true);
    window.removeEventListener("pointermove", this.onCirclePointerMove, true);
    window.removeEventListener("pointerup", this.onCirclePointerUp, true);
    window.removeEventListener("wheel", this.onCircleWheel, true);
    window.setTimeout(() => window.removeEventListener("contextmenu", this.onContextMenu, true), 300);
    this.unlockInput();
    this.ctx.setCircleBrush(null);
    this.ctx.setHud(null);
    useEditorStore.getState().bumpModel3DVersion();
    this.ctx.requestRender();
  }

  private stepCircle(direction: 1 | -1): void {
    const k = this.circle;
    if (!k) return;
    k.radius = stepCircleRadius(k.radius, direction);
    this.circleRadius = k.radius;
    this.showCircle();
  }

  private readonly onCircleKeyDown = (e: KeyboardEvent) => {
    const k = this.circle;
    if (!k) return;
    if (/^F\d+$/.test(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (e.key === "Escape" || e.key === "Enter") this.endCircle();
    else if (e.key === "PageUp") this.stepCircle(1);
    else if (e.key === "PageDown") this.stepCircle(-1);
  };

  private readonly onCircleWheel = (e: WheelEvent) => {
    if (!this.circle) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    this.stepCircle(e.deltaY < 0 ? 1 : -1);
  };

  private readonly onCirclePointerDown = (e: PointerEvent) => {
    const k = this.circle;
    if (!k) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (e.button === 2) {
      this.endCircle();
      return;
    }
    const rect = this.hostRect();
    if (!rect || (e.button !== 0 && e.button !== 1)) return;
    k.pointer = [e.clientX - rect.left, e.clientY - rect.top];
    k.painting = e.button === 1 || e.shiftKey ? "subtract" : "add";
    this.showCircle();
    this.paintCircle();
  };

  private readonly onCirclePointerMove = (e: PointerEvent) => {
    const k = this.circle;
    if (!k) return;
    const rect = this.hostRect();
    if (!rect) return;
    this.lastClient = [e.clientX, e.clientY];
    k.pointer = [e.clientX - rect.left, e.clientY - rect.top];
    this.showCircle();
    if (k.painting) this.paintCircle();
  };

  private readonly onCirclePointerUp = (e: PointerEvent) => {
    const k = this.circle;
    if (!k) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (e.button === 0 || e.button === 1) k.painting = null;
  };

  /** Adds or subtracts every element under the brush. */
  private paintCircle(): void {
    const k = this.circle;
    if (!k || !k.painting || !k.pointer) return;
    const engine = pixelEngine.model3d;
    const c: ScreenCircle = { x: k.pointer[0], y: k.pointer[1], r: k.radius };
    const mode = k.painting;
    if (k.gran === "vertex") {
      const hits = circleSelectVertices(k.projected, c);
      engine.selectedVertices[k.nodeId] = combineSelection(engine.selectedVertices[k.nodeId] ?? [], hits, mode);
    } else if (k.gran === "edge") {
      const hits = circleSelectEdges(k.projected, k.edges, c);
      engine.selectedEdges[k.nodeId] = combineSelection(
        engine.selectedEdges[k.nodeId] ?? [],
        hits,
        mode,
        (ed) => `${Math.min(ed[0], ed[1])}:${Math.max(ed[0], ed[1])}`
      );
    } else {
      const hits = circleSelectFaces(k.projected, k.faces, c);
      engine.selectedFaces[k.nodeId] = combineSelection(engine.selectedFaces[k.nodeId] ?? [], hits, mode);
    }
    this.ctx.rebuildOverlay();
    this.ctx.requestRender();
  }
}
