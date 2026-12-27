"use client";

/**
 * CanvasInteractionOverlay
 *
 * A transparent absolute-positioned layer that sits on top of VideoPreviewRenderer
 * and provides direct-manipulation editing of video elements:
 *   - Click to select
 *   - Drag to move
 *   - 8-point resize handles
 *   - Double-click TextElement → inline textarea editing
 *
 * Coordinates:
 *   Compositor (video) coords  ←→  Screen (overlay) coords
 *   videoX = (screenX - offsetX) / scale
 *   screenX = videoX * scale + offsetX
 *
 * Architecture: single source of truth is VideoStudioConfig.
 * Overlay only reads state + dispatches, never maintains independent business state.
 * During playback, overlay is fully transparent (pointer-events: none).
 */

import { GestureContext } from "./ui/gesture";
import { useContext, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { pictureHidden } from "./lib/video-element-presentation";
import { resolveSubtitleElement } from "./lib/subtitle-style";
import { animatedRect, valueAtFrame } from "./lib/transform-keyframes";
import { SourceCutReference } from "./source-cut-comparison";
import { SourceCropOverlay } from "./source-crop-overlay";
import { useEditorState } from "./hooks/useEditorState";
import type { Element, TextElement, Track } from "./types";
import type { OverlayRenderParams } from "./VideoPreviewRenderer";
import { createVideoLayerZIndexMap, getVideoElementZIndex } from "./lib/video-layer-order";

// ── Types ─────────────────────────────────────────────────────────────────────

type HandleId = "nw" | "n" | "ne" | "w" | "e" | "sw" | "s" | "se";

type DragMode =
  | { type: "idle" }
  | {
      type: "dragging-move";
      elementId: string;
      startVX: number;
      startVY: number;
      originX: number;
      originY: number;
    }
  | {
      type: "dragging-resize";
      elementId: string;
      handle: HandleId;
      startVX: number;
      startVY: number;
      originX: number;
      originY: number;
      originW: number;
      originH: number;
    }
  | { type: "editing-text"; elementId: string };

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Hit-test elements at compositor coords (vx, vy). Returns topmost element. */
function hitTestElements(
  vx: number,
  vy: number,
  elements: Element[],
  currentFrame: number,
  tracks?: Track[],
): Element | null {
  const trackZ = createVideoLayerZIndexMap(tracks, elements.length);
  const locked = new Set(tracks?.filter((track) => track.locked).map((track) => track.id));
  const ordered = elements.map((element, index) => ({ element, zIndex: getVideoElementZIndex(element, index, trackZ) })).sort((a, b) => b.zIndex - a.zIndex);
  for (const { element: el } of ordered) {
    if (locked.has(el.trackId ?? "")) continue;
    if (currentFrame < el.from || currentFrame >= el.from + el.duration) continue;
    if (el.type === "html") continue; // skip iframe elements
    if (vx >= el.x && vx <= el.x + el.width && vy >= el.y && vy <= el.y + el.height) {
      return el;
    }
  }
  return null;
}

/** Apply resize delta in compositor coords. Returns new {x,y,width,height}. */
function applyResizeDelta(
  handle: HandleId,
  origin: { x: number; y: number; w: number; h: number },
  delta: { dx: number; dy: number },
  minSize = 20,
  preserveAspect = false,
): { x: number; y: number; width: number; height: number } {
  const MIN = minSize;
  if (preserveAspect && handle.length === 2 && origin.w > 0 && origin.h > 0) {
    const horizontal = (handle.includes("w") ? -delta.dx : delta.dx) / origin.w;
    const vertical = (handle.includes("n") ? -delta.dy : delta.dy) / origin.h;
    const change = Math.abs(horizontal) >= Math.abs(vertical) ? horizontal : vertical;
    const factor = Math.max(MIN / origin.w, MIN / origin.h, 1 + change);
    const width = origin.w * factor;
    const height = origin.h * factor;
    return { x: handle.includes("w") ? origin.x + origin.w - width : origin.x, y: handle.includes("n") ? origin.y + origin.h - height : origin.y, width, height };
  }
  let { x, y } = origin;
  let w = origin.w;
  let h = origin.h;

  if (handle.includes("w")) {
    const newW = Math.max(MIN, origin.w - delta.dx);
    x = origin.x + (origin.w - newW);
    w = newW;
  }
  if (handle.includes("e")) {
    w = Math.max(MIN, origin.w + delta.dx);
  }
  if (handle.includes("n")) {
    const newH = Math.max(MIN, origin.h - delta.dy);
    y = origin.y + (origin.h - newH);
    h = newH;
  }
  if (handle.includes("s")) {
    h = Math.max(MIN, origin.h + delta.dy);
  }

  return { x, y, width: w, height: h };
}

function resizeCursor(handle: HandleId): string {
  const map: Record<HandleId, string> = {
    nw: "nw-resize",
    n: "n-resize",
    ne: "ne-resize",
    w: "w-resize",
    e: "e-resize",
    sw: "sw-resize",
    s: "s-resize",
    se: "se-resize",
  };
  return map[handle];
}

// ── SelectionBox ──────────────────────────────────────────────────────────────

const HANDLE_SIZE = 8; // fixed screen pixels, does not scale

function SelectionBox({
  rect,
  scale,
  offsetX,
  offsetY,
  onHandleMouseDown,
}: {
  rect: { x: number; y: number; width: number; height: number };
  scale: number;
  offsetX: number;
  offsetY: number;
  onHandleMouseDown: (e: React.MouseEvent, handle: HandleId) => void;
}) {
  const x1 = rect.x * scale + offsetX;
  const y1 = rect.y * scale + offsetY;
  const x2 = (rect.x + rect.width) * scale + offsetX;
  const y2 = (rect.y + rect.height) * scale + offsetY;
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2;

  const handles: Array<{ id: HandleId; sx: number; sy: number }> = [
    { id: "nw", sx: x1, sy: y1 },
    { id: "n", sx: cx, sy: y1 },
    { id: "ne", sx: x2, sy: y1 },
    { id: "w", sx: x1, sy: cy },
    { id: "e", sx: x2, sy: cy },
    { id: "sw", sx: x1, sy: y2 },
    { id: "s", sx: cx, sy: y2 },
    { id: "se", sx: x2, sy: y2 },
  ];

  const h = HANDLE_SIZE / 2;

  return (
    <svg
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        pointerEvents: "none",
        overflow: "visible",
      }}
      aria-hidden="true"
    >
      {/* Selection border */}
      <rect
        x={x1}
        y={y1}
        width={x2 - x1}
        height={y2 - y1}
        fill="none"
        stroke="var(--primary, #b5a4ff)"
        strokeWidth={1}
      />
      {/* 8 resize handles */}
      {handles.map(({ id, sx, sy }) => (
        <rect
          key={id}
          data-video-resize-handle={id}
          x={sx - h}
          y={sy - h}
          width={HANDLE_SIZE}
          height={HANDLE_SIZE}
          fill="white"
          stroke="var(--primary, #b5a4ff)"
          strokeWidth={1.5}
          rx={1}
          style={{ pointerEvents: "all", cursor: resizeCursor(id) }}
          onMouseDown={(e) => {
            e.stopPropagation();
            onHandleMouseDown(e, id);
          }}
        />
      ))}
    </svg>
  );
}

// ── TextEditor ────────────────────────────────────────────────────────────────

function TextEditor({
  element,
  scale,
  offsetX,
  offsetY,
  content,
  onChange,
  onCommit, onCancel,
}: {
  element: TextElement;
  scale: number;
  offsetX: number;
  offsetY: number;
  content: string;
  onChange: (s: string) => void;
  onCommit: () => void; onCancel: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  return (
    <textarea
      ref={ref}
      value={content}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onCommit}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onCancel();
        }
        // Prevent editor-level shortcuts (space = play, delete = delete element)
        e.stopPropagation();
      }}
      style={{
        position: "absolute",
        left: element.x * scale + offsetX,
        top: element.y * scale + offsetY,
        width: element.width * scale,
        height: element.height * scale,
        // Mirror renderer font properties, scaled to screen coords
        fontSize: element.fontSize * scale,
        fontFamily: `"${element.fontFamily}", sans-serif`,
        fontWeight: element.fontWeight,
        color: element.color,
        textAlign: element.textAlign,
        lineHeight: 1.2,
        whiteSpace: "pre-wrap",
        wordBreak: "break-word",
        // Style reset
        border: "1px solid var(--primary, #b5a4ff)",
        outline: "none",
        background: "rgba(0,0,0,0.2)",
        backdropFilter: "blur(2px)",
        resize: "none",
        padding: 0,
        margin: 0,
        pointerEvents: "all",
        boxSizing: "border-box",
      }}
    />
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export function CanvasInteractionOverlay({
  scale,
  offsetX,
  offsetY,
  currentFrame,
}: OverlayRenderParams) {
  const { state, dispatch } = useEditorState();
  const gesture = useContext(GestureContext);
  const owner = useRef(Symbol()).current;
  const editFrame = state.isPlaying ? null : currentFrame;
  const visualElements = useMemo(() => editFrame === null ? [] : state.config.elements.filter((item) => !pictureHidden(item, state.config)).map((item) => {
    const element = resolveSubtitleElement(item, state.config.subtitleStyle);
    if (!element.keyframes) return element;
    const local = editFrame - element.from;
    const rect = animatedRect(element, local);
    return element.type === "text" ? { ...element, ...rect, fontSize: element.fontSize * valueAtFrame(element, "scale", local) } : { ...element, ...rect };
  }), [state.config.elements, state.config.subtitleStyle, state.config.tracks, state.config.groups, editFrame]);
  const containerRef = useRef<HTMLDivElement>(null);

  const [dragMode, setDragMode] = useState<DragMode>({ type: "idle" });
  const [editingContent, setEditingContent] = useState("");
  const isElementLocked = useCallback((elementId: string) => {
    const element = state.config.elements.find((candidate) => candidate.id === elementId);
    return !element || pictureHidden(element, state.config) || state.config.tracks?.some((track) => track.id === element.trackId && track.locked) === true;
  }, [state.config.elements, state.config.tracks, state.config.groups]);

  // ── Coordinate conversion ──────────────────────────────────────────────────

  const toVideo = useCallback(
    (clientX: number, clientY: number) => {
      const rect = containerRef.current!.getBoundingClientRect();
      return {
        vx: (clientX - rect.left - offsetX) / scale,
        vy: (clientY - rect.top - offsetY) / scale,
      };
    },
    [scale, offsetX, offsetY],
  );

  // ── Window-level drag events (handles mouse leaving overlay) ───────────────

  useEffect(() => () => gesture?.end(owner, false), [gesture, owner, dragMode]);

  useEffect(() => {
    if (dragMode.type === "idle" || dragMode.type === "editing-text") return;
    const cancel = () => {
      gesture?.end(owner, false);
      setDragMode({ type: "idle" });
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancel();
    };
    const apply = (e: MouseEvent, final: boolean) => {
      if (isElementLocked(dragMode.elementId) || !containerRef.current) return cancel();
      const { vx, vy } = toVideo(e.clientX, e.clientY);
      const dx = vx - dragMode.startVX;
      const dy = vy - dragMode.startVY;
      if (Math.abs(dx * scale) < 1 && Math.abs(dy * scale) < 1) {
        if (final) cancel();
        else gesture?.end(owner, false);
        return;
      }
      const patch = dragMode.type === "dragging-move"
        ? { x: dragMode.originX + dx, y: dragMode.originY + dy }
        : applyResizeDelta(
            dragMode.handle,
            { x: dragMode.originX, y: dragMode.originY, w: dragMode.originW, h: dragMode.originH },
            { dx, dy },
            20,
            state.config.elements.some(el => el.id === dragMode.elementId && (el.type === "video" || el.type === "image")),
          );
      const update = () => dispatch({ type: "UPDATE_ELEMENT", elementId: dragMode.elementId, atFrame: currentFrame, patch });
      if (gesture) gesture.preview(owner, update);
      else if (final) update();
      if (final) {
        gesture?.end(owner, true);
        setDragMode({ type: "idle" });
      }
    };
    const onMove = (e: MouseEvent) => apply(e, false);
    const onUp = (e: MouseEvent) => apply(e, true);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", onEscape);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", onEscape);
    };
  }, [dragMode, toVideo, dispatch, state.config.elements, isElementLocked, currentFrame, scale, gesture, owner]);

  // ── Consume pendingTextEdit (set by Toolbar "Add Text") ────────────────────

  useEffect(() => {
    if (!state.pendingTextEdit) return;
    const el = state.config.elements.find((e) => e.id === state.pendingTextEdit);
    // The document write is immediate, but its store projection arrives on
    // the next frame. Consume the request only after that element is visible.
    if (!el) return;
    if (el?.type === "text" && !isElementLocked(el.id)) {
      setDragMode({ type: "editing-text", elementId: el.id });
      setEditingContent(el.content);
    }
    dispatch({ type: "CLEAR_TEXT_EDIT" });
  }, [state.pendingTextEdit, state.config.elements, dispatch, isElementLocked]);

  // ── Event handlers ─────────────────────────────────────────────────────────

  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const { vx, vy } = toVideo(e.clientX, e.clientY);
    const hit = hitTestElements(vx, vy, visualElements, currentFrame, state.config.tracks);

    if (!hit) {
      dispatch({ type: "SELECT_ELEMENT", elementId: null });
      return;
    }

    if (e.shiftKey || e.metaKey || e.ctrlKey) {
      dispatch({ type: "SELECT_ELEMENT", elementId: hit.id, additive: true });
      return;
    }
    dispatch({ type: "SELECT_ELEMENT", elementId: hit.id });
    setDragMode({
      type: "dragging-move",
      elementId: hit.id,
      startVX: vx,
      startVY: vy,
      originX: hit.x,
      originY: hit.y,
    });
    e.preventDefault();
  };

  const handleDoubleClick = (e: React.MouseEvent) => {
    const { vx, vy } = toVideo(e.clientX, e.clientY);
    const hit = hitTestElements(vx, vy, visualElements, currentFrame, state.config.tracks);
    if (hit?.type === "text") {
      setDragMode({ type: "editing-text", elementId: hit.id });
      setEditingContent(hit.content);
    }
  };

  const handleHandleMouseDown = (e: React.MouseEvent, handle: HandleId) => {
    if (!state.selectedElementId) return;
    const el = visualElements.find((el) => el.id === state.selectedElementId);
    if (!el || isElementLocked(el.id)) return;
    const { vx, vy } = toVideo(e.clientX, e.clientY);
    setDragMode({
      type: "dragging-resize",
      elementId: el.id,
      handle,
      startVX: vx,
      startVY: vy,
      originX: el.x,
      originY: el.y,
      originW: el.width,
      originH: el.height,
    });
    e.preventDefault();
  };

  const commitTextEdit = () => {
    if (dragMode.type !== "editing-text") return;
    if (isElementLocked(dragMode.elementId)) {
      setDragMode({ type: "idle" });
      return;
    }
    if (state.config.elements.some(el => el.id===dragMode.elementId && el.type==="text" && el.content!==editingContent)) {
      dispatch({type:"UPDATE_ELEMENT", elementId:dragMode.elementId, patch:{content:editingContent}});
    }
    setDragMode({ type: "idle" });
  };

  // Cancel any in-flight drag/text-edit when playback starts, so the window
  // mousemove/mouseup listeners registered by the drag effect are cleaned up
  // immediately (setting dragMode to idle triggers their effect cleanup).
  useEffect(() => {
    if (dragMode.type !== "idle" && (state.isPlaying || isElementLocked(dragMode.elementId))) {
      setDragMode({ type: "idle" });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.isPlaying, dragMode, isElementLocked]);

  // ── Render ─────────────────────────────────────────────────────────────────

  // During playback: fully transparent, no interaction
  if (state.isPlaying) {
    return <div style={{ position: "absolute", inset: 0, pointerEvents: "none" }} />;
  }

  const selectedEl = state.selectedElementId
    ? visualElements.find((el) => el.id === state.selectedElementId)
    : null;

  if (state.cropEditingId && selectedEl?.id === state.cropEditingId && (selectedEl.type === "image" || selectedEl.type === "video") && !isElementLocked(selectedEl.id)) {
    return <SourceCropOverlay element={selectedEl} scale={scale} offsetX={offsetX} offsetY={offsetY} currentFrame={currentFrame} />;
  }

  const isSelectedVisible =
    selectedEl !== null &&
    selectedEl !== undefined &&
    !isElementLocked(selectedEl.id) &&
    currentFrame >= selectedEl.from &&
    currentFrame < selectedEl.from + selectedEl.duration;

  // Geometry comes from the same temporary projection as the inspector.
  const displayRect = selectedEl
    ? { x: selectedEl.x, y: selectedEl.y, width: selectedEl.width, height: selectedEl.height }
    : null;

  const textEditorEl =
    dragMode.type === "editing-text"
      ? (visualElements.find((el) => el.id === dragMode.elementId) as
          | TextElement
          | undefined)
      : undefined;

  return (
    <div
      ref={containerRef}
      style={{ position: "absolute", inset: 0, pointerEvents: "all" }}
      onMouseDown={handleMouseDown}
      onDoubleClick={handleDoubleClick}
    >
      <SourceCutReference />
      {/* SVG selection box + handles */}
      {isSelectedVisible && displayRect && dragMode.type !== "editing-text" && (
        <SelectionBox
          rect={displayRect}
          scale={scale}
          offsetX={offsetX}
          offsetY={offsetY}
          onHandleMouseDown={handleHandleMouseDown}
        />
      )}

      {/* Inline text editor */}
      {textEditorEl && (
        <TextEditor
          element={textEditorEl}
          scale={scale}
          offsetX={offsetX}
          offsetY={offsetY}
          content={editingContent}
          onChange={setEditingContent}
          onCommit={commitTextEdit}
          onCancel={() => setDragMode({ type: "idle" })}
        />
      )}
    </div>
  );
}
