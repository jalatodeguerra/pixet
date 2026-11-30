import { useEffect, useRef, useState } from "react";
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  Grid,
  Layers,
  Link2,
  Lock,
  Unlock,
  Pause,
  Play,
  Plus,
  Repeat,
  SkipBack,
  SkipForward,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import {
  copySelection,
  copySelectionToNewLayer,
  cutSelection,
  cutSelectionToNewLayer,
  pasteClipboard,
} from "../engine/document/selectionActions";
import {
  addEmptyFrameAction,
  bulkDeleteSelectedCelsAction,
  bulkSetFrameDurationAction,
  deleteCurrentFrameAction,
  duplicateCurrentFrameAction,
  reorderFrameAction,
  reverseFramesAction,
  toggleLinkCelAction,
} from "../engine/document/timelineActions";
import { pixelEngine } from "../engine/document/PixelEngine";
import type { TagDirection } from "../engine/tools/animationHelpers";
import {
  getBoneInfluenceColor,
  type EasingMode,
} from "../engine/rig/RigEngine";
import {
  copyKeyframes,
  pasteKeyframes,
  retimeKeyframes,
  setKeyframeEasing,
  type CopiedRigKeyframe,
  type RigKeyRef,
} from "../engine/rig/animationTools";
import { mutateRig } from "../engine/rig/rigActions";
import {
  createModelClip,
  deleteModelKeyframe,
  getKeyframedFramesForNode,
  mirrorClipPoseAtFrameLR,
  recordNodeTransformKeyframes,
} from "../engine/model3d/animEval";
import { mutateModel3D } from "../engine/model3d/model3dActions";
import { ALL_BLEND_MODES, type BlendMode } from "../engine/document/blendModes";
import { useEditorStore } from "../store/editorStore";
import { CurveEditorAsync } from "./lazyWorkspaces";
import { useAreaChrome } from "./areas/AreaChrome";

function CelThumbnail({
  layerId,
  frameIndex,
  width,
  height,
}: {
  layerId: string;
  frameIndex: number;
  width: number;
  height: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const renderThumb = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, width, height);
      const cel = pixelEngine.getCel(layerId, frameIndex);
      if (!cel || cel.isEmpty()) return;
      const img = new ImageData(
        new Uint8ClampedArray(cel.data),
        cel.width,
        cel.height
      );
      ctx.putImageData(img, 0, 0);
    };

    renderThumb();
    return pixelEngine.subscribe(renderThumb);
  }, [layerId, frameIndex, width, height]);

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      className="draw-cel-thumb-canvas"
    />
  );
}

function nextTagDirection(dir?: TagDirection): TagDirection {
  if (dir === "reverse") return "pingpong";
  if (dir === "pingpong") return "forward";
  return "reverse";
}

function tagDirectionBadge(dir?: TagDirection): string {
  if (dir === "reverse") return "Rev";
  if (dir === "pingpong") return "PP";
  return "Fwd";
}

export function Timeline() {
  const frames = useEditorStore((s) => s.frames);
  const currentFrame = useEditorStore((s) => s.currentFrame);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const loopPlayback = useEditorStore((s) => s.loopPlayback);
  const fps = useEditorStore((s) => s.fps);
  const openContextMenu = useEditorStore((s) => s.openContextMenu);
  const onionSkin = useEditorStore((s) => s.onionSkin);
  const onionPrevFrames = useEditorStore((s) => s.onionPrevFrames);
  const onionNextFrames = useEditorStore((s) => s.onionNextFrames);
  const onionSkinTint = useEditorStore((s) => s.onionSkinTint);
  const onionSkinOpacity = useEditorStore((s) => s.onionSkinOpacity);
  const onionSkinInFront = useEditorStore((s) => s.onionSkinInFront);
  const onionSkinLoopWrap = useEditorStore((s) => s.onionSkinLoopWrap);
  const timelineShowThumbs = useEditorStore((s) => s.timelineShowThumbs);
  const selectedCels = useEditorStore((s) => s.selectedCels);
  const canvasWidth = useEditorStore((s) => s.canvasWidth);
  const canvasHeight = useEditorStore((s) => s.canvasHeight);
  const tags = useEditorStore((s) => s.tags);
  const activeTagId = useEditorStore((s) => s.activeTagId);
  const layers = useEditorStore((s) => s.layers);
  const activeLayerId = useEditorStore((s) => s.activeLayerId);
  const timelineHeight = useEditorStore((s) => s.timelineHeight);
  const timelineHeightManual = useEditorStore((s) => s.timelineHeightManual);
  const areaChrome = useAreaChrome();
  const timelineCollapsed = useEditorStore((s) => s.timelineCollapsed);
  const workspaceMode = useEditorStore((s) => s.workspaceMode);
  const rigMode = useEditorStore((s) => s.rigMode);
  const rigVersion = useEditorStore((s) => s.rigVersion);
  const selectedBoneId = useEditorStore((s) => s.selectedBoneId);
  const selectedBoneIds = useEditorStore((s) => s.selectedBoneIds);
  const setSelectedBoneId = useEditorStore((s) => s.setSelectedBoneId);
  const rigTimelineView = useEditorStore((s) => s.rigTimelineView);
  const setRigTimelineView = useEditorStore((s) => s.setRigTimelineView);
  const studio3dWorkspaceKind = useEditorStore(
    (s) => s.studio3d.workspaceKind
  );
  const studio3dSubMode = useEditorStore((s) => s.studio3d.subMode);
  const model3dVersion = useEditorStore((s) => s.model3dVersion);
  const setStatusMessage = useEditorStore((s) => s.setStatusMessage);
  void model3dVersion;

  const setCurrentFrame = useEditorStore((s) => s.setCurrentFrame);
  const prevFrame = useEditorStore((s) => s.prevFrame);
  const nextFrame = useEditorStore((s) => s.nextFrame);
  const togglePlaying = useEditorStore((s) => s.togglePlaying);
  const toggleLoopPlayback = useEditorStore((s) => s.toggleLoopPlayback);
  const setFps = useEditorStore((s) => s.setFps);
  const toggleOnionSkin = useEditorStore((s) => s.toggleOnionSkin);
  const setOnionPrevFrames = useEditorStore((s) => s.setOnionPrevFrames);
  const setOnionNextFrames = useEditorStore((s) => s.setOnionNextFrames);
  const toggleOnionSkinTint = useEditorStore((s) => s.toggleOnionSkinTint);
  const setOnionSkinOpacity = useEditorStore((s) => s.setOnionSkinOpacity);
  const toggleOnionSkinInFront = useEditorStore(
    (s) => s.toggleOnionSkinInFront
  );
  const toggleOnionSkinLoopWrap = useEditorStore(
    (s) => s.toggleOnionSkinLoopWrap
  );
  const toggleTimelineShowThumbs = useEditorStore(
    (s) => s.toggleTimelineShowThumbs
  );
  const setSelectedCels = useEditorStore((s) => s.setSelectedCels);
  const clearSelectedCels = useEditorStore((s) => s.clearSelectedCels);
  const setActiveTagId = useEditorStore((s) => s.setActiveTagId);
  const setFrameDuration = useEditorStore((s) => s.setFrameDuration);
  const addTag = useEditorStore((s) => s.addTag);
  const setTagDirection = useEditorStore((s) => s.setTagDirection);
  const deleteTag = useEditorStore((s) => s.deleteTag);
  const selectLayer = useEditorStore((s) => s.selectLayer);
  const addLayer = useEditorStore((s) => s.addLayer);
  const toggleLayerVisible = useEditorStore((s) => s.toggleLayerVisible);
  const toggleLayerLocked = useEditorStore((s) => s.toggleLayerLocked);
  const setLayerOpacity = useEditorStore((s) => s.setLayerOpacity);
  const setLayerBlendMode = useEditorStore((s) => s.setLayerBlendMode);
  const toggleTimelineCollapsed = useEditorStore(
    (s) => s.toggleTimelineCollapsed
  );

  const [dragFrameIdx, setDragFrameIdx] = useState<number | null>(null);
  const [dragOverFrameIdx, setDragOverFrameIdx] = useState<number | null>(null);
  const [expandedBoneIds, setExpandedBoneIds] = useState<Set<string>>(
    () => new Set()
  );
  const [selectedKeys, setSelectedKeys] = useState<RigKeyRef[]>([]);
  const [copiedKeys, setCopiedKeys] = useState<CopiedRigKeyframe[]>([]);
  const [retimeDragFrom, setRetimeDragFrom] = useState<number | null>(null);
  const [showTagForm, setShowTagForm] = useState(false);
  const [showOnionPopover, setShowOnionPopover] = useState(false);
  const [celAnchor, setCelAnchor] = useState<{
    layerId: string;
    frame: number;
  } | null>(null);
  const [bulkDurationMs, setBulkDurationMs] = useState(100);
  const [tagName, setTagName] = useState("run");
  const [tagFrom, setTagFrom] = useState(1);
  const [tagTo, setTagTo] = useState(frames.length);
  const [tagColor, setTagColor] = useState("#4cc38a");
  const [tagDirection, setTagFormDirection] = useState<TagDirection>("forward");
  const [model3dTimelineView, setModel3dTimelineView] = useState<
    "dope" | "curves"
  >("dope");
  const [selectedModel3DKey, setSelectedModel3DKey] = useState<{
    nodeId: string;
    frame: number;
  } | null>(null);

  const isModel3DAnimate =
    workspaceMode === "studio3d" &&
    studio3dWorkspaceKind === "lowpoly3d" &&
    studio3dSubMode === "animate";
  const model3dEngine = pixelEngine.model3d;
  const activeModel3DClip =
    model3dEngine.clips.find((c) => c.id === model3dEngine.activeClipId) ??
    model3dEngine.clips[0] ??
    null;

  const ensureActiveModel3DClip = (
    eng: typeof pixelEngine.model3d
  ) => {
    let clip =
      eng.clips.find((c) => c.id === eng.activeClipId) ?? eng.clips[0];
    if (!clip) {
      clip = createModelClip(`Clip ${eng.clips.length + 1}`, 16, fps, true);
      eng.clips.push(clip);
      eng.activeClipId = clip.id;
    }
    return clip;
  };

  const handleRecordModel3DKey = (targetNodeId?: string, targetFrame?: number) => {
    const f = targetFrame ?? currentFrame;
    const node =
      (targetNodeId
        ? model3dEngine.getNode(targetNodeId)
        : model3dEngine.activeNodeId
          ? model3dEngine.getNode(model3dEngine.activeNodeId)
          : undefined) ?? model3dEngine.nodes[0];
    if (!node) {
      setStatusMessage("Select a 3D node to keyframe");
      return;
    }
    mutateModel3D(`Keyframe ${node.name} F${f + 1}`, (eng) => {
      const clip = ensureActiveModel3DClip(eng);
      const idx = eng.clips.findIndex((c) => c.id === clip.id);
      if (idx < 0) return;
      eng.clips[idx] = recordNodeTransformKeyframes(clip, node, f);
    });
    setStatusMessage(`Keyframed ${node.name} at frame ${f + 1}`);
  };

  const handleMirrorModel3DPoseLR = () => {
    if (!activeModel3DClip) {
      setStatusMessage("Create a 3D clip first");
      return;
    }
    mutateModel3D(`Mirror 3D Pose L<->R F${currentFrame + 1}`, (eng) => {
      const idx = eng.clips.findIndex((c) => c.id === activeModel3DClip.id);
      if (idx < 0) return;
      eng.clips[idx] = mirrorClipPoseAtFrameLR(
        eng.clips[idx],
        eng.nodes,
        currentFrame
      );
    });
    setStatusMessage(`Mirrored L↔R pose at frame ${currentFrame + 1}`);
  };

  const activeLayer = layers.find((l) => l.id === activeLayerId);
  const isActiveCelLinked = Boolean(activeLayer?.linkedCels?.[currentFrame]);
  const activeFrameObj = frames[currentFrame] ?? frames[0];

  const handleCreateTag = (e: React.FormEvent) => {
    e.preventDefault();
    addTag(tagName, tagFrom - 1, tagTo - 1, tagColor, tagDirection);
    setShowTagForm(false);
  };

  const selectedFrameIndices = Array.from(
    new Set(selectedCels.map((c) => c.frame))
  );

  return (
    <section
      className="timeline-dock tl-dock"
      style={
        timelineCollapsed
          ? { height: 27 }
          : areaChrome?.fill
            ? { height: "100%" }
            : timelineHeightManual
            ? { height: timelineHeight }
            : { height: "auto", minHeight: 96, maxHeight: "40vh" }
      }
      aria-label="Animation Timeline"
    >
      <div className="timeline-toolbar">
        <div className="timeline-controls">
          {areaChrome?.leading}
          <button
            type="button"
            className="panel-collapse-btn"
            style={{ marginRight: 2 }}
            title={timelineCollapsed ? "Expand Timeline" : "Collapse Timeline"}
            onClick={toggleTimelineCollapsed}
          >
            {timelineCollapsed ? (
              <ChevronUp size={12} />
            ) : (
              <ChevronDown size={12} />
            )}
            <span>Timeline</span>
          </button>

          <button
            type="button"
            className="icon-action-btn"
            style={{ width: 22, height: 22 }}
            title="Previous Frame"
            onClick={prevFrame}
          >
            <SkipBack size={13} />
          </button>

          <button
            type="button"
            className={`icon-action-btn ${isPlaying ? "active" : ""}`}
            style={{ width: 22, height: 22 }}
            title="Play / Pause (Enter)"
            onClick={togglePlaying}
          >
            {isPlaying ? <Pause size={13} /> : <Play size={13} />}
          </button>

          <button
            type="button"
            className="icon-action-btn"
            style={{ width: 22, height: 22 }}
            title="Next Frame"
            onClick={nextFrame}
          >
            <SkipForward size={13} />
          </button>

          <button
            type="button"
            className={`icon-action-btn ${loopPlayback ? "active" : ""}`}
            style={{ width: 22, height: 22 }}
            title="Loop Playback"
            onClick={toggleLoopPlayback}
          >
            <Repeat size={13} />
          </button>

          <label className="fps-badge" title="Global Frames Per Second">
            <input
              type="number"
              className="fps-input"
              min={1}
              max={60}
              value={fps}
              onChange={(e) => setFps(Number(e.target.value))}
            />
            <span style={{ color: "var(--text-muted)", fontSize: 10 }}>FPS</span>
          </label>

          <label
            className="fps-badge"
            title={`Frame ${currentFrame + 1} Duration (ms)`}
          >
            <input
              type="number"
              className="fps-input"
              style={{ width: 40 }}
              min={16}
              max={5000}
              step={10}
              value={activeFrameObj?.durationMs ?? 100}
              onChange={(e) =>
                setFrameDuration(currentFrame, Number(e.target.value))
              }
            />
            <span style={{ color: "var(--text-muted)", fontSize: 10 }}>ms</span>
          </label>

          <div className="option-divider" />

          <button
            type="button"
            className="icon-action-btn"
            style={{ width: 22, height: 22 }}
            title="Duplicate Current Frame"
            onClick={duplicateCurrentFrameAction}
          >
            <Copy size={12} />
          </button>

          <button
            type="button"
            className="icon-action-btn"
            style={{ width: 22, height: 22 }}
            title="Reverse Frames (Active Tag or All)"
            disabled={frames.length <= 1}
            onClick={() => reverseFramesAction()}
          >
            <ArrowLeftRight size={12} />
          </button>

          {workspaceMode === "rig" && rigMode === "animate" && (
            <>
              <div className="option-divider" />
              <button
                type="button"
                className={`toggle-chip ${rigTimelineView === "dope" ? "active" : ""}`}
                onClick={() => setRigTimelineView("dope")}
              >
                <span>Dope</span>
              </button>
              <button
                type="button"
                className={`toggle-chip ${rigTimelineView === "curves" ? "active" : ""}`}
                onClick={() => setRigTimelineView("curves")}
              >
                <span>Curves</span>
              </button>
            </>
          )}

          {isModel3DAnimate && (
            <>
              <div className="option-divider" />
              <select
                className="palette-select"
                style={{ width: 108 }}
                aria-label="3D Animation Clip"
                value={activeModel3DClip?.id ?? ""}
                onChange={(e) => {
                  const id = e.target.value;
                  mutateModel3D("Select 3D Clip", (eng) => {
                    eng.activeClipId = id || null;
                  });
                }}
              >
                {model3dEngine.clips.length === 0 ? (
                  <option value="">No Clip</option>
                ) : (
                  model3dEngine.clips.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.frameCount}f)
                    </option>
                  ))
                )}
              </select>
              <button
                type="button"
                className="toggle-chip"
                style={{ padding: "2px 6px" }}
                title="Create New 3D Animation Clip"
                onClick={() =>
                  mutateModel3D("New 3D Clip", (eng) => {
                    const clip = createModelClip(
                      `Clip ${eng.clips.length + 1}`,
                      Math.max(16, frames.length),
                      fps,
                      true
                    );
                    eng.clips.push(clip);
                    eng.activeClipId = clip.id;
                  })
                }
              >
                <Plus size={11} />
                <span>Clip</span>
              </button>
              <button
                type="button"
                className="toggle-chip"
                style={{ padding: "2px 7px" }}
                title="Record Transform Keyframe for Active Node (K)"
                onClick={() => handleRecordModel3DKey()}
              >
                <span>+ Key (K)</span>
              </button>
              <button
                type="button"
                className="toggle-chip"
                style={{ padding: "2px 7px" }}
                title="Mirror Clip Pose L ↔ R at Current Frame"
                disabled={!activeModel3DClip}
                onClick={handleMirrorModel3DPoseLR}
              >
                <span>Mirror L↔R</span>
              </button>
              <button
                type="button"
                className={`toggle-chip ${model3dTimelineView === "dope" ? "active" : ""}`}
                onClick={() => setModel3dTimelineView("dope")}
              >
                <span>Dope</span>
              </button>
              <button
                type="button"
                className={`toggle-chip ${model3dTimelineView === "curves" ? "active" : ""}`}
                onClick={() => setModel3dTimelineView("curves")}
              >
                <span>Curves</span>
              </button>
            </>
          )}

          <button
            type="button"
            className="icon-action-btn"
            style={{ width: 22, height: 22 }}
            title="Delete Current Frame"
            disabled={frames.length <= 1}
            onClick={deleteCurrentFrameAction}
          >
            <Trash2 size={12} />
          </button>

          <button
            type="button"
            className={`icon-action-btn ${isActiveCelLinked ? "active" : ""}`}
            style={{ width: 22, height: 22 }}
            title={
              isActiveCelLinked
                ? "Unlink Cel from Previous Frame"
                : "Link Cel to Previous Frame"
            }
            disabled={!activeLayer || activeLayer.kind === "group"}
            onClick={() => toggleLinkCelAction(activeLayerId, currentFrame)}
          >
            <Link2 size={13} />
          </button>

          <button
            type="button"
            className={`icon-action-btn ${timelineShowThumbs ? "active" : ""}`}
            style={{ width: 22, height: 22 }}
            title="Toggle Cel Thumbnails"
            aria-label="Toggle Cel Thumbnails"
            aria-pressed={timelineShowThumbs}
            onClick={toggleTimelineShowThumbs}
          >
            <Grid size={12} />
          </button>

          <div className="option-divider" />

          <div style={{ position: "relative", display: "inline-flex", alignItems: "center", gap: 4 }}>
            <button
              type="button"
              className={`icon-action-btn ${onionSkin ? "active" : ""}`}
              style={{ width: 22, height: 22 }}
              onClick={toggleOnionSkin}
              title="Toggle GPU Onion Skinning"
              aria-label="Toggle Onion Skinning"
              aria-pressed={onionSkin}
            >
              <Layers size={12} />
            </button>

            {onionSkin && (
              <div className="onion-controls">
                <span title="Previous frames">Prev</span>
                <input
                  type="number"
                  className="onion-mini-input"
                  min={0}
                  max={3}
                  value={onionPrevFrames}
                  onChange={(e) => setOnionPrevFrames(Number(e.target.value))}
                />
                <span title="Next frames">Next</span>
                <input
                  type="number"
                  className="onion-mini-input"
                  min={0}
                  max={3}
                  value={onionNextFrames}
                  onChange={(e) => setOnionNextFrames(Number(e.target.value))}
                />
                <button
                  type="button"
                  className={`toggle-chip ${showOnionPopover ? "active" : ""}`}
                  style={{ padding: "1px 5px", fontSize: 10 }}
                  title="Onion Skin v2 Options"
                  onClick={() => setShowOnionPopover((v) => !v)}
                >
                  Opts
                </button>
              </div>
            )}

            {onionSkin && showOnionPopover && (
              <div className="draw-onion-popover">
                <div className="draw-onion-pop-row">
                  <span>Color</span>
                  <button
                    type="button"
                    className={`toggle-chip ${onionSkinTint ? "active" : ""}`}
                    style={{ padding: "1px 6px", fontSize: 10 }}
                    onClick={toggleOnionSkinTint}
                  >
                    {onionSkinTint ? "Tint (R/B)" : "Original"}
                  </button>
                </div>
                <div className="draw-onion-pop-row">
                  <span>Opacity</span>
                  <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                    <input
                      type="range"
                      min={10}
                      max={80}
                      value={onionSkinOpacity}
                      onChange={(e) =>
                        setOnionSkinOpacity(Number(e.target.value))
                      }
                      style={{ width: 68, accentColor: "var(--accent)" }}
                    />
                    <span className="mono-value" style={{ fontSize: 10, width: 28 }}>
                      {onionSkinOpacity}%
                    </span>
                  </div>
                </div>
                <div className="draw-onion-pop-row">
                  <span>Order</span>
                  <button
                    type="button"
                    className={`toggle-chip ${onionSkinInFront ? "active" : ""}`}
                    style={{ padding: "1px 6px", fontSize: 10 }}
                    onClick={toggleOnionSkinInFront}
                  >
                    {onionSkinInFront ? "In Front" : "Behind"}
                  </button>
                </div>
                <div className="draw-onion-pop-row">
                  <span>Wrap</span>
                  <button
                    type="button"
                    className={`toggle-chip ${onionSkinLoopWrap ? "active" : ""}`}
                    style={{ padding: "1px 6px", fontSize: 10 }}
                    onClick={toggleOnionSkinLoopWrap}
                  >
                    {onionSkinLoopWrap ? "Loop On" : "Loop Off"}
                  </button>
                </div>
              </div>
            )}
          </div>

          {selectedCels.length > 0 && (
            <>
              <div className="option-divider" />
              <div className="draw-cel-bulk-bar">
                <span className="mono-value" style={{ fontSize: 10 }}>
                  {selectedCels.length} sel
                </span>
                <button
                  type="button"
                  className="toggle-chip"
                  style={{ padding: "1px 6px", fontSize: 10 }}
                  title="Clear pixels in all selected cels (single undo)"
                  onClick={bulkDeleteSelectedCelsAction}
                >
                  Clear Selected
                </button>
                <label className="fps-badge" title="Bulk duration (ms)">
                  <input
                    type="number"
                    className="fps-input"
                    style={{ width: 38 }}
                    min={16}
                    max={5000}
                    step={10}
                    value={bulkDurationMs}
                    onChange={(e) => setBulkDurationMs(Number(e.target.value))}
                  />
                  <span style={{ color: "var(--text-muted)", fontSize: 10 }}>
                    ms
                  </span>
                </label>
                <button
                  type="button"
                  className="toggle-chip"
                  style={{ padding: "1px 6px", fontSize: 10 }}
                  title="Set duration on selected frames"
                  onClick={() =>
                    bulkSetFrameDurationAction(
                      selectedFrameIndices,
                      bulkDurationMs
                    )
                  }
                >
                  Duration
                </button>
                <button
                  type="button"
                  className="icon-action-btn"
                  style={{ width: 18, height: 18 }}
                  title="Clear Cel Selection"
                  onClick={clearSelectedCels}
                >
                  <X size={10} />
                </button>
              </div>
            </>
          )}
        </div>

        <div className="tags-strip" style={{ position: "relative" }}>
          {tags.map((tag) => {
            const isTagActive = activeTagId === tag.id;
            const dir = tag.direction ?? "forward";
            return (
              <div
                key={tag.id}
                className={`tag-pill ${isTagActive ? "active" : ""}`}
              >
                <button
                  type="button"
                  style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
                  title={`Play tag '${tag.name}' (${tag.fromFrame + 1}-${tag.toFrame + 1})`}
                  onClick={() => setActiveTagId(isTagActive ? null : tag.id)}
                >
                  <span
                    className="tag-dot"
                    style={{ backgroundColor: isTagActive ? "#fff" : tag.color }}
                  />
                  <span>{tag.name}</span>
                </button>
                <button
                  type="button"
                  className="draw-tag-dir-btn"
                  title={`Playback direction: ${dir} (click to cycle Fwd / Rev / Ping-Pong)`}
                  onClick={() => setTagDirection(tag.id, nextTagDirection(dir))}
                >
                  {tagDirectionBadge(dir)}
                </button>
                <button
                  type="button"
                  className="tag-delete-btn"
                  title={`Delete tag '${tag.name}'`}
                  onClick={() => deleteTag(tag.id)}
                >
                  <X size={10} />
                </button>
              </div>
            );
          })}

          <button
            type="button"
            className={`icon-action-btn ${showTagForm ? "active" : ""}`}
            style={{ width: 22, height: 22 }}
            aria-label="New Animation Tag"
            title="New Animation Tag"
            onClick={() => {
              setTagFrom(currentFrame + 1);
              setTagTo(frames.length);
              setShowTagForm((v) => !v);
            }}
          >
            <Tag size={12} />
          </button>

          {showTagForm && (
            <form className="tag-form-popover" onSubmit={handleCreateTag}>
              <input
                type="text"
                className="tag-form-input"
                style={{ width: 68 }}
                placeholder="Name"
                value={tagName}
                onChange={(e) => setTagName(e.target.value)}
              />
              <input
                type="number"
                className="tag-form-input"
                style={{ width: 38 }}
                min={1}
                max={frames.length}
                value={tagFrom}
                onChange={(e) => setTagFrom(Number(e.target.value))}
                title="From frame"
              />
              <span style={{ color: "var(--text-muted)" }}>-</span>
              <input
                type="number"
                className="tag-form-input"
                style={{ width: 38 }}
                min={1}
                max={frames.length}
                value={tagTo}
                onChange={(e) => setTagTo(Number(e.target.value))}
                title="To frame"
              />
              <select
                className="tag-form-input"
                value={tagDirection}
                onChange={(e) =>
                  setTagFormDirection(e.target.value as TagDirection)
                }
                title="Tag Playback Direction"
              >
                <option value="forward">Fwd</option>
                <option value="reverse">Rev</option>
                <option value="pingpong">Ping-Pong</option>
              </select>
              <input
                type="color"
                value={tagColor}
                onChange={(e) => setTagColor(e.target.value)}
                style={{ width: 22, height: 22, border: "none", padding: 0 }}
              />
              <button
                type="submit"
                className="export-cta"
                style={{ padding: "2px 8px", fontSize: 11 }}
              >
                Add
              </button>
            </form>
          )}

          {areaChrome?.trailing}
          <button
            type="button"
            className="icon-action-btn"
            style={{ width: 22, height: 22 }}
            title={timelineCollapsed ? "Expand Timeline" : "Collapse Timeline"}
            onClick={toggleTimelineCollapsed}
          >
            {timelineCollapsed ? (
              <ChevronUp size={14} />
            ) : (
              <ChevronDown size={14} />
            )}
          </button>
        </div>
      </div>

      {!timelineCollapsed &&
        ((workspaceMode === "rig" &&
          rigMode === "animate" &&
          rigTimelineView === "curves") ||
          (isModel3DAnimate && model3dTimelineView === "curves")) && (
          <div className="timeline-grid-wrap" style={{ flex: 1 }}>
            <CurveEditorAsync mode={isModel3DAnimate ? "model3d" : "rig"} />
          </div>
        )}

      {!timelineCollapsed &&
        !(
          (workspaceMode === "rig" &&
            rigMode === "animate" &&
            rigTimelineView === "curves") ||
          (isModel3DAnimate && model3dTimelineView === "curves")
        ) && (
        <div
          className="timeline-grid-wrap"
          tabIndex={0}
          onPointerUp={() => setRetimeDragFrom(null)}
          onKeyDown={(e) => {
            if (isModel3DAnimate) {
              if (
                (e.key === "Delete" || e.key === "Backspace") &&
                selectedModel3DKey &&
                activeModel3DClip
              ) {
                e.preventDefault();
                e.stopPropagation();
                const { nodeId, frame } = selectedModel3DKey;
                mutateModel3D("Delete 3D Keyframe", (eng) => {
                  const idx = eng.clips.findIndex(
                    (c) => c.id === activeModel3DClip.id
                  );
                  if (idx < 0) return;
                  eng.clips[idx] = deleteModelKeyframe(
                    eng.clips[idx],
                    frame,
                    nodeId
                  );
                });
                setSelectedModel3DKey(null);
              }
              return;
            }
            if (workspaceMode !== "rig" || rigMode !== "animate") return;
            const mod = e.ctrlKey || e.metaKey;
            const clip = pixelEngine.rig.getActiveClip();
            if (mod && e.key.toLowerCase() === "c" && selectedKeys.length > 0) {
              e.preventDefault();
              e.stopPropagation();
              const copied = copyKeyframes(clip, selectedKeys);
              setCopiedKeys(copied);
              setStatusMessage(`Copied ${copied.length} keyframe(s)`);
              return;
            }
            if (mod && e.key.toLowerCase() === "v" && copiedKeys.length > 0) {
              e.preventDefault();
              e.stopPropagation();
              const pasted = mutateRig("Paste keyframes", () => {
                const count = pasteKeyframes(clip, copiedKeys, currentFrame);
                pixelEngine.rig.invalidateEvaluation();
                return count;
              });
              setStatusMessage(`Pasted ${pasted} keyframe(s)`);
              return;
            }
            if (
              (e.key === "Delete" || e.key === "Backspace") &&
              selectedKeys.length > 0
            ) {
              e.preventDefault();
              e.stopPropagation();
              mutateRig("Delete keyframes", () => {
                for (const ref of selectedKeys) {
                  pixelEngine.rig.deleteKeyframe(ref.boneId, ref.frame);
                }
              });
              setSelectedKeys([]);
            }
          }}
        >
          {tags.length > 0 && (
            <div className="timeline-tag-bar-row">
              <div
                className="timeline-label-col"
                style={{ fontSize: 10, color: "var(--text-muted)" }}
              >
                Tags
              </div>
              <div
                className="timeline-tag-track"
                style={{ minWidth: frames.length * 34 }}
              >
                {tags.map((tag) => {
                  const left = tag.fromFrame * 34 + 2;
                  const width =
                    Math.max(1, tag.toFrame - tag.fromFrame + 1) * 34 - 4;
                  const active = activeTagId === tag.id;
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      className={`tag-span-bar ${active ? "active" : ""}`}
                      style={{ left, width, backgroundColor: tag.color }}
                      title={`${tag.name} (${tag.fromFrame + 1}..${tag.toFrame + 1})`}
                      onClick={() => setActiveTagId(active ? null : tag.id)}
                    >
                      {tag.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="timeline-header-row">
            <div className="timeline-label-col" style={{ fontWeight: 600 }}>
              <span className="tl-layers-head">
                <span>Layers</span>
                <button
                  type="button"
                  className="icon-action-btn"
                  style={{ width: 18, height: 18 }}
                  title="Add Layer"
                  aria-label="Add Layer"
                  onClick={addLayer}
                >
                  <Plus size={12} />
                </button>
              </span>
              <span
                className="mono-value"
                style={{ fontSize: 10, color: "var(--text-muted)" }}
              >
                {frames.length}f
              </span>
            </div>

            {frames.map((frame) => {
              const active = frame.index === currentFrame;
              const isDragOver =
                dragOverFrameIdx === frame.index && dragFrameIdx !== frame.index;
              return (
                <button
                  key={frame.id}
                  type="button"
                  draggable
                  className={`frame-head-cell ${active ? "active" : ""} ${isDragOver ? "drag-over" : ""}`}
                  title={`Frame ${frame.index + 1} (${frame.durationMs}ms) · Drag to reorder`}
                  onClick={() => setCurrentFrame(frame.index)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setCurrentFrame(frame.index);
                    openContextMenu(e.clientX, e.clientY, [
                      { kind: "item", label: "New Frame", action: () => addEmptyFrameAction() },
                      { kind: "item", label: "Duplicate Frame", action: () => duplicateCurrentFrameAction() },
                      { kind: "separator" },
                      {
                        kind: "item",
                        label: "Delete Frame",
                        disabled: frames.length <= 1,
                        danger: true,
                        action: () => deleteCurrentFrameAction(),
                      },
                    ]);
                  }}
                  onDragStart={() => setDragFrameIdx(frame.index)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverFrameIdx(frame.index);
                  }}
                  onDragLeave={() => {
                    if (dragOverFrameIdx === frame.index) {
                      setDragOverFrameIdx(null);
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOverFrameIdx(null);
                    if (dragFrameIdx !== null && dragFrameIdx !== frame.index) {
                      reorderFrameAction(dragFrameIdx, frame.index);
                    }
                    setDragFrameIdx(null);
                  }}
                  onDragEnd={() => {
                    setDragFrameIdx(null);
                    setDragOverFrameIdx(null);
                  }}
                >
                  {frame.index + 1}
                </button>
              );
            })}

            <button
              type="button"
              className="add-frame-cell"
              title="Add Empty Frame"
              onClick={addEmptyFrameAction}
            >
              <Plus size={13} />
            </button>
          </div>

          {workspaceMode === "rig" &&
            rigMode === "animate" &&
            pixelEngine.rig.bones.map((bone, boneIdx) => {
              const [r, g, b] = getBoneInfluenceColor(boneIdx);
              const isBoneSelected =
                bone.id === selectedBoneId || selectedBoneIds.includes(bone.id);
              const isExpanded = expandedBoneIds.has(bone.id);
              const clip = pixelEngine.rig.getActiveClip();
              const track = clip.tracks[bone.id] ?? [];

              const setEasingAction = (frameIdx: number, easing: EasingMode) => {
                mutateRig("Set key easing", () => {
                  setKeyframeEasing(clip, bone.id, frameIdx, easing);
                  pixelEngine.rig.invalidateEvaluation();
                });
              };

              return (
                <div key={`rig-${bone.id}-${rigVersion}`}>
                  <div
                    className={`timeline-rig-row ${isBoneSelected ? "active" : ""}`}
                  >
                    <button
                      type="button"
                      className="timeline-label-col"
                      title={`Bone: ${bone.name}`}
                      onClick={() => setSelectedBoneId(bone.id)}
                    >
                      <span
                        className="rig-tree-chevron"
                        onClick={(e) => {
                          e.stopPropagation();
                          setExpandedBoneIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(bone.id)) next.delete(bone.id);
                            else next.add(bone.id);
                            return next;
                          });
                        }}
                      >
                        {isExpanded ? (
                          <ChevronDown size={10} />
                        ) : (
                          <ChevronRight size={10} />
                        )}
                      </span>
                      <span
                        className="rig-bone-swatch"
                        style={{ backgroundColor: `rgb(${r}, ${g}, ${b})` }}
                      />
                      <span className="layer-name" style={{ textAlign: "left" }}>
                        {bone.name}
                      </span>
                    </button>

                    {frames.map((frame) => {
                      const kf = track.find((k) => k.frame === frame.index);
                      const hasKey = Boolean(kf);
                      const hasAttachmentKey = Boolean(
                        kf && kf.attachment !== undefined
                      );
                      const isKeySelected = selectedKeys.some(
                        (k) => k.boneId === bone.id && k.frame === frame.index
                      );
                      const activeCol = frame.index === currentFrame;
                      const attTip = hasAttachmentKey
                        ? ` · Attachment: ${kf?.attachment ?? "None"}`
                        : "";
                      return (
                        <button
                          key={`rig-${bone.id}-${frame.id}`}
                          type="button"
                          className={`rig-dope-cell ${activeCol ? "active-col" : ""} ${isKeySelected ? "active" : ""}`}
                          style={
                            isKeySelected
                              ? { outline: "1px solid var(--accent)" }
                              : undefined
                          }
                          title={`${bone.name} · Frame ${frame.index + 1}${hasKey ? " (Keyframed · Drag to retime)" : " (Double-click to set keyframe)"}${attTip}`}
                          onPointerDown={(e) => {
                            if (e.button !== 0 || !hasKey) return;
                            if (isKeySelected) {
                              setRetimeDragFrom(frame.index);
                            }
                          }}
                          onPointerEnter={() => {
                            if (
                              retimeDragFrom === null ||
                              retimeDragFrom === frame.index ||
                              selectedKeys.length === 0
                            ) {
                              return;
                            }
                            const delta = frame.index - retimeDragFrom;
                            const moves = selectedKeys.map((k) => ({
                              boneId: k.boneId,
                              fromFrame: k.frame,
                              toFrame: Math.max(0, k.frame + delta),
                            }));
                            mutateRig("Retime keyframes", () => {
                              retimeKeyframes(clip, moves);
                              pixelEngine.rig.invalidateEvaluation();
                            });
                            setSelectedKeys(
                              moves.map((m) => ({
                                boneId: m.boneId,
                                frame: m.toFrame,
                              }))
                            );
                            setRetimeDragFrom(frame.index);
                          }}
                          onClick={(e) => {
                            setSelectedBoneId(bone.id);
                            setCurrentFrame(frame.index);
                            if (!hasKey) {
                              if (!e.ctrlKey && !e.metaKey) setSelectedKeys([]);
                              return;
                            }
                            if (e.ctrlKey || e.metaKey) {
                              setSelectedKeys((prev) =>
                                prev.some(
                                  (k) =>
                                    k.boneId === bone.id &&
                                    k.frame === frame.index
                                )
                                  ? prev.filter(
                                      (k) =>
                                        !(
                                          k.boneId === bone.id &&
                                          k.frame === frame.index
                                        )
                                    )
                                  : [
                                      ...prev,
                                      { boneId: bone.id, frame: frame.index },
                                    ]
                              );
                            } else if (e.shiftKey && selectedKeys.length > 0) {
                              const last = selectedKeys[selectedKeys.length - 1];
                              if (last.boneId === bone.id) {
                                const [lo, hi] =
                                  last.frame <= frame.index
                                    ? [last.frame, frame.index]
                                    : [frame.index, last.frame];
                                const range = track
                                  .filter((k) => k.frame >= lo && k.frame <= hi)
                                  .map((k) => ({
                                    boneId: bone.id,
                                    frame: k.frame,
                                  }));
                                setSelectedKeys(range);
                                return;
                              }
                              setSelectedKeys([
                                { boneId: bone.id, frame: frame.index },
                              ]);
                            } else {
                              setSelectedKeys([
                                { boneId: bone.id, frame: frame.index },
                              ]);
                            }
                          }}
                          onDoubleClick={() => {
                            setSelectedBoneId(bone.id);
                            setCurrentFrame(frame.index);
                            if (hasKey) {
                              mutateRig("Delete keyframe", () =>
                                pixelEngine.rig.deleteKeyframe(
                                  bone.id,
                                  frame.index
                                )
                              );
                            } else {
                              mutateRig("Set keyframe", () =>
                                pixelEngine.rig.setKeyframe(
                                  bone.id,
                                  frame.index
                                )
                              );
                            }
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setSelectedBoneId(bone.id);
                            setCurrentFrame(frame.index);
                            openContextMenu(e.clientX, e.clientY, [
                              {
                                kind: "item",
                                label: "Set Keyframe",
                                action: () => {
                                  mutateRig("Set keyframe", () =>
                                    pixelEngine.rig.setKeyframe(
                                      bone.id,
                                      frame.index
                                    )
                                  );
                                },
                              },
                              {
                                kind: "item",
                                label: "Delete Keyframe",
                                disabled: !hasKey,
                                danger: true,
                                action: () => {
                                  mutateRig("Delete keyframe", () =>
                                    pixelEngine.rig.deleteKeyframe(
                                      bone.id,
                                      frame.index
                                    )
                                  );
                                },
                              },
                              { kind: "separator" },
                              {
                                kind: "item",
                                label: "Easing: Linear",
                                disabled: !hasKey,
                                action: () =>
                                  setEasingAction(frame.index, "linear"),
                              },
                              {
                                kind: "item",
                                label: "Easing: Step",
                                disabled: !hasKey,
                                action: () =>
                                  setEasingAction(frame.index, "step"),
                              },
                              {
                                kind: "item",
                                label: "Easing: Ease In",
                                disabled: !hasKey,
                                action: () =>
                                  setEasingAction(frame.index, "easeIn"),
                              },
                              {
                                kind: "item",
                                label: "Easing: Ease Out",
                                disabled: !hasKey,
                                action: () =>
                                  setEasingAction(frame.index, "easeOut"),
                              },
                              {
                                kind: "item",
                                label: "Easing: Ease In-Out",
                                disabled: !hasKey,
                                action: () =>
                                  setEasingAction(frame.index, "easeInOut"),
                              },
                              {
                                kind: "item",
                                label: "Easing: Bezier",
                                disabled: !hasKey,
                                action: () =>
                                  setEasingAction(frame.index, "bezier"),
                              },
                            ]);
                          }}
                        >
                          <span
                            className={`rig-dope-diamond ${hasKey ? "keyed" : ""}`}
                          />
                          {hasAttachmentKey && (
                            <span
                              className="rig-attach-square"
                              style={{ marginLeft: 2 }}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {isExpanded &&
                    (
                      [
                        { key: "rot", label: "Rotation" },
                        { key: "pos", label: "Position" },
                        { key: "scale", label: "Scale" },
                        { key: "rot3d", label: "3D" },
                        { key: "attach", label: "Attach" },
                      ] as const
                    ).map((ch) => (
                      <div
                        key={`rig-${bone.id}-${ch.key}`}
                        className="timeline-rig-row"
                        style={{ height: 18, opacity: 0.85 }}
                      >
                        <div
                          className="timeline-label-col"
                          style={{
                            paddingLeft: 26,
                            fontSize: 10,
                            color: "var(--text-muted)",
                          }}
                        >
                          {ch.label}
                        </div>
                        {frames.map((frame) => {
                          const kf = track.find((k) => k.frame === frame.index);
                          const hasChannel = Boolean(
                            kf &&
                              (ch.key === "rot" ||
                                (ch.key === "pos" &&
                                  (kf.localX !== undefined ||
                                    kf.localY !== undefined)) ||
                                (ch.key === "scale" &&
                                  (kf.scaleX !== undefined ||
                                    kf.scaleY !== undefined)) ||
                                (ch.key === "rot3d" &&
                                  (kf.yawDeg !== undefined ||
                                    kf.pitchDeg !== undefined ||
                                    kf.localZ !== undefined)) ||
                                (ch.key === "attach" &&
                                  kf.attachment !== undefined))
                          );
                          return (
                            <div
                              key={`rig-${bone.id}-${ch.key}-${frame.id}`}
                              className={`rig-dope-cell ${frame.index === currentFrame ? "active-col" : ""}`}
                              title={
                                ch.key === "attach" && hasChannel
                                  ? `Attachment: ${kf?.attachment ?? "None"}`
                                  : undefined
                              }
                            >
                              {hasChannel &&
                                (ch.key === "attach" ? (
                                  <span className="rig-attach-square" />
                                ) : (
                                  <span
                                    className="rig-dope-diamond keyed"
                                    style={{ width: 5, height: 5 }}
                                  />
                                ))}
                            </div>
                          );
                        })}
                      </div>
                    ))}
                </div>
              );
            })}

          {workspaceMode === "rig" &&
            rigMode === "animate" &&
            pixelEngine.rig.constraints
              .filter((c) => c.type === "ik" || c.type === "aim")
              .map((c) => (
                <div
                  key={`rig-c-${c.id}-${rigVersion}`}
                  className="timeline-rig-row"
                >
                  <div
                    className="timeline-label-col"
                    style={{ fontSize: 10, color: "#eab308" }}
                    title={`Constraint Target: ${c.name}`}
                  >
                    <Link2 size={10} />
                    <span className="layer-name" style={{ textAlign: "left" }}>
                      {c.name}
                    </span>
                  </div>
                  {frames.map((frame) => {
                    const hasKey =
                      pixelEngine.rig.hasConstraintTargetKeyframe(
                        c.id,
                        frame.index
                      );
                    return (
                      <button
                        key={`rig-c-${c.id}-${frame.id}`}
                        type="button"
                        className={`rig-dope-cell ${frame.index === currentFrame ? "active-col" : ""}`}
                        title={`${c.name} Target · F${frame.index + 1}`}
                        onClick={() => setCurrentFrame(frame.index)}
                        onDoubleClick={() => {
                          if (hasKey) {
                            mutateRig("Delete target key", () =>
                              pixelEngine.rig.deleteConstraintTargetKeyframe(
                                c.id,
                                frame.index
                              )
                            );
                          } else {
                            mutateRig("Key target", () =>
                              pixelEngine.rig.setConstraintTargetKeyframe(
                                c.id,
                                frame.index
                              )
                            );
                          }
                        }}
                      >
                        <span
                          className={`rig-dope-diamond ${hasKey ? "keyed" : ""}`}
                        />
                      </button>
                    );
                  })}
                </div>
              ))}

          {isModel3DAnimate &&
            model3dTimelineView === "dope" &&
            model3dEngine.nodes.map((node) => {
              const isNodeActive =
                node.id === model3dEngine.activeNodeId ||
                model3dEngine.selectedNodeIds.includes(node.id);
              const keyFrames = activeModel3DClip
                ? new Set(getKeyframedFramesForNode(activeModel3DClip, node.id))
                : new Set<number>();

              return (
                <div
                  key={`m3d-${node.id}-${model3dVersion}`}
                  className={`timeline-rig-row ${isNodeActive ? "active" : ""}`}
                >
                  <button
                    type="button"
                    className="timeline-label-col"
                    title={`3D Node: ${node.name} (${node.kind})`}
                    onClick={() => {
                      model3dEngine.selectNodes([node.id], node.id);
                      useEditorStore.getState().bumpModel3DVersion();
                    }}
                  >
                    <span
                      className="rig-bone-swatch"
                      style={{
                        backgroundColor: node.colorTag || "#4c8bf5",
                      }}
                    />
                    <span className="layer-name" style={{ textAlign: "left" }}>
                      {node.name}
                    </span>
                  </button>

                  {frames.map((frame) => {
                    const hasKey = keyFrames.has(frame.index);
                    const activeCol = frame.index === currentFrame;
                    const isKeySel =
                      selectedModel3DKey?.nodeId === node.id &&
                      selectedModel3DKey?.frame === frame.index;

                    return (
                      <button
                        key={`m3d-${node.id}-${frame.id}`}
                        type="button"
                        className={`rig-dope-cell ${activeCol ? "active-col" : ""} ${isKeySel ? "active" : ""}`}
                        style={
                          isKeySel
                            ? { outline: "1px solid var(--accent)" }
                            : undefined
                        }
                        title={`${node.name} · Frame ${frame.index + 1}${hasKey ? " (Keyframed · Right-click or Del to remove)" : " (Double-click to record keyframe)"}`}
                        onClick={() => {
                          model3dEngine.selectNodes([node.id], node.id);
                          useEditorStore.getState().bumpModel3DVersion();
                          setCurrentFrame(frame.index);
                          setSelectedModel3DKey(
                            hasKey
                              ? { nodeId: node.id, frame: frame.index }
                              : null
                          );
                        }}
                        onDoubleClick={() => {
                          model3dEngine.selectNodes([node.id], node.id);
                          setCurrentFrame(frame.index);
                          handleRecordModel3DKey(node.id, frame.index);
                          setSelectedModel3DKey({
                            nodeId: node.id,
                            frame: frame.index,
                          });
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          model3dEngine.selectNodes([node.id], node.id);
                          useEditorStore.getState().bumpModel3DVersion();
                          setCurrentFrame(frame.index);
                          if (hasKey && activeModel3DClip) {
                            mutateModel3D("Delete 3D Keyframe", (eng) => {
                              const idx = eng.clips.findIndex(
                                (c) => c.id === activeModel3DClip.id
                              );
                              if (idx < 0) return;
                              eng.clips[idx] = deleteModelKeyframe(
                                eng.clips[idx],
                                frame.index,
                                node.id
                              );
                            });
                            setSelectedModel3DKey(null);
                          }
                        }}
                      >
                        <span
                          className={`rig-dope-diamond ${hasKey ? "keyed" : ""}`}
                        />
                      </button>
                    );
                  })}
                </div>
              );
            })}

          {layers.map((layer, layerIdx) => {
            const isLayerActive = layer.id === activeLayerId;
            return (
              <div
                key={layer.id}
                className={`timeline-layer-row ${isLayerActive ? "active" : ""}`}
              >
                <div
                  className="timeline-label-col timeline-layer-label"
                  onClick={() => selectLayer(layer.id)}
                >
                  <button
                    type="button"
                    className={`tl-layer-toggle ${layer.visible ? "" : "is-off"}`}
                    title={layer.visible ? "Hide Layer" : "Show Layer"}
                    aria-label={layer.visible ? "Hide Layer" : "Show Layer"}
                    aria-pressed={layer.visible}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleLayerVisible(layer.id);
                    }}
                  >
                    {layer.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                  </button>
                  <button
                    type="button"
                    className={`tl-layer-toggle ${layer.locked ? "is-locked" : "is-off"}`}
                    title={layer.locked ? "Unlock Layer" : "Lock Layer"}
                    aria-label={layer.locked ? "Unlock Layer" : "Lock Layer"}
                    aria-pressed={layer.locked}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleLayerLocked(layer.id);
                    }}
                  >
                    {layer.locked ? <Lock size={11} /> : <Unlock size={11} />}
                  </button>
                  <span className="layer-name tl-layer-name" title={layer.name}>
                    {layer.name}
                  </span>
                  {isLayerActive && (
                    <>
                      <select
                        className="tl-blend-select"
                        aria-label="Layer Blend Mode"
                        title="Blend mode"
                        value={layer.blendMode}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) =>
                          setLayerBlendMode(layer.id, e.target.value as BlendMode)
                        }
                      >
                        {ALL_BLEND_MODES.map((mode) => (
                          <option key={mode} value={mode}>
                            {mode}
                          </option>
                        ))}
                      </select>
                      <label className="tl-opacity" title="Opacity (%)">
                        <input
                          type="number"
                          aria-label="Layer Opacity"
                          min={0}
                          max={100}
                          value={layer.opacity}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v))
                              setLayerOpacity(
                                layer.id,
                                Math.max(0, Math.min(100, Math.round(v)))
                              );
                          }}
                        />
                        <span>%</span>
                      </label>
                    </>
                  )}
                </div>

                {frames.map((frame) => {
                  const hasCel = Boolean(layer.cels[frame.index]);
                  const isLinked = Boolean(layer.linkedCels?.[frame.index]);
                  const activeCol = frame.index === currentFrame;
                  const isCelSelected = selectedCels.some(
                    (c) => c.layerId === layer.id && c.frame === frame.index
                  );
                  return (
                    <button
                      key={`${layer.id}-${frame.id}`}
                      type="button"
                      className={`cel-cell ${activeCol ? "active-col" : ""} ${isCelSelected ? "draw-cel-selected" : ""}`}
                      title={`${layer.name} · Frame ${frame.index + 1}${isLinked ? " (Linked)" : ""} (Shift+Click to select range)`}
                      onClick={(e) => {
                        if (e.shiftKey) {
                          const anchor = celAnchor ?? {
                            layerId: activeLayerId,
                            frame: currentFrame,
                          };
                          const anchorLayerIdx = layers.findIndex(
                            (l) => l.id === anchor.layerId
                          );
                          const loLayer =
                            anchorLayerIdx >= 0
                              ? Math.min(anchorLayerIdx, layerIdx)
                              : layerIdx;
                          const hiLayer =
                            anchorLayerIdx >= 0
                              ? Math.max(anchorLayerIdx, layerIdx)
                              : layerIdx;
                          const loFrame = Math.min(anchor.frame, frame.index);
                          const hiFrame = Math.max(anchor.frame, frame.index);
                          const range: Array<{ layerId: string; frame: number }> =
                            [];
                          for (let li = loLayer; li <= hiLayer; li++) {
                            const rowLayer = layers[li];
                            if (!rowLayer || rowLayer.kind === "group") continue;
                            for (let fi = loFrame; fi <= hiFrame; fi++) {
                              range.push({ layerId: rowLayer.id, frame: fi });
                            }
                          }
                          setSelectedCels(range);
                        } else {
                          setCelAnchor({
                            layerId: layer.id,
                            frame: frame.index,
                          });
                          if (selectedCels.length > 0) {
                            clearSelectedCels();
                          }
                        }
                        selectLayer(layer.id);
                        setCurrentFrame(frame.index);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        selectLayer(layer.id);
                        setCurrentFrame(frame.index);
                        const hasClip = Boolean(pixelEngine.clipboard);
                        openContextMenu(e.clientX, e.clientY, [
                          { kind: "item", label: "Cut", shortcut: "Ctrl+X", action: () => { cutSelection(); } },
                          { kind: "item", label: "Copy", shortcut: "Ctrl+C", action: () => { copySelection(); } },
                          { kind: "item", label: "Paste", shortcut: "Ctrl+V", disabled: !hasClip, action: () => { pasteClipboard(); } },
                          { kind: "separator" },
                          { kind: "item", label: "Cut to New Layer", shortcut: "Ctrl+Shift+X", action: () => { cutSelectionToNewLayer(); } },
                          { kind: "item", label: "Copy to New Layer", shortcut: "Ctrl+J", action: () => { copySelectionToNewLayer(); } },
                          { kind: "separator" },
                          {
                            kind: "item",
                            label: isLinked ? "Unlink Cel" : "Link Cel to Previous",
                            disabled: layer.kind === "group" || (!isLinked && frame.index === 0),
                            action: () => toggleLinkCelAction(layer.id, frame.index),
                          },
                          { kind: "item", label: "Duplicate Frame", action: () => duplicateCurrentFrameAction() },
                          {
                            kind: "item",
                            label: "Delete Frame",
                            disabled: frames.length <= 1,
                            danger: true,
                            action: () => deleteCurrentFrameAction(),
                          },
                        ]);
                      }}
                    >
                      {layer.kind !== "group" && (
                        <>
                          {isLinked && <span className="cel-link-bridge" />}
                          {timelineShowThumbs && layer.kind === "raster" ? (
                            hasCel || isLinked ? (
                              <CelThumbnail
                                layerId={layer.id}
                                frameIndex={frame.index}
                                width={canvasWidth}
                                height={canvasHeight}
                              />
                            ) : (
                              <span className="cel-dot empty" />
                            )
                          ) : (
                            <span
                              className={`cel-dot ${isLinked ? "linked" : hasCel ? "" : "empty"}`}
                            />
                          )}
                        </>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
