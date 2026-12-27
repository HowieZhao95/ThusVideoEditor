"use client";

import { ownsEditorKey } from "./lib/editor-shortcuts";

import { useScopedI18n as useScopedI18nBase } from "./i18n";
import { useEffect, useRef, useState } from "react";
import { ContextMenu } from "radix-ui";
import { uniqueName } from "./lib/editor-names";
import { calculateTotalFrames } from "./types";
import { BookmarkPlus, ChevronLeft, ChevronRight, DiamondPlus, Pencil, Trash2 } from "lucide-react";
import { useEditorState } from "./hooks/useEditorState";
import { getPlaybackClockFrame } from "./hooks/usePlaybackClock";
import { markerFrame, markerSourceBounds } from "./lib/video-markers";
import type { VideoMarker } from "./types";

const useScopedI18n = useScopedI18nBase as (
  scope: string
) => (key: string) => string;

export function TimelineMarkerControls() {
  const { state, dispatch } = useEditorState();
  const t = useScopedI18n("editor");
  const selectedId = (state.selectedElementIds?.length ?? 0) > 1 ? undefined : state.selectedElementId ?? state.selectedAudioTrackId;
  const nextName = (key: string) => uniqueName(t(key), (state.config.markers ?? []).map(marker => marker.name));
  const liveFrame = () => state.isPlaying ? getPlaybackClockFrame() : state.currentFrame;
  const addProjectMarker = () => dispatch({
    type: "ADD_MARKER",
    marker: { id: crypto.randomUUID(), kind: "project", name: nextName("timeline.markerLabel"), frame: liveFrame() },
  });
  const jump = (forward: boolean) => {
    const frame = liveFrame();
    let nearest: number | undefined;
    for (const marker of state.config.markers ?? []) {
      const position = markerFrame(state.config, marker);
      if (position === null) continue;
      const target = Math.round(position);
      if (forward ? target > frame && (nearest === undefined || target < nearest)
        : target < frame && (nearest === undefined || target > nearest)) nearest = target;
    }
    if (nearest === undefined) return;
    if (state.isPlaying) dispatch({ type: "SET_PLAYING", playing: false });
    dispatch({ type: "SET_FRAME", frame: nearest });
  };
  const shortcuts = useRef({ addProjectMarker, jump });
  shortcuts.current = { addProjectMarker, jump };
  const controls = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (ownsEditorKey(event) || event.metaKey || event.ctrlKey || event.repeat ||
          (event.code !== "KeyM" && event.key.toLowerCase() !== "m")) return;
      const target = event.target;
      if (target instanceof HTMLElement && target !== document.body &&
          !controls.current?.closest("[data-video-editor]")?.contains(target)) return;
      if (event.altKey && !event.shiftKey) return;
      event.preventDefault();
      if (event.shiftKey) shortcuts.current.jump(!event.altKey);
      else shortcuts.current.addProjectMarker();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  const bounds = selectedId
    ? markerSourceBounds(state.config, selectedId)
    : null;
  const contains = (frame: number) => !!bounds && frame >= bounds.clip.from && frame < bounds.clip.from + bounds.clip.duration;
  const canAddClip = bounds && (state.isPlaying || contains(state.currentFrame));
  return (
    <div ref={controls} className="tve-marker-controls">
      <button
        aria-label={t("timeline.addMarker")}
        className="rounded px-1 text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        aria-keyshortcuts="M"
        onClick={addProjectMarker}
        title={`${t("timeline.addMarker")} (M)`}
        type="button"
      >
        <BookmarkPlus size={16} />
      </button>
      <button
        aria-label={t("timeline.addClipMarker")}
        className="rounded px-1 text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30"
        disabled={!canAddClip}
        onClick={() => {
          const frame = liveFrame();
          if (selectedId && bounds && contains(frame)) {
            dispatch({
              type: "ADD_MARKER",
              marker: {
                id: crypto.randomUUID(),
                kind: "clip",
                name: nextName("timeline.clipMarkerLabel"),
                clipId: selectedId,
                sourceFrame:
                  bounds.start +
                  (frame - bounds.clip.from) * bounds.rate,
              },
            });
          }
        }}
        title={t("timeline.addClipMarker")}
        type="button"
      >
        <DiamondPlus size={16} />
      </button>
      {(["previousMarker", "nextMarker"] as const).map((key, index) => {
        const forward = index === 1;
        const shortcut = forward ? "Shift+M" : "Alt+Shift+M";
        return <button key={key} type="button" aria-label={t(`timeline.${key}`)} aria-keyshortcuts={shortcut}
          title={`${t(`timeline.${key}`)} (${shortcut})`} disabled={!state.config.markers?.length}
          className="rounded p-0.5 hover:bg-accent focus-visible:bg-accent disabled:opacity-35" onClick={() => jump(forward)}>
          {forward ? <ChevronRight size={13} /> : <ChevronLeft size={13} />}
        </button>;
      })}
    </div>
  );
}

function MarkerTick({ marker, frame }: { marker: VideoMarker; frame: number }) {
  const { state, dispatch } = useEditorState();
  const t = useScopedI18n("editor");
  const [editing, setEditing] = useState(false);
  const [preview, setPreview] = useState<number>();
  const startX = useRef<number | null>(null);
  const dragged = useRef(false);
  const max = Math.max(0, calculateTotalFrames(state.config) - 1);
  const bounds = marker.kind === "clip" ? markerSourceBounds(state.config, marker.clipId) : undefined;
  const left = (preview ?? frame) * state.zoomLevel;
  const dragFrame = (clientX: number) => {
    const delta = Math.round((clientX - (startX.current ?? clientX)) / state.zoomLevel);
    return bounds
      ? Math.min(bounds.clip.from + bounds.clip.duration, Math.max(bounds.clip.from, frame + delta))
      : Math.min(max, Math.max(0, frame + delta));
  };
  const cancel = () => {
    startX.current = null;
    setPreview(undefined);
  };
  const remove = () => dispatch({ type: "DELETE_MARKER", markerId: marker.id });
  const update = (patch: Partial<VideoMarker>) => dispatch({ type: "UPDATE_MARKER", markerId: marker.id, patch });
  if (editing) return (
    <input
      aria-label={t("timeline.markerName")}
      autoFocus
      className="tve-marker-input"
      defaultValue={marker.name}
      onMouseDown={event => event.stopPropagation()}
      onFocus={event => event.currentTarget.select()}
      onBlur={event => {
        const name = event.currentTarget.value.trim();
        if (name && name !== marker.name) update({ name });
        setEditing(false);
      }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") setEditing(false);
      }}
      style={{ left: "min(" + left + "px, 100% - 120px)" }}
    />
  );

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <button
          type="button"
          className="tve-marker"
          aria-label={marker.name}
          title={marker.name}
          data-kind={marker.kind}
          data-start={left < 6 || undefined}
          style={{ left }}
          onKeyDown={event => {
            if (event.key === "Escape") cancel();
            if (event.key === "F2") setEditing(true);
            if (event.key === "Delete" || event.key === "Backspace") {
              event.preventDefault();
              event.stopPropagation();
              remove();
            }
          }}
          onDoubleClick={() => setEditing(true)}
          onMouseDown={event => event.stopPropagation()}
          onPointerDown={event => {
            if (event.button !== 0) return;
            dragged.current = false;
            startX.current = event.clientX;
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={event => {
            if (startX.current !== null) setPreview(dragFrame(event.clientX));
          }}
          onPointerCancel={cancel}
          onLostPointerCapture={cancel}
          onPointerUp={event => {
            if (startX.current === null) return;
            const next = dragFrame(event.clientX);
            const moved = startX.current !== event.clientX;
            cancel();
            if (moved && next !== frame) {
              dragged.current = true;
              // Commit only the release position so one undo restores the marker.
              if (bounds) update({ sourceFrame: bounds.start + (next - bounds.clip.from) * bounds.rate });
              else update({ frame: next });
            }
          }}
          onClick={event => {
            event.stopPropagation();
            if (dragged.current && event.detail > 0) return;
            if (state.isPlaying) dispatch({ type: "SET_PLAYING", playing: false });
            dispatch({ type: "SET_FRAME", frame: Math.min(max, Math.round(frame)) });
          }}
        />
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="tve-track-menu" onMouseDown={event => event.stopPropagation()}>
          <ContextMenu.Item onSelect={() => setEditing(true)}>
            <Pencil size={14}/>{t("timeline.renameMarker")}
          </ContextMenu.Item>
          <ContextMenu.Item onSelect={remove}>
            <Trash2 size={14}/>{t("timeline.deleteMarker")}
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

export function TimelineMarkers({
  visibleStart,
  visibleEnd,
  dragPreview,
}: {
  visibleStart: number;
  visibleEnd: number;
  dragPreview: { id: string; from: number } | null;
}) {
  const { state } = useEditorState();
  return (
    <>
      {(state.config.markers ?? []).map((marker) => {
        let frame = markerFrame(state.config, marker);
        if (
          frame !== null &&
          marker.kind === "clip" &&
          dragPreview?.id === marker.clipId
        ) {
          const original = markerSourceBounds(state.config, marker.clipId);
          if (original) {
            frame += dragPreview.from - original.clip.from;
          }
        }
        if (
          frame === null ||
          frame * state.zoomLevel < visibleStart ||
          frame * state.zoomLevel > visibleEnd
        ) {
          return null;
        }
        return <MarkerTick frame={frame} key={marker.id} marker={marker} />;
      })}
    </>
  );
}
