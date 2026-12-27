"use client";

import { useCallback, useRef, useState, useEffect, useMemo, type RefObject } from "react";
import { insertElementBefore } from "../lib/timeline-document-edits";
import { cachedSourceVideoDuration } from "../lib/source-frame-seek";
import { useIsCanvasBacked } from "./useEditorState";
import { markerFrame } from "../lib/video-markers";
import { useEditorState } from "./useEditorState";
import {
  calculateTotalFrames,
  hasOverlap,
  getSnapPoints,
  snapToPoint,
  buildElementToGroupMap,
  DEFAULT_TRACKS,
  TRACK_HEIGHT,
  RULER_HEIGHT,
  type VideoStudioConfig,
  type ClipLike,
} from "../types";

// Measure document lanes, not the transient drag preview. A clip dragged over a
// text lane must not resize the destination while the pointer is still moving.
function measureTimeline(config: VideoStudioConfig, adaptive: boolean) {
  const kinds = new Map<string, "text" | "shape" | "media">();
  if (adaptive) {
    const grouped = buildElementToGroupMap(config.groups);
    for (const element of config.elements) {
      if (grouped.has(element.id)) continue;
      const lane = element.trackId ?? "V1";
      const current = kinds.get(lane);
      if (current === "media") continue;
      if (element.type === "text") kinds.set(lane, "text");
      else if (element.type === "shape") kinds.set(lane, current ?? "shape");
      else kinds.set(lane, "media");
    }
    for (const group of config.groups ?? []) kinds.set(group.trackId ?? "V1", "media");
  }

  let totalHeight = RULER_HEIGHT;
  const rows = (config.tracks ?? DEFAULT_TRACKS).map(track => {
    const kind = track.type === "audio" ? "audio" : kinds.get(track.id) ?? "media";
    const height = kind === "text" || kind === "shape" ? 40 : TRACK_HEIGHT;
    const top = totalHeight;
    totalHeight += height;
    return { top, height, kind };
  });
  return { rows, totalHeight };
}

export interface UseTimelineReturn {
  layout: ReturnType<typeof measureTimeline>;
  contentRef: RefObject<HTMLDivElement | null>;
  totalFrames: number;
  totalWidth: number;
  frameToPx: (frame: number) => number;
  clientXToFrame: (clientX: number) => number;
  handleScrubStart: (e: React.MouseEvent) => void;
  handleWheel: (e: React.WheelEvent) => void;
  isScrubbing: boolean;
  isDragging: boolean;
  insertionFrame: number | null;
  dragPreview: { id: string; from: number; trackId: string } | null;
  startDrag: (
    type: "move" | "resize-left" | "resize-right",
    clipId: string,
    clipKind: "element" | "audio" | "group",
    initialX: number,
    initialY: number,
    trackId: string,
    trackIndex: number,
  ) => void;
}

export function useTimeline(adaptive = false): UseTimelineReturn {
  const { state, dispatch } = useEditorState();
  const layout = useMemo(() => measureTimeline(state.config, adaptive), [state.config, adaptive]);
  const canvasBacked = useIsCanvasBacked();
  const contentRef = useRef<HTMLDivElement>(null);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [insertionFrame, setInsertionFrame] = useState<number | null>(null);
  const [dragPreview, setDragPreview] = useState<{ id: string; from: number; trackId: string } | null>(null);
  const dragPreviewRef = useRef<{ id: string; from: number; trackId: string } | null>(null);
  const insertionRef = useRef<{ frame: number; elementId: string; beforeId: string | null } | null>(null);

  const dragRef = useRef<{
    type: "move" | "resize-left" | "resize-right";
    clipId: string;
    clipKind: "element" | "audio" | "group";
    startX: number;
    startY: number;
    startFrom: number;
    startDuration: number;
    startTrackId: string;
    startTrackIndex: number;
    startTrimStart?: number;
    sourcePlaybackRate: number;
  } | null>(null);

  const totalFrames = useMemo(() => calculateTotalFrames(state.config), [state.config]);
  const { zoomLevel } = state;
  const totalWidth = totalFrames * zoomLevel;

  const frameToPx = useCallback(
    (frame: number) => frame * zoomLevel,
    [zoomLevel],
  );

  const clientXToFrame = useCallback(
    (clientX: number) => {
      const el = contentRef.current;
      if (!el) return 0;
      const rect = el.getBoundingClientRect();
      const x = clientX - rect.left + el.scrollLeft;
      return Math.max(0, Math.min(totalFrames - 1, Math.round(x / zoomLevel)));
    },
    [zoomLevel, totalFrames],
  );

  // ---- Ruler scrub ----

  const handleScrubStart = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      // Single playback driver: scrubbing takes over from the playing Player.
      if (state.isPlaying) dispatch({ type: "SET_PLAYING", playing: false });
      const frame = clientXToFrame(e.clientX);
      dispatch({ type: "SET_FRAME", frame });
      setIsScrubbing(true);
    },
    [clientXToFrame, dispatch, state.isPlaying],
  );

  useEffect(() => {
    if (!isScrubbing) return;

    // Prevent text selection while scrubbing
    const prev = document.body.style.userSelect;
    document.body.style.userSelect = "none";

    const onMove = (e: MouseEvent) => {
      e.preventDefault();
      const frame = clientXToFrame(e.clientX);
      dispatch({ type: "SET_FRAME", frame });
    };
    const onUp = () => setIsScrubbing(false);

    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
    return () => {
      document.body.style.userSelect = prev;
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    };
  }, [isScrubbing, clientXToFrame, dispatch]);

  // ---- Zoom (Cmd+scroll) & horizontal scroll ----

  const handleWheel = useCallback(
    (e: React.WheelEvent) => {
      if (e.metaKey || e.ctrlKey) {
        e.preventDefault();
        const delta = e.deltaY > 0 ? -1 : 1;
        const newZoom = Math.max(1, Math.min(20, zoomLevel + delta));
        dispatch({ type: "SET_ZOOM", zoomLevel: newZoom });
      }
    },
    [zoomLevel, dispatch],
  );

  // ---- Build unified clip array for overlap/snap checks ----

  const buildClipArray = useCallback((): ClipLike[] => {
    const clips: ClipLike[] = [];
    const groupedIds = buildElementToGroupMap(state.config.groups);
    // Ungrouped elements as clips
    for (const el of state.config.elements) {
      if (!groupedIds.has(el.id)) {
        clips.push({ id: el.id, trackId: el.trackId, from: el.from, duration: el.duration });
      }
    }
    // Groups as single clips
    for (const g of state.config.groups ?? []) {
      clips.push({ id: g.id, trackId: g.trackId, from: g.from, duration: g.duration });
    }
    for (const at of state.config.audioTracks ?? []) {
      clips.push({ id: at.id, trackId: at.trackId, from: at.from, duration: at.duration });
    }
    return clips;
  }, [state.config.elements, state.config.audioTracks, state.config.groups]);

  // ---- Element/audio drag (move / resize) with cross-track + snap + overlap ----

  // Ref-ize values that change at high frequency (every SET_FRAME) so the drag
  // effect doesn't tear down and rebuild window listeners on every playhead move.
  const dragStateRef = useRef({
    currentFrame: state.currentFrame,
    snapEnabled: state.snapEnabled,
    tracks: state.config.tracks,
  });
  dragStateRef.current = {
    currentFrame: state.currentFrame,
    snapEnabled: state.snapEnabled,
    tracks: state.config.tracks,
  };

  const startDrag = useCallback(
    (
      type: "move" | "resize-left" | "resize-right",
      clipId: string,
      clipKind: "element" | "audio" | "group",
      initialX: number,
      initialY: number,
      trackId: string,
      trackIndex: number,
    ) => {
      // Find clip data
      let from = 0;
      let duration = 1;
      let startTrimStart: number | undefined;
      let sourcePlaybackRate = 1;
      if (clipKind === "group") {
        const g = (state.config.groups ?? []).find((g) => g.id === clipId);
        if (!g) return;
        from = g.from;
        duration = g.duration;
      } else if (clipKind === "element") {
        const el = state.config.elements.find((e) => e.id === clipId);
        if (!el) return;
        from = el.from;
        duration = el.duration;
        if (el.type === "video") {
          startTrimStart = el.trimStart ?? 0;
          sourcePlaybackRate = el.playbackRate ?? 1;
        }
      } else {
        const at = (state.config.audioTracks ?? []).find((a) => a.id === clipId);
        if (!at) return;
        from = at.from;
        duration = at.duration;
        startTrimStart = at.trimStart ?? 0;
        sourcePlaybackRate = at.playbackRate ?? 1;
      }

      dragRef.current = {
        type,
        clipId,
        clipKind,
        startX: initialX,
        startY: initialY,
        startFrom: from,
        startDuration: duration,
        startTrackId: trackId,
        startTrackIndex: trackIndex,
        startTrimStart,
        sourcePlaybackRate,
      };
      setIsDragging(true);
    },
    [state.config.elements, state.config.audioTracks, state.config.groups],
  );

  useEffect(() => {
    if (!isDragging) return;

    // Prevent text selection while dragging
    const prev = document.body.style.userSelect;
    document.body.style.userSelect = "none";

    const handleMove = (e: MouseEvent) => {
      e.preventDefault();
      const drag = dragRef.current;
      if (!drag) return;

      // Read high-frequency values from ref to avoid listener churn.
      const { currentFrame, snapEnabled, tracks: rawTracks } = dragStateRef.current;
      const tracks = rawTracks ?? [...DEFAULT_TRACKS];
      const clips = buildClipArray();

      const deltaX = e.clientX - drag.startX;
      const deltaFrames = Math.round(deltaX / zoomLevel);

      switch (drag.type) {
        case "move": {
          // Horizontal: delta + snap
          const rawFrom = Math.max(0, drag.startFrom + deltaFrames);

          // Vertical: cross-track movement
          const host = contentRef.current;
          let rawTargetIndex: number;
          if (adaptive && host) {
            const y = e.clientY - host.getBoundingClientRect().top + host.scrollTop;
            const row = layout.rows.findIndex(row => y < row.top + row.height);
            rawTargetIndex = row < 0 ? tracks.length - 1 : row;
          } else {
            rawTargetIndex = drag.startTrackIndex + Math.round((e.clientY - drag.startY) / TRACK_HEIGHT);
          }

          // Find nearest track of correct type
          const allowedType = drag.clipKind === "audio" ? "audio" as const : "video" as const;
          let targetTrackIndex = drag.startTrackIndex;
          let bestDist = Number.POSITIVE_INFINITY;
          for (let i = 0; i < tracks.length; i++) {
            if (tracks[i].type !== allowedType || tracks[i].locked) continue;
            const dist = Math.abs(i - rawTargetIndex);
            if (dist < bestDist) {
              bestDist = dist;
              targetTrackIndex = i;
            }
          }
          const targetTrack = tracks[targetTrackIndex];
          const targetTrackId = targetTrack.id;

          if (!canvasBacked && drag.clipKind === "element" && targetTrackId === drag.startTrackId) {
            const host = contentRef.current;
            const pointerFrame = host ? Math.round((e.clientX - host.getBoundingClientRect().left + host.scrollLeft) / zoomLevel) : -1;
            const lane = state.config.elements.filter((item) => (item.trackId ?? "V1") === targetTrackId && item.id !== drag.clipId).sort((left, right) => left.from - right.from);
            const seams = lane.map((item) => ({ frame: item.from, beforeId: item.id as string | null }));
            if (lane.length) seams.push({ frame: Math.max(...lane.map((item) => item.from + item.duration)), beforeId: null });
            const seam = seams.find((item) => Math.abs(item.frame - pointerFrame) <= 3 && insertElementBefore(state.config, drag.clipId, item.beforeId));
            if (seam) {
              insertionRef.current = { ...seam, elementId: drag.clipId };
              dragPreviewRef.current = null; setDragPreview(null);
              setInsertionFrame(seam.frame);
              return;
            }
          }
          insertionRef.current = null;
          setInsertionFrame(null);

          // Snap (respects the timeline snap toggle)
          const points = [...getSnapPoints(clips, targetTrackId, drag.clipId, currentFrame), ...(state.config.markers ?? []).map((marker) => markerFrame(state.config, marker)).filter((frame): frame is number => frame !== null)];
          const snappedFrom = snapEnabled ? snapToPoint(rawFrom, points) : rawFrom;

          // Try snapped position first, then raw position if snapped overlaps
          let finalFrom = snappedFrom;
          if (hasOverlap(clips, targetTrackId, drag.clipId, snappedFrom, drag.startDuration)) {
            if (!hasOverlap(clips, targetTrackId, drag.clipId, rawFrom, drag.startDuration)) {
              finalFrom = rawFrom;
            } else {
              dragPreviewRef.current = null; setDragPreview(null);
              return; // Both positions overlap, block the move
            }
          }

          if (drag.clipKind === "group") {
            dispatch({
              type: "UPDATE_GROUP",
              groupId: drag.clipId,
              patch: { from: finalFrom, trackId: targetTrackId },
            });
          } else {
            const preview = { id: drag.clipId, from: finalFrom, trackId: targetTrackId };
            dragPreviewRef.current = preview; setDragPreview(preview);
          }
          break;
        }
        case "resize-left": {
          const newFrom = Math.max(0, drag.startFrom + deltaFrames);

          // Find left neighbor and clamp
          const trackId = drag.startTrackId;
          const leftNeighbors = clips.filter(
            (c) => c.trackId === trackId && c.id !== drag.clipId && c.from + c.duration <= drag.startFrom,
          );
          const minFrom = leftNeighbors.length
            ? Math.max(...leftNeighbors.map((c) => c.from + c.duration))
            : 0;
          const sourceStart = drag.startTrimStart == null ? 0 : Math.ceil(drag.startFrom - drag.startTrimStart / drag.sourcePlaybackRate);
          const clampedFrom = Math.max(minFrom, sourceStart, newFrom);
          const clampedDuration = drag.startDuration - (clampedFrom - drag.startFrom);
          const trimPatch = drag.startTrimStart == null ? {} : { trimStart: Math.max(0, drag.startTrimStart + (clampedFrom - drag.startFrom) * drag.sourcePlaybackRate) };

          if (clampedDuration < 1) return;

          if (drag.clipKind === "group") {
            dispatch({
              type: "UPDATE_GROUP",
              groupId: drag.clipId,
              patch: { from: clampedFrom, duration: clampedDuration },
            });
          } else if (drag.clipKind === "element") {
            const clip = state.config.elements.find((item) => item.id === drag.clipId);
            if (!canvasBacked && clip?.type === "video") {
              const sourceSeconds = cachedSourceVideoDuration(clip.src);
              dispatch({ type: "TRIM_ELEMENT", elementId: clip.id, from: clampedFrom, duration: clampedDuration, trimStart: trimPatch.trimStart ?? clip.trimStart, sourceDurationFrames: sourceSeconds === undefined ? (drag.startTrimStart ?? 0) + drag.startDuration * drag.sourcePlaybackRate : sourceSeconds * state.config.fps });
            } else dispatch({
              type: "UPDATE_ELEMENT",
              elementId: drag.clipId,
              patch: { from: clampedFrom, duration: clampedDuration, ...trimPatch },
            });
          } else {
            dispatch({
              type: "UPDATE_AUDIO_TRACK",
              trackId: drag.clipId,
              patch: { from: clampedFrom, duration: clampedDuration, ...trimPatch },
            });
          }
          break;
        }
        case "resize-right": {
          const newDuration = Math.max(1, drag.startDuration + deltaFrames);
          const trackId = drag.startTrackId;

          // Find right neighbor and clamp
          const end = drag.startFrom + drag.startDuration;
          const rightNeighbors = clips.filter(
            (c) => c.trackId === trackId && c.id !== drag.clipId && c.from >= end,
          );
          const maxEnd = rightNeighbors.length
            ? Math.min(...rightNeighbors.map((c) => c.from))
            : Number.POSITIVE_INFINITY;
          const clampedDuration = Math.min(newDuration, maxEnd - drag.startFrom);

          if (clampedDuration < 1) return;

          if (drag.clipKind === "group") {
            dispatch({
              type: "UPDATE_GROUP",
              groupId: drag.clipId,
              patch: { duration: clampedDuration },
            });
          } else if (drag.clipKind === "element") {
            const clip = state.config.elements.find((item) => item.id === drag.clipId);
            if (!canvasBacked && clip?.type === "video") {
              const sourceSeconds = cachedSourceVideoDuration(clip.src);
              dispatch({ type: "TRIM_ELEMENT", elementId: clip.id, from: clip.from, duration: clampedDuration, trimStart: clip.trimStart, sourceDurationFrames: sourceSeconds === undefined ? (drag.startTrimStart ?? 0) + drag.startDuration * drag.sourcePlaybackRate : sourceSeconds * state.config.fps });
            } else dispatch({
              type: "UPDATE_ELEMENT",
              elementId: drag.clipId,
              patch: { duration: clampedDuration },
            });
          } else {
            dispatch({
              type: "UPDATE_AUDIO_TRACK",
              trackId: drag.clipId,
              patch: { duration: clampedDuration },
            });
          }
          break;
        }
      }
    };

    const clearDrag = () => {
      insertionRef.current = null; setInsertionFrame(null);
      dragPreviewRef.current = null; setDragPreview(null);
      dragRef.current = null; setIsDragging(false);
    };
    const handleUp = () => {
      const insertion = insertionRef.current;
      const preview = dragPreviewRef.current;
      const drag = dragRef.current;
      if (insertion) dispatch({ type: "INSERT_ELEMENT_BEFORE", elementId: insertion.elementId, beforeId: insertion.beforeId });
      else if (preview && drag && (preview.from !== drag.startFrom || preview.trackId !== drag.startTrackId)) dispatch({ type: "MOVE_CLIP_TO_TRACK", clipId: preview.id, clipKind: drag.clipKind === "audio" ? "audio" : "element", trackId: preview.trackId, from: preview.from });
      clearDrag();
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); clearDrag(); }
    };
    document.addEventListener("mousemove", handleMove);
    document.addEventListener("mouseup", handleUp);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.body.style.userSelect = prev;
      document.removeEventListener("mousemove", handleMove);
      document.removeEventListener("mouseup", handleUp);
      document.removeEventListener("keydown", handleKey);
    };
  // state.currentFrame, state.snapEnabled, state.config.tracks are intentionally omitted:
  // they are read via dragStateRef to prevent tearing down window listeners on every
  // playhead frame change during drag.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDragging, zoomLevel, dispatch, buildClipArray, adaptive, layout]);

  return {
    layout,
    contentRef,
    totalFrames,
    totalWidth,
    frameToPx,
    clientXToFrame,
    handleScrubStart,
    handleWheel,
    isScrubbing,
    isDragging,
    insertionFrame,
    dragPreview,
    startDrag,
  };
}
