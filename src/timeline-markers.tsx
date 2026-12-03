"use client";

import { useScopedI18n as useScopedI18nBase } from "./i18n";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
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
  const selectedId = state.selectedElementId ?? state.selectedAudioTrackId;
  const liveFrame = () => state.isPlaying ? getPlaybackClockFrame() : state.currentFrame;
  const addProjectMarker = () => dispatch({
    type: "ADD_MARKER",
    marker: { id: crypto.randomUUID(), kind: "project", name: t("timeline.addMarker"), frame: liveFrame() },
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
      if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.repeat ||
          (event.code !== "KeyM" && event.key.toLowerCase() !== "m")) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.closest("input, textarea, select, [role=textbox], [contenteditable=true], [aria-modal=true]") ||
          (target !== document.body && !controls.current?.closest("[data-video-editor]")?.contains(target)))) return;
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
    <div ref={controls} className="flex h-full items-center gap-0.5 px-1">
      <button
        aria-label={t("timeline.addMarker")}
        className="rounded px-1 text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        aria-keyshortcuts="M"
        onClick={addProjectMarker}
        title={`${t("timeline.addMarker")} (M)`}
        type="button"
      >
        ＋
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
                name: t("timeline.addClipMarker"),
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
        ◆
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
  const [name, setName] = useState(marker.name);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const dragCleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => dragCleanup.current?.(), []);
  const commitName = () => {
    const next = name.trim();
    if (next && next !== marker.name) {
      dispatch({
        type: "UPDATE_MARKER",
        markerId: marker.id,
        patch: { name: next },
      });
    } else {
      setName(marker.name);
    }
    setEditing(false);
  };
  const startDrag = (event: React.MouseEvent) => {
    if (event.button !== 0) {
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    const startX = event.clientX;
    const initial = marker;
    const bounds =
      initial.kind === "clip"
        ? markerSourceBounds(state.config, initial.clipId)
        : null;
    const move = (moveEvent: MouseEvent) => {
      const delta = Math.round((moveEvent.clientX - startX) / state.zoomLevel);
      if (initial.kind === "project") {
        dispatch({
          type: "UPDATE_MARKER",
          markerId: initial.id,
          patch: { frame: Math.max(0, initial.frame + delta) },
        });
      } else if (bounds) {
        dispatch({
          type: "UPDATE_MARKER",
          markerId: initial.id,
          patch: {
            sourceFrame: Math.max(
              bounds.start,
              Math.min(bounds.end, initial.sourceFrame + delta * bounds.rate)
            ),
          },
        });
      }
    };
    const up = () => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
      dragCleanup.current = null;
    };
    dragCleanup.current?.();
    dragCleanup.current = up;
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  };
  return (
    <>
      {editing ? (
        <input
          aria-label={t("timeline.markerName")}
          autoFocus
          className="absolute z-30 w-28 border border-border bg-background text-xs"
          onBlur={commitName}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              commitName();
            }
            if (event.key === "Escape") {
              setName(marker.name);
              setEditing(false);
            }
          }}
          style={{ left: frame * state.zoomLevel, top: 0 }}
          value={name}
        />
      ) : (
        <button
          aria-label={marker.name}
          className="-translate-x-1/2 absolute top-0 z-20 h-4 w-3 text-primary focus-visible:ring-2 focus-visible:ring-ring"
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setMenu({ x: event.clientX, y: event.clientY });
          }}
          onDoubleClick={(event) => {
            event.stopPropagation();
            setName(marker.name);
            setEditing(true);
          }}
          onMouseDown={startDrag}
          style={{ left: frame * state.zoomLevel }}
          title={marker.name}
          type="button"
        >
          ◆
        </button>
      )}
      {menu &&
        createPortal(
          <div
            className="fixed z-[9999] rounded border border-border bg-popover p-1 text-popover-foreground shadow"
            style={{ left: menu.x, top: menu.y }}
          >
            <button
              onClick={() => {
                setMenu(null);
                setName(marker.name);
                setEditing(true);
              }}
              type="button"
            >
              {t("timeline.renameMarker")}
            </button>
            <button
              onClick={() => {
                dispatch({ type: "DELETE_MARKER", markerId: marker.id });
                setMenu(null);
              }}
              type="button"
            >
              {t("timeline.deleteMarker")}
            </button>
          </div>,
          document.body
        )}
    </>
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
