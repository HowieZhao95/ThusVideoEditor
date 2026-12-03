"use client";

import { memo, useState, useRef, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { Lock, Volume2, VolumeX, Pencil, Scissors, Copy, Trash2, Ungroup } from "lucide-react";
import { useScopedI18n as _useScopedI18n } from "./i18n";
import { useEditorState, useIsCanvasBacked } from "./hooks/useEditorState";
import { insertElementBefore, rippleDeleteElement } from "./lib/timeline-document-edits";
import { subscribePlaybackClock } from "./hooks/usePlaybackClock";
import { TimelineTransitionMenu } from "./timeline-transition-menu";
import { TimelineMarkerControls, TimelineMarkers } from "./timeline-markers";
import { ClipThumbnails } from "./ClipThumbnails";
import { AudioWaveformViz } from "./AudioWaveformViz";

const useScopedI18n = _useScopedI18n as (scope: string) => (key: string, params?: Record<string, unknown>) => string;
import { useTimeline } from "./hooks/useTimeline";
import {
  ELEMENT_TYPE_COLORS,
  AUDIO_TRACK_COLOR,
  GROUP_CLIP_COLOR,
  DEFAULT_TRACKS,
  TRACK_HEIGHT,
  RULER_HEIGHT,
  buildElementToGroupMap,
  type Track,
} from "./types";

// ---------------------------------------------------------------------------
// Ruler
// ---------------------------------------------------------------------------

function TimeRuler({
  totalFrames,
  fps,
  zoomLevel,
  totalWidth,
  visibleStart,
  visibleEnd,
}: {
  visibleStart: number;
  visibleEnd: number;
  totalFrames: number;
  fps: number;
  zoomLevel: number;
  totalWidth: number;
}) {
  const marks: React.ReactNode[] = [];
  const pixelsPerSecond = fps * zoomLevel;
  const markInterval =
    pixelsPerSecond < 40 ? 5 : pixelsPerSecond < 100 ? 2 : 1;

  const firstSecond = Math.max(0, Math.floor(visibleStart / (fps * zoomLevel) / markInterval) * markInterval);
  const lastSecond = Math.min(totalFrames / fps, visibleEnd / (fps * zoomLevel));
  for (let sec = firstSecond; sec <= lastSecond; sec += markInterval) {
    const x = sec * fps * zoomLevel;
    marks.push(
      <div key={sec} className="absolute top-0 h-full" style={{ left: x }}>
        <div className="w-px h-2.5 bg-border" />
        <span className="absolute top-2.5 -translate-x-1/2 text-[9px] text-muted-foreground/60 font-mono tabular-nums whitespace-nowrap select-none">
          {sec}s
        </span>
      </div>,
    );
  }

  return (
    <div
      className="sticky top-0 z-10 h-5 border-b border-border/70 bg-card"
      style={{ width: totalWidth }}
    >
      {marks}
    </div>
  );
}

const MemoTimeRuler = memo(TimeRuler);
const MemoClipThumbnails = memo(ClipThumbnails);
const MemoAudioWaveformViz = memo(AudioWaveformViz);
const VIEWPORT_OVERSCAN_PX = 600;

// ---------------------------------------------------------------------------
// Track Label (with inline rename on double-click)
// ---------------------------------------------------------------------------

function TrackLabel({
  track,
  dispatch,
}: {
  track: Track;
  dispatch: ReturnType<typeof useEditorState>["dispatch"];
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(track.name);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isEditing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [isEditing]);

  const commit = useCallback(() => {
    const trimmed = draft.trim();
    if (trimmed && trimmed !== track.name) {
      dispatch({ type: "UPDATE_TRACK", trackId: track.id, patch: { name: trimmed } });
    }
    setIsEditing(false);
  }, [draft, track.name, track.id, dispatch]);

  return (
    <div className="relative flex items-center gap-1.5 shrink-0 px-2 text-sm text-muted-foreground border-b border-border/60 group/label" style={{ height: TRACK_HEIGHT }}>
      <div
        className="w-2.5 h-2.5 rounded-full shrink-0"
        style={{
          backgroundColor:
            track.type === "audio" ? AUDIO_TRACK_COLOR : "#6366f1",
        }}
      />
      {isEditing ? (
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") { setDraft(track.name); setIsEditing(false); }
            e.stopPropagation();
          }}
          className="flex-1 min-w-0 bg-accent rounded px-1 text-[13px] font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        />
      ) : (
        <span
          className="flex-1 truncate text-[13px] font-medium cursor-default"
          onDoubleClick={() => { setDraft(track.name); setIsEditing(true); }}
        >
          {track.name}
        </span>
      )}
      {/* Lock icon (always visible) */}
      {track.locked && <Lock className="h-4 w-4 text-muted-foreground/70" />}
      {/* Hover action buttons — absolute overlay with bg so they don't cover text when hidden */}
      <div className="absolute inset-0 flex items-center justify-end gap-0.5 px-1 bg-white/90 dark:bg-background/90 opacity-0 group-hover/label:opacity-100 transition-opacity pointer-events-none group-hover/label:pointer-events-auto">
        {/* Pencil */}
        {!isEditing && (
          <button
            type="button"
            onClick={() => { setDraft(track.name); setIsEditing(true); }}
            className="p-1.5 rounded hover:bg-accent"
          >
            <Pencil className="h-4 w-4 text-muted-foreground hover:text-foreground dark:hover:text-white/80" />
          </button>
        )}
        {/* Mute toggle */}
        <button
          type="button"
          onClick={() =>
            dispatch({
              type: "UPDATE_TRACK",
              trackId: track.id,
              patch: { muted: !track.muted },
            })
          }
          className="p-1.5 rounded hover:bg-accent"
        >
          {track.muted ? (
            <VolumeX className="h-4 w-4 text-red-400/80" />
          ) : (
            <Volume2 className="h-4 w-4 text-muted-foreground hover:text-foreground dark:hover:text-white/80" />
          )}
        </button>
        {/* Delete track */}
        <button
          type="button"
          onClick={() => dispatch({ type: "DELETE_TRACK", trackId: track.id })}
          className="p-1.5 rounded hover:bg-accent"
        >
          <Trash2 className="h-4 w-4 text-muted-foreground hover:text-red-400/80" />
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Playhead (imperative follow during playback)
// ---------------------------------------------------------------------------

function Playhead({
  playheadPx,
  zoomLevel,
  playing,
  height,
}: {
  playheadPx: number;
  zoomLevel: number;
  playing: boolean;
  height: number;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!playing) return;
    const elm = ref.current;
    if (!elm) return;
    return subscribePlaybackClock((frame) => {
      elm.style.left = `${frame * zoomLevel}px`;
    });
  }, [playing, zoomLevel]);

  return (
    <div
      ref={ref}
      className="absolute top-0 w-px bg-red-500 z-20 pointer-events-none"
      style={{ left: playheadPx, height }}
    >
      <div className="absolute -top-0.5 left-1/2 -translate-x-1/2 w-2.5 h-2.5 bg-red-500 rounded-sm rotate-45 shadow-[0_0_8px_rgba(239,68,68,0.4)]" />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Timeline
// ---------------------------------------------------------------------------

export function Timeline() {
  const { state, dispatch } = useEditorState();
  const canvasBacked = useIsCanvasBacked();
  const t = useScopedI18n("editor");
  const {
    contentRef,
    totalFrames,
    totalWidth,
    frameToPx,
    handleScrubStart,
    handleWheel,
    isScrubbing,
    isDragging,
    insertionFrame,
    dragPreview,
    startDrag,
  } = useTimeline();

  const { config, currentFrame } = state;
  const [viewport, setViewport] = useState({ left: 0, width: 0 });
  useEffect(() => {
    const element = contentRef.current;
    if (!element) return;
    const measure = () => setViewport((old) => {
      const width = element.clientWidth || Number.POSITIVE_INFINITY;
      const left = element.scrollLeft;
      return old.width === width && old.left === left ? old : { width, left };
    });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [contentRef]);
  const visibleStart = Math.max(0, viewport.left - VIEWPORT_OVERSCAN_PX);
  const visibleEnd = viewport.left + viewport.width + VIEWPORT_OVERSCAN_PX;
  const inViewport = (from: number, duration: number) => (from + duration) * state.zoomLevel >= visibleStart && from * state.zoomLevel <= visibleEnd;
  const playheadPx = frameToPx(currentFrame);
  // Keep the left label column vertically in sync with the lane scroll.
  const labelsInnerRef = useRef<HTMLDivElement>(null);
  const handleContentScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const inner = labelsInnerRef.current;
    if (inner) inner.style.transform = `translateY(${-e.currentTarget.scrollTop}px)`;
    const element = e.currentTarget;
    setViewport((old) => old.left === element.scrollLeft && old.width === element.clientWidth ? old : { left: element.scrollLeft, width: element.clientWidth || Number.POSITIVE_INFINITY });
  };
  const tracks: Track[] = config.tracks ?? [...DEFAULT_TRACKS];

  // Build group map for filtering
  const groupedElementIds = buildElementToGroupMap(config.groups);

  // Context menu state
  const [contextMenu, setContextMenu] = useState<{
    x: number; y: number; clipId: string; clipKind: "element" | "group" | "audio";
  } | null>(null);

  // Close context menu on outside click
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [contextMenu]);

  // Group ungrouped elements by trackId (skip grouped ones)
  const elementsByTrack = new Map<string, typeof config.elements>();
  for (const el of config.elements) {
    if (groupedElementIds.has(el.id)) continue;
    const tid = dragPreview?.id === el.id ? dragPreview.trackId : (el.trackId ?? "V1");
    const arr = elementsByTrack.get(tid) ?? [];
    arr.push(el);
    elementsByTrack.set(tid, arr);
  }

  // Group clips by trackId
  type GroupInfoType = NonNullable<typeof config.groups>[number];
  const groupsByTrack = new Map<string, GroupInfoType[]>();
  for (const g of config.groups ?? []) {
    const tid = g.trackId ?? "V1";
    const arr = groupsByTrack.get(tid) ?? [];
    arr.push(g);
    groupsByTrack.set(tid, arr);
  }

  // Group audio clips by trackId
  const audioByTrack = new Map<string, NonNullable<typeof config.audioTracks>>();
  for (const at of config.audioTracks ?? []) {
    const tid = dragPreview?.id === at.id ? dragPreview.trackId : (at.trackId ?? "A1");
    const arr = audioByTrack.get(tid) ?? [];
    arr.push(at);
    audioByTrack.set(tid, arr);
  }

  return (
    <div className="flex flex-col h-full bg-card/80 backdrop-blur-xl">
      <div className="flex flex-1 min-h-0">
        {/* Label column — horizontally fixed, vertically synced with the lanes */}
        <div className="w-32 shrink-0 border-r border-border/70 flex flex-col overflow-hidden">
          {/* Ruler header placeholder (stays aligned with the sticky ruler) */}
          <div className="h-5 shrink-0 border-b border-border/70">{!canvasBacked && <TimelineMarkerControls />}</div>
          <div className="flex-1 overflow-hidden">
            <div ref={labelsInnerRef} className="will-change-transform">
              {tracks.map((track) => (
                <TrackLabel key={track.id} track={track} dispatch={dispatch} />
              ))}
            </div>
          </div>
        </div>

        {/* Scrollable content area */}
        <div
          ref={contentRef}
          className="flex-1 overflow-x-auto overflow-y-auto relative select-none"
          onScroll={handleContentScroll}
          onWheel={handleWheel}
          onMouseDown={handleScrubStart}
          style={{ cursor: isScrubbing || isDragging ? "grabbing" : "crosshair" }}
        >
          <div
            className="relative"
            style={{
              width: totalWidth,
              minHeight: RULER_HEIGHT + tracks.length * TRACK_HEIGHT,
            }}
          >
            {/* Ruler */}
            <MemoTimeRuler
              visibleStart={visibleStart}
              visibleEnd={visibleEnd}
              totalFrames={totalFrames}
              fps={config.fps}
              zoomLevel={state.zoomLevel}
              totalWidth={totalWidth}
            />

            {!canvasBacked && <TimelineMarkers visibleStart={visibleStart} visibleEnd={visibleEnd} dragPreview={dragPreview} />}
            {insertionFrame !== null && <div role="separator" aria-label={t("timeline.insertHere")} className="pointer-events-none absolute top-0 z-30 w-0.5 bg-primary" style={{ left: insertionFrame * state.zoomLevel, height: RULER_HEIGHT + tracks.length * TRACK_HEIGHT }} />}

            {/* Render clips per track */}
            {tracks.map((track, trackIndex) => {
              const top = RULER_HEIGHT + trackIndex * TRACK_HEIGHT;

              // Get clips for this track
              const isAudioTrack = track.type === "audio";
              const videoClips = elementsByTrack.get(track.id) ?? [];
              const groupClips = groupsByTrack.get(track.id) ?? [];
              const audioClips = audioByTrack.get(track.id) ?? [];

              return (
                <div key={track.id}>
                  {/* Track row separator */}
                  <div
                    className="absolute left-0 right-0 border-b border-border/60"
                    style={{ top: top + TRACK_HEIGHT, height: 0 }}
                  />

                  {/* Video element clips */}
                  {!isAudioTrack &&
                    videoClips.filter((el) => inViewport(dragPreview?.id === el.id ? dragPreview.from : el.from, el.duration)).map((el) => {
                      const left = (dragPreview?.id === el.id ? dragPreview.from : el.from) * state.zoomLevel;
                      const width = el.duration * state.zoomLevel;
                      const clipW = Math.max(4, width);
                      const clipH = TRACK_HEIGHT - 8;
                      const isSelected = state.selectedElementId === el.id;
                      const color =
                        ELEMENT_TYPE_COLORS[
                          el.type as keyof typeof ELEMENT_TYPE_COLORS
                        ] ?? "#6366f1";
                      const hasMedia = el.type === "video" || el.type === "image";
                      // Whether this video clip carries embedded audio worth visualising
                      const hasEmbeddedAudio =
                        el.type === "video" &&
                        "src" in el &&
                        !!(el as { src?: string }).src &&
                        ((el as { volume?: number }).volume ?? 1) > 0;
                      // Split clip height: filmstrip on top, waveform strip at bottom
                      const WAVEFORM_STRIP_H = hasEmbeddedAudio ? 18 : 0;
                      const filmstripH = clipH - WAVEFORM_STRIP_H;

                      return (
                        <div
                          key={el.id}
                          className={`group absolute rounded-[4px] cursor-grab active:cursor-grabbing overflow-hidden ${
                            isSelected ? "ring-2 ring-primary/90 shadow-[0_0_10px_rgba(0,0,0,0.4)]" : "hover:brightness-110"
                          } ${track.locked ? "pointer-events-none opacity-50" : ""}`}
                          style={{
                            top: top + 4,
                            left,
                            width: clipW,
                            height: clipH,
                            background: hasMedia
                              ? "#0c0c14"
                              : `linear-gradient(to right, ${color}cc, ${color}99)`,
                            border: hasMedia
                              ? `1px solid rgba(255,255,255,0.12)`
                              : `1px solid ${color}33`,
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            dispatch({
                              type: "SELECT_ELEMENT",
                              elementId: el.id,
                            });
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            dispatch({ type: "SELECT_ELEMENT", elementId: el.id });
                            setContextMenu({ x: e.clientX, y: e.clientY, clipId: el.id, clipKind: "element" });
                          }}
                          onMouseDown={(e) => {
                            if (e.button !== 0 || track.locked) return;
                            e.stopPropagation();
                            startDrag(
                              "move",
                              el.id,
                              "element",
                              e.clientX,
                              e.clientY,
                              track.id,
                              trackIndex,
                            );
                          }}
                        >
                          {/* ── Thumbnail / filmstrip layer (video + image) ── */}
                          {hasMedia && (
                            <div
                              className="absolute inset-x-0 top-0 overflow-hidden"
                              style={{ height: filmstripH }}
                            >
                              <MemoClipThumbnails
                                elementType={el.type as "video" | "image"}
                                src={"src" in el ? (el as { src: string }).src : ""}
                                clipWidth={clipW}
                                clipHeight={filmstripH}
                                fps={config.fps}
                                trimStart={"trimStart" in el ? (el as { trimStart?: number }).trimStart : 0}
                                durationFrames={el.duration}
                              />
                            </div>
                          )}

                          {/* ── Embedded audio waveform strip (video clips only) ── */}
                          {hasEmbeddedAudio && (
                            <div
                              className="absolute inset-x-0 bottom-0 overflow-hidden"
                              style={{
                                height: WAVEFORM_STRIP_H,
                                background: "rgba(0,0,0,0.45)",
                                borderTop: "1px solid rgba(255,255,255,0.06)",
                              }}
                            >
                              <MemoAudioWaveformViz
                                src={(el as { src: string }).src}
                                clipId={el.id}
                                color="#5eead4"
                              />
                            </div>
                          )}

                          {/* Enter animation gradient marker */}
                          {el.enter && el.enter.type !== "none" && el.enter.duration > 0 && (
                            <div
                              className="absolute left-0 top-0 bottom-0 rounded-l-[4px] pointer-events-none"
                              style={{
                                width: Math.max(3, el.enter.duration * state.zoomLevel),
                                background: `linear-gradient(to right, ${color}20, ${color}80)`,
                                borderRight: `1px dashed ${color}60`,
                              }}
                              title={`Enter: ${el.enter.type} (${el.enter.duration}f)`}
                            />
                          )}
                          {/* Exit animation gradient marker */}
                          {el.exit && el.exit.type !== "none" && el.exit.duration > 0 && (
                            <div
                              className="absolute right-0 top-0 bottom-0 rounded-r-[4px] pointer-events-none"
                              style={{
                                width: Math.max(3, el.exit.duration * state.zoomLevel),
                                background: `linear-gradient(to left, ${color}20, ${color}80)`,
                                borderLeft: `1px dashed ${color}60`,
                              }}
                              title={`Exit: ${el.exit.type} (${el.exit.duration}f)`}
                            />
                          )}
                          {/* Transition diamond marker */}
                          {el.transition && el.transition.type !== "none" && (
                            <div
                              className="absolute top-0 bottom-0 left-0 flex items-center pointer-events-none"
                              style={{
                                width: Math.max(6, el.transition.duration * state.zoomLevel),
                              }}
                              title={`Transition: ${el.transition.type} (${el.transition.duration}f)`}
                            >
                              <div
                                className="absolute inset-0 opacity-40"
                                style={{
                                  background: `repeating-linear-gradient(135deg, transparent, transparent 2px, rgba(255,255,255,0.15) 2px, rgba(255,255,255,0.15) 4px)`,
                                }}
                              />
                              <div className="absolute left-0 top-1/2 -translate-y-1/2 -translate-x-1/2 w-2 h-2 bg-white/70 rotate-45 rounded-[1px] shadow-sm" />
                            </div>
                          )}
                          {/* Split preview line */}
                          {isSelected && currentFrame > el.from && currentFrame < el.from + el.duration && (
                            <div
                              className="absolute top-0 bottom-0 w-px pointer-events-none"
                              style={{
                                left: (currentFrame - el.from) * state.zoomLevel,
                                borderLeft: "1px dashed rgba(255,255,255,0.5)",
                              }}
                            />
                          )}
                          {/* Clip name — dark pill for readability over thumbnails */}
                          <span
                            className="absolute top-1 left-1 px-1.5 py-0.5 rounded text-[10px] font-medium text-white/80 truncate max-w-[80%] pointer-events-none"
                            style={{
                              background: hasMedia ? "rgba(0,0,0,0.55)" : "transparent",
                              backdropFilter: hasMedia ? "blur(4px)" : "none",
                            }}
                          >
                            {el.name}
                          </span>
                          {/* Component type badge — shows componentId */}
                          {el.type === "component" && (
                            <span
                              className="absolute bottom-1 left-1 px-1 py-px rounded text-[9px] font-mono pointer-events-none truncate max-w-[90%]"
                              style={{
                                background: "rgba(6,182,212,0.18)",
                                color: "#67e8f9",
                                border: "1px solid rgba(6,182,212,0.3)",
                              }}
                            >
                              {"componentId" in el ? String((el as { componentId: string }).componentId) : ""}
                            </span>
                          )}
                          {/* Left resize handle */}
                          {!track.locked && (
                            <div
                              className="absolute top-0 bottom-0 left-0.5 w-1.5 rounded-full opacity-0 group-hover:opacity-100 bg-white/60 cursor-col-resize transition-opacity duration-150"
                              onMouseDown={(e) => {
                                e.stopPropagation();
                                startDrag(
                                  "resize-left",
                                  el.id,
                                  "element",
                                  e.clientX,
                                  e.clientY,
                                  track.id,
                                  trackIndex,
                                );
                              }}
                            />
                          )}
                          {/* Right resize handle */}
                          {!track.locked && (
                            <div
                              className="absolute top-0 bottom-0 right-0.5 w-1.5 rounded-full opacity-0 group-hover:opacity-100 bg-white/60 cursor-col-resize transition-opacity duration-150"
                              onMouseDown={(e) => {
                                e.stopPropagation();
                                startDrag(
                                  "resize-right",
                                  el.id,
                                  "element",
                                  e.clientX,
                                  e.clientY,
                                  track.id,
                                  trackIndex,
                                );
                              }}
                            />
                          )}
                        </div>
                      );
                    })}

                  {!isAudioTrack && !canvasBacked && [...videoClips].sort((a, b) => a.from - b.from).map((after, index, sorted) => {
                    const before = sorted[index - 1];
                    if (!before || Math.abs(before.from + before.duration - after.from) >= 1 || !inViewport(after.from, 0)) return null;
                    return <TimelineTransitionMenu key={`transition-${after.id}`} before={before} after={after} top={top} zoom={state.zoomLevel} locked={track.locked} />;
                  })}

                  {/* Group clips (purple) */}
                  {!isAudioTrack &&
                    groupClips.filter((g) => inViewport(g.from, g.duration)).map((g) => {
                      const left = g.from * state.zoomLevel;
                      const width = g.duration * state.zoomLevel;
                      const isSelected = state.selectedGroupId === g.id;

                      return (
                        <div
                          key={g.id}
                          className={`group absolute rounded-[4px] cursor-grab active:cursor-grabbing hover:brightness-110 ${
                            isSelected ? "ring-2 ring-primary/90 shadow-[0_0_8px_rgba(0,0,0,0.15)] dark:shadow-[0_0_8px_rgba(255,255,255,0.3)]" : ""
                          } ${track.locked ? "pointer-events-none opacity-50" : ""}`}
                          style={{
                            top: top + 4,
                            left,
                            width: Math.max(4, width),
                            height: TRACK_HEIGHT - 8,
                            background: `linear-gradient(to right, ${GROUP_CLIP_COLOR}cc, ${GROUP_CLIP_COLOR}99)`,
                            border: `1px solid ${GROUP_CLIP_COLOR}33`,
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            dispatch({ type: "SELECT_GROUP", groupId: g.id });
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            dispatch({ type: "SELECT_GROUP", groupId: g.id });
                            setContextMenu({ x: e.clientX, y: e.clientY, clipId: g.id, clipKind: "group" });
                          }}
                          onMouseDown={(e) => {
                            if (e.button !== 0 || track.locked) return;
                            e.stopPropagation();
                            startDrag("move", g.id, "group", e.clientX, e.clientY, track.id, trackIndex);
                          }}
                        >
                          {/* Enter animation marker */}
                          {g.enter && g.enter.type !== "none" && g.enter.duration > 0 && (
                            <div
                              className="absolute left-0 top-0 bottom-0 rounded-l-[4px] pointer-events-none"
                              style={{
                                width: Math.max(3, g.enter.duration * state.zoomLevel),
                                background: `linear-gradient(to right, ${GROUP_CLIP_COLOR}20, ${GROUP_CLIP_COLOR}80)`,
                                borderRight: `1px dashed ${GROUP_CLIP_COLOR}60`,
                              }}
                            />
                          )}
                          {/* Exit animation marker */}
                          {g.exit && g.exit.type !== "none" && g.exit.duration > 0 && (
                            <div
                              className="absolute right-0 top-0 bottom-0 rounded-r-[4px] pointer-events-none"
                              style={{
                                width: Math.max(3, g.exit.duration * state.zoomLevel),
                                background: `linear-gradient(to left, ${GROUP_CLIP_COLOR}20, ${GROUP_CLIP_COLOR}80)`,
                                borderLeft: `1px dashed ${GROUP_CLIP_COLOR}60`,
                              }}
                            />
                          )}
                          {/* Split preview line */}
                          {isSelected && currentFrame > g.from && currentFrame < g.from + g.duration && (
                            <div
                              className="absolute top-0 bottom-0 w-px pointer-events-none"
                              style={{
                                left: (currentFrame - g.from) * state.zoomLevel,
                                borderLeft: "1px dashed rgba(255,255,255,0.5)",
                              }}
                            />
                          )}
                          {/* Group name + child count badge */}
                          <span className="absolute inset-0 px-1.5 flex items-center gap-1 text-[11px] text-white/70 truncate pointer-events-none">
                            {g.name}
                            <span className="inline-flex items-center justify-center h-3.5 min-w-[14px] px-0.5 rounded-full bg-accent text-[9px] text-muted-foreground font-medium">
                              {g.childIds.length}
                            </span>
                          </span>
                          {/* Left resize handle */}
                          {!track.locked && (
                            <div
                              className="absolute top-0 bottom-0 left-0.5 w-1.5 rounded-full opacity-0 group-hover:opacity-100 bg-white/60 cursor-col-resize transition-opacity duration-150"
                              onMouseDown={(e) => {
                                e.stopPropagation();
                                startDrag("resize-left", g.id, "group", e.clientX, e.clientY, track.id, trackIndex);
                              }}
                            />
                          )}
                          {/* Right resize handle */}
                          {!track.locked && (
                            <div
                              className="absolute top-0 bottom-0 right-0.5 w-1.5 rounded-full opacity-0 group-hover:opacity-100 bg-white/60 cursor-col-resize transition-opacity duration-150"
                              onMouseDown={(e) => {
                                e.stopPropagation();
                                startDrag("resize-right", g.id, "group", e.clientX, e.clientY, track.id, trackIndex);
                              }}
                            />
                          )}
                        </div>
                      );
                    })}

                  {/* Audio clips */}
                  {isAudioTrack &&
                    audioClips.filter((at) => inViewport(dragPreview?.id === at.id ? dragPreview.from : at.from, at.duration)).map((at) => {
                      const left = (dragPreview?.id === at.id ? dragPreview.from : at.from) * state.zoomLevel;
                      const width = at.duration * state.zoomLevel;
                      const clipW = Math.max(4, width);
                      const clipH = TRACK_HEIGHT - 8;
                      const isSelected = state.selectedAudioTrackId === at.id;
                      const fadeInRatio = at.fadeIn > 0 ? at.fadeIn / at.duration : 0;
                      const fadeOutRatio = at.fadeOut > 0 ? at.fadeOut / at.duration : 0;

                      return (
                        <div
                          key={at.id}
                          className={`group absolute rounded-[4px] cursor-grab active:cursor-grabbing overflow-hidden ${
                            isSelected ? "ring-2 ring-primary/90 shadow-[0_0_10px_rgba(0,0,0,0.4)]" : "hover:brightness-110"
                          } ${track.locked ? "pointer-events-none opacity-50" : ""}`}
                          style={{
                            top: top + 4,
                            left,
                            width: clipW,
                            height: clipH,
                            background: "rgba(18,12,40,0.95)",
                            border: `1px solid ${AUDIO_TRACK_COLOR}40`,
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            dispatch({
                              type: "SELECT_AUDIO_TRACK",
                              trackId: at.id,
                            });
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            dispatch({ type: "SELECT_AUDIO_TRACK", trackId: at.id });
                            setContextMenu({ x: e.clientX, y: e.clientY, clipId: at.id, clipKind: "audio" });
                          }}
                          onMouseDown={(e) => {
                            if (e.button !== 0 || track.locked) return;
                            e.stopPropagation();
                            startDrag(
                              "move",
                              at.id,
                              "audio",
                              e.clientX,
                              e.clientY,
                              track.id,
                              trackIndex,
                            );
                          }}
                        >
                          {/* ── Waveform layer ── */}
                          <MemoAudioWaveformViz
                            src={at.src}
                            clipId={at.id}
                            color={AUDIO_TRACK_COLOR}
                            fadeInRatio={fadeInRatio}
                            fadeOutRatio={fadeOutRatio}
                          />

                          {/* Clip name pill */}
                          <span
                            className="absolute top-1 left-1 px-1.5 py-0.5 rounded text-[10px] font-medium text-white/80 truncate max-w-[80%] pointer-events-none"
                            style={{ background: "rgba(0,0,0,0.5)", backdropFilter: "blur(4px)" }}
                          >
                            {at.name}
                          </span>
                          {/* Left resize handle */}
                          {!track.locked && (
                            <div
                              className="absolute top-0 bottom-0 left-0.5 w-1.5 rounded-full opacity-0 group-hover:opacity-100 bg-white/60 cursor-col-resize transition-opacity duration-150"
                              onMouseDown={(e) => {
                                e.stopPropagation();
                                startDrag(
                                  "resize-left",
                                  at.id,
                                  "audio",
                                  e.clientX,
                                  e.clientY,
                                  track.id,
                                  trackIndex,
                                );
                              }}
                            />
                          )}
                          {/* Right resize handle */}
                          {!track.locked && (
                            <div
                              className="absolute top-0 bottom-0 right-0.5 w-1.5 rounded-full opacity-0 group-hover:opacity-100 bg-white/60 cursor-col-resize transition-opacity duration-150"
                              onMouseDown={(e) => {
                                e.stopPropagation();
                                startDrag(
                                  "resize-right",
                                  at.id,
                                  "audio",
                                  e.clientX,
                                  e.clientY,
                                  track.id,
                                  trackIndex,
                                );
                              }}
                            />
                          )}
                        </div>
                      );
                    })}
                </div>
              );
            })}

            {/* Playhead — follows the transient playback clock imperatively
                while playing (no React re-render per frame), the React scrub
                position when paused. */}
            <Playhead
              playheadPx={playheadPx}
              zoomLevel={state.zoomLevel}
              playing={state.isPlaying}
              height={RULER_HEIGHT + tracks.length * TRACK_HEIGHT}
            />
          </div>
        </div>
      </div>

      {/* Context menu */}
      {contextMenu && createPortal((() => {
        if (contextMenu.clipKind === "group") {
          const g = (config.groups ?? []).find((g) => g.id === contextMenu.clipId);
          const canSplit = g ? currentFrame > g.from && currentFrame < g.from + g.duration : false;
          return (
            <div
              className="fixed z-50 min-w-[160px] rounded-lg border border-border bg-popover backdrop-blur-md shadow-xl py-1"
              style={{ left: contextMenu.x, top: contextMenu.y }}
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                disabled={!canSplit}
                className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-foreground/90 hover:bg-accent disabled:opacity-30 disabled:pointer-events-none"
                onClick={() => {
                  dispatch({ type: "SPLIT_GROUP", groupId: contextMenu.clipId, atFrame: currentFrame });
                  setContextMenu(null);
                }}
              >
                <Scissors className="h-3 w-3" />
                {t("timeline.splitGroup")}
              </button>
              <button
                type="button"
                className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-foreground/90 hover:bg-accent"
                onClick={() => {
                  dispatch({ type: "UNGROUP", groupId: contextMenu.clipId });
                  setContextMenu(null);
                }}
              >
                <Ungroup className="h-3 w-3" />
                {t("timeline.ungroup")}
              </button>
              <div className="my-1 border-t border-border" />
              <button
                type="button"
                className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-red-400/80 hover:bg-accent"
                onClick={() => {
                  // Delete all child elements + the group
                  if (g) {
                    for (const cid of g.childIds) {
                      dispatch({ type: "DELETE_ELEMENT", elementId: cid });
                    }
                  }
                  dispatch({ type: "UNGROUP", groupId: contextMenu.clipId });
                  setContextMenu(null);
                }}
              >
                <Trash2 className="h-3 w-3" />
                {t("timeline.delete")}
              </button>
            </div>
          );
        }

        if (contextMenu.clipKind === "audio") {
          const at = (config.audioTracks ?? []).find((a) => a.id === contextMenu.clipId);
          const canSplitAudio = at ? currentFrame > at.from && currentFrame < at.from + at.duration : false;
          return (
            <div
              className="fixed z-50 min-w-[160px] rounded-lg border border-border bg-popover backdrop-blur-md shadow-xl py-1"
              style={{ left: contextMenu.x, top: contextMenu.y }}
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                disabled={!canSplitAudio}
                className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-foreground/90 hover:bg-accent disabled:opacity-30 disabled:pointer-events-none"
                onClick={() => {
                  dispatch({ type: "SPLIT_AUDIO_TRACK", trackId: contextMenu.clipId, atFrame: currentFrame });
                  setContextMenu(null);
                }}
              >
                <Scissors className="h-3 w-3" />
                {t("timeline.splitAtPlayhead")}
                <span className="ml-auto text-[10px] text-muted-foreground/70">S</span>
              </button>
              <div className="my-1 border-t border-border" />
              <button
                type="button"
                className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-red-400/80 hover:bg-accent"
                onClick={() => {
                  dispatch({ type: "DELETE_AUDIO_TRACK", trackId: contextMenu.clipId });
                  setContextMenu(null);
                }}
              >
                <Trash2 className="h-3 w-3" />
                {t("timeline.delete")}
                <span className="ml-auto text-[10px] text-muted-foreground/70">{"\u232b"}</span>
              </button>
            </div>
          );
        }

        const el = config.elements.find((e) => e.id === contextMenu.clipId);
        const canSplit = el ? currentFrame > el.from && currentFrame < el.from + el.duration : false;
        const first = el && config.elements.filter((item) => (item.trackId ?? "V1") === (el.trackId ?? "V1")).sort((left, right) => left.from - right.from)[0];
        return (
          <div
            className="fixed z-50 min-w-[160px] rounded-lg border border-border bg-popover backdrop-blur-md shadow-xl py-1"
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              disabled={!canSplit}
              className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-foreground/90 hover:bg-accent disabled:opacity-30 disabled:pointer-events-none"
              onClick={() => {
                dispatch({ type: "SPLIT_ELEMENT", elementId: contextMenu.clipId, atFrame: currentFrame });
                setContextMenu(null);
              }}
            >
              <Scissors className="h-3 w-3" />
              {t("timeline.splitAtPlayhead")}
              <span className="ml-auto text-[10px] text-muted-foreground/70">S</span>
            </button>
            <button
              type="button"
              className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-foreground/90 hover:bg-accent"
              onClick={() => {
                dispatch({ type: "DUPLICATE_ELEMENT", elementId: contextMenu.clipId });
                setContextMenu(null);
              }}
            >
              <Copy className="h-3 w-3" />
              {t("timeline.duplicate")}
              <span className="ml-auto text-[10px] text-muted-foreground/70">{"\u2318"}D</span>
            </button>
            {!canvasBacked && el && (
              <>
                <button type="button" disabled={!rippleDeleteElement(config, el.id)} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-foreground/90 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30" onClick={() => { dispatch({ type: "RIPPLE_DELETE_ELEMENT", elementId: el.id }); setContextMenu(null); }}>
                  {t("timeline.rippleDelete")}
                </button>
                <button type="button" disabled={!first || !insertElementBefore(config, el.id, first.id)} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-foreground/90 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30" onClick={() => { if (first) dispatch({ type: "INSERT_ELEMENT_BEFORE", elementId: el.id, beforeId: first.id }); setContextMenu(null); }}>
                  {t("timeline.moveToStart")}
                </button>
              </>
            )}
            <div className="my-1 border-t border-border" />
            <button
              type="button"
              className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-red-400/80 hover:bg-accent"
              onClick={() => {
                dispatch({ type: "DELETE_ELEMENT", elementId: contextMenu.clipId });
                setContextMenu(null);
              }}
            >
              <Trash2 className="h-3 w-3" />
              {t("timeline.delete")}
              <span className="ml-auto text-[10px] text-muted-foreground/70">{"\u232b"}</span>
            </button>
          </div>
        );
      })(), document.body)}
    </div>
  );
}
