"use client";

import { memo, useState, useRef, useEffect, useLayoutEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { editorShortcuts } from "./lib/editor-shortcuts";
import { AudioLines, BetweenHorizontalEnd, SkipBack, Film, Type, Shapes, Pencil, Scissors, Copy, Trash2, Ungroup, Plus, ChevronDown } from "lucide-react";
import { useScopedI18n as _useScopedI18n } from "./i18n";
import { useEditorState, useIsCanvasBacked, type EditorState } from "./hooks/useEditorState";
import { insertElementBefore, rippleDeleteElement } from "./lib/timeline-document-edits";
import { getSplitFrame, subscribePlaybackClock, useCanSplitAtPlayhead } from "./hooks/usePlaybackClock";
import { TimelineTransitionMenu } from "./timeline-transition-menu";
import { TimelineMarkerControls, TimelineMarkers } from "./timeline-markers";
import { LayerIcon, TrackSwitches } from "./LayerPanel";
import { DropdownMenu } from "radix-ui";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { ClipThumbnails } from "./ClipThumbnails";
import { AudioWaveformViz } from "./AudioWaveformViz";

const useScopedI18n = _useScopedI18n as (scope: string) => (key: string, params?: Record<string, unknown>) => string;
import { useTimeline } from "./hooks/useTimeline";
import {
  ELEMENT_TYPE_COLORS,
  AUDIO_TRACK_COLOR,
  GROUP_CLIP_COLOR,
  DEFAULT_TRACKS,
  RULER_HEIGHT,
  buildElementToGroupMap,
  type Track,
} from "./types";

// ---------------------------------------------------------------------------
// Ruler
// ---------------------------------------------------------------------------

function TimeRuler({
  markers,
  dragPreview,
  fps,
  zoomLevel,
  totalWidth,
  visibleStart,
  visibleEnd,
}: {
  markers: boolean;
  dragPreview: ReturnType<typeof useTimeline>["dragPreview"];
  visibleStart: number;
  visibleEnd: number;
  fps: number;
  zoomLevel: number;
  totalWidth: number;
}) {
  const marks: React.ReactNode[] = [];
  const pixelsPerSecond = Math.max(1, fps * zoomLevel);
  const markInterval =
    pixelsPerSecond < 16 ? 10 : pixelsPerSecond < 40 ? 5 : pixelsPerSecond < 100 ? 2 : 1;

  const firstSecond = Math.max(0, Math.floor(visibleStart / pixelsPerSecond / markInterval) * markInterval);
  // Empty projects still have a usable ruler spanning the whole viewport.
  const lastSecond = Math.min(totalWidth, visibleEnd) / pixelsPerSecond;
  for (let sec = firstSecond; sec <= lastSecond; sec += markInterval) {
    const x = sec * pixelsPerSecond;
    marks.push(
      <div key={sec} className="tve-tick" data-start={sec === 0 || undefined} style={{ left: x }}>
        {Array.from({length: 4}, (_, part) => (
          <i key={part} style={{ left: part * pixelsPerSecond * markInterval / 4 }} />
        ))}
        {x < totalWidth - 20 && <span>
          {String(Math.floor(sec / 60)).padStart(2, "0")}:{String(sec % 60).padStart(2, "0")}
        </span>}
      </div>,
    );
  }

  return (
    <div
      className="tve-ruler sticky top-0 z-10 h-5 border-b border-border/70 bg-card"
      style={{ width: totalWidth, height:RULER_HEIGHT }}
    >
      {marks}
      {markers && <TimelineMarkers visibleStart={visibleStart} visibleEnd={visibleEnd} dragPreview={dragPreview} />}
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

function AddTrack() {
  const { state, dispatch } = useEditorState();
  const t = useScopedI18n("editor.timeline");
  const add = (type: Track["type"]) => {
    const prefix = type === "audio" ? "A" : "V";
    const tracks = state.config.tracks ?? DEFAULT_TRACKS;
    let number = 1;
    for (const track of tracks) {
      if (track.id.startsWith(prefix) && /^\d+$/.test(track.id.slice(1))) {
        number = Math.max(number, Number(track.id.slice(1)) + 1);
      }
    }
    const id = prefix + number;
    dispatch({ type: "ADD_TRACK", track: { id, name: id, type, locked: false, muted: false } });
    dispatch({ type: "SELECT_TRACK", trackId: id });
  };
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger className="tve-add-track" type="button">
      <Plus size={14}/>{t("addTrack")}<ChevronDown size={12}/>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content align="start" sideOffset={5} className="tve-track-menu">
        <DropdownMenu.Item onSelect={() => add("video")}><Film size={15}/>{t("addVideoTrack")}</DropdownMenu.Item>
        <DropdownMenu.Item onSelect={() => add("audio")}><AudioLines size={15}/>{t("addAudioTrack")}</DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}

function TrackLabel({
  track,
  row,
  selected,
  occupied,
  dispatch,
}: {
  track: Track;
  row: ReturnType<typeof useTimeline>["layout"]["rows"][number];
  selected: boolean;
  occupied: boolean;
  dispatch: ReturnType<typeof useEditorState>["dispatch"];
}) {
  const t = useScopedI18n("editor.timeline");
  const Icon = row.kind === "text" ? Type : row.kind === "shape" ? Shapes : row.kind === "audio" ? AudioLines : Film;
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(track.name);
  const [confirming, setConfirming] = useState(false);
  const edit = () => { if (!track.locked) { setDraft(track.name); setIsEditing(true); } };
  const remove = () => dispatch({ type: "DELETE_TRACK", trackId: track.id });
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isEditing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [isEditing]);

  const commit = useCallback(() => {
    const trimmed = draft.trim();
    if (!track.locked && trimmed && trimmed !== track.name) {
      dispatch({ type: "UPDATE_TRACK", trackId: track.id, patch: { name: trimmed } });
    }
    setIsEditing(false);
  }, [draft, track.name, track.id, track.locked, dispatch]);

  return (
    <div className="tve-track-label" data-track-hidden={track.type === "video" && track.hidden || undefined} style={{ height: row.height }} data-selected={selected || undefined}>
      {isEditing ? (
        <input
          ref={inputRef}
          aria-label={t("renameObject")}
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={e => {
            e.stopPropagation();
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") setIsEditing(false);
          }}
          className="tve-name-input"
        />
      ) : (
        <>
          <button type="button" className="tve-track-pick" title={track.name} aria-pressed={selected}
            onClick={() => dispatch({ type: "SELECT_TRACK", trackId: selected ? null : track.id })}
            onDoubleClick={edit}>
            <Icon size={14}/>
            <span className="truncate">{track.name}</span>
          </button>
          <div className="tve-lane-actions">
            <TrackSwitches track={track} />
            <button type="button" className="tve-track-secondary" title={t("renameObject")} disabled={track.locked} onClick={edit}><Pencil/></button>
            <button type="button" className="tve-track-secondary" title={t("deleteTrack")} disabled={track.locked}
              onClick={() => occupied ? setConfirming(true) : remove()}><Trash2/></button>
          </div>
        </>
      )}
      {confirming && <Dialog open onOpenChange={setConfirming}>
        <DialogContent className="tve-dialog tve-track-confirm">
          <DialogTitle className="tve-delete-title" title={track.name}>{t("deleteTrack")} · {track.name}</DialogTitle>
          <DialogDescription>{t("deleteTrackContent")}</DialogDescription>
          <div>
            <DialogClose type="button">{t("cancel")}</DialogClose>
            <button type="button" disabled={track.locked} onClick={remove}>{t("delete")}</button>
          </div>
        </DialogContent>
      </Dialog>}
    </div>
  );
}

// Playhead follows the playback clock without re-rendering every clip.
function Playhead({ height }: { height: number }) {
  const { state: { currentFrame, zoomLevel, isPlaying: playing } } = useEditorState();
  const playheadPx = currentFrame * zoomLevel;
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!playing) return;
    const elm = ref.current;
    if (!elm) return;
    let previous = -1;
    return subscribePlaybackClock((frame) => {
      if (frame === previous) return;
      previous = frame;
      elm.style.left = `${frame * zoomLevel}px`;
      elm.toggleAttribute("data-start", frame * zoomLevel < 6);
    });
  }, [playing, zoomLevel]);

  return (
    <div
      ref={ref}
      data-start={playheadPx < 6 || undefined}
      className="tve-needle absolute top-0 w-px bg-red-500 z-20 pointer-events-none"
      style={{ left: playheadPx, height }}
    >
      <div className="absolute -top-0.5 left-1/2 -translate-x-1/2 w-2.5 h-2.5 bg-red-500 rounded-sm rotate-45 shadow-[0_0_8px_rgba(239,68,68,0.4)]" />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Timeline
// ---------------------------------------------------------------------------

interface ClipMenuTarget {
  x: number;
  y: number;
  id: string;
  kind: "element" | "audio" | "group";
  trigger: HTMLElement;
}

function ClipMenu({ target, close }: { target: ClipMenuTarget; close: () => void }) {
  const { state, dispatch } = useEditorState();
  const { config } = state;
  const canvasBacked = useIsCanvasBacked();
  const t = useScopedI18n("editor.timeline");
  const { id, kind, trigger } = target;
  const menu = useRef<HTMLDivElement>(null);
  const group = kind === "group" ? config.groups?.find(g => g.id === id) : undefined;
  const element = kind === "element" ? config.elements.find(el => el.id === id) : undefined;
  const clip = group ?? element ?? config.audioTracks?.find(audio => audio.id === id);
  const first = element && config.elements.filter(item => (item.trackId ?? "V1") === (element.trackId ?? "V1"))
    .sort((a, b) => a.from - b.from)[0];
  const canSplit = useCanSplitAtPlayhead(state, clip);
  const locked = config.tracks?.some(track => track.id === clip?.trackId && track.locked);
  const dismiss = useCallback(() => {
    const fallback = trigger.closest<HTMLElement>(".tve-lanes");
    close();
    // A delete or ungroup operation removes the trigger in the same React update.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) {
        (trigger.isConnected ? trigger : fallback)?.focus({ preventScroll: true });
      }
    });
  }, [close, trigger]);

  useLayoutEffect(() => {
    const node = menu.current;
    if (!node) { close(); return; }
    const position = () => {
      node.style.left = Math.max(6, Math.min(target.x, window.innerWidth - node.offsetWidth - 6)) + "px";
      node.style.top = Math.max(6, Math.min(target.y, window.innerHeight - node.offsetHeight - 6)) + "px";
    };
    position();
    node.querySelector<HTMLButtonElement>("button:enabled")?.focus({ preventScroll: true });
    const outside = (event: Event) => {
      if (!node.contains(event.target as Node)) close();
    };
    window.addEventListener("resize", position);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    return () => {
      window.removeEventListener("resize", position);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
    };
  }, [target, close, clip?.id, locked]);

  const navigate = (event: React.KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      dismiss();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && ["d", "s", "z"].includes(event.key.toLowerCase())) {
      event.preventDefault();
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"));
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 :
      (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  };
  if (!clip || locked) return null;
  const action = (label: string, Icon: typeof Scissors, select: () => void, disabled = false, shortcut?: string) => (
    <button role="menuitem" type="button" tabIndex={-1} disabled={disabled}
      onMouseMove={e => { if (document.activeElement !== e.currentTarget) e.currentTarget.focus({ preventScroll: true }); }}
      onClick={() => { select(); dismiss(); }}>
      <Icon size={15}/><span>{label}</span>{shortcut && <kbd aria-hidden="true">{shortcut}</kbd>}
    </button>
  );

  return createPortal(
    <div ref={menu} className="tve-track-menu tve-clip-menu" role="menu" aria-label={clip.name}
      onKeyDown={navigate} onContextMenu={event => event.preventDefault()}>
      {action(t(group ? "splitGroup" : "splitLabel"), Scissors, () => {
        const atFrame = getSplitFrame(state, clip);
        if (atFrame === null) return;
        if (group) dispatch({ type: "SPLIT_GROUP", groupId: id, atFrame });
        else if (element) dispatch({ type: "SPLIT_ELEMENT", elementId: id, atFrame });
        else dispatch({ type: "SPLIT_AUDIO_TRACK", trackId: id, atFrame });
      }, !canSplit, group ? undefined : editorShortcuts.split)}
      {group && action(t("ungroup"), Ungroup, () => dispatch({ type: "UNGROUP", groupId: id }))}
      {element && action(t("duplicate"), Copy, () => dispatch({ type: "DUPLICATE_ELEMENT", elementId: id }),
        false, editorShortcuts.duplicate)}
      {element && !canvasBacked && <>
        {action(t("rippleDelete"), BetweenHorizontalEnd, () => dispatch({ type: "RIPPLE_DELETE_ELEMENT", elementId: id }),
          !rippleDeleteElement(config, id))}
        {action(t("moveToStart"), SkipBack, () => {
          if (first) dispatch({ type: "INSERT_ELEMENT_BEFORE", elementId: id, beforeId: first.id });
        }, !first || !insertElementBefore(config, id, first.id))}
      </>}
      <div role="separator"/>
      {action(t("delete"), Trash2, () => {
        if (group) {
          for (const childId of group.childIds) dispatch({ type: "DELETE_ELEMENT", elementId: childId });
          dispatch({ type: "UNGROUP", groupId: id });
        } else if (element) dispatch({ type: "DELETE_ELEMENT", elementId: id });
        else dispatch({ type: "DELETE_AUDIO_TRACK", trackId: id });
      }, false, group ? undefined : editorShortcuts.delete)}
    </div>, document.body
  );
}

// The cursor and split indicator follow seeks. The clip tree depends only on
// document, selection, viewport and drag state, not on the current frame.
function SplitIndicator({ from, duration }: { from: number; duration: number }) {
  const { state: { currentFrame, zoomLevel } } = useEditorState();
  if (currentFrame <= from || currentFrame >= from + duration) return null;
  return (
    <div
      className="absolute top-0 bottom-0 w-px pointer-events-none"
      style={{ left: (currentFrame - from) * zoomLevel, borderLeft: "1px dashed rgba(255,255,255,0.5)" }}
    />
  );
}

type LaneProps = ReturnType<typeof useTimeline> & Pick<EditorState,
  "config" | "zoomLevel" | "selectedGroupId" | "selectedElementId" | "selectedElementIds" |
  "selectedAudioTrackId" | "selectedTrackId"
> & {
  markersInToolbar: boolean;
  dispatch: ReturnType<typeof useEditorState>["dispatch"];
};

export function Timeline({ markersInToolbar = false }: { markersInToolbar?: boolean } = {}) {
  const { state, dispatch } = useEditorState();
  const timeline = useTimeline(markersInToolbar);
  return (
    <TimelineLanes
      {...timeline}
      dispatch={dispatch}
      markersInToolbar={markersInToolbar}
      config={state.config}
      zoomLevel={state.zoomLevel}
      selectedGroupId={state.selectedGroupId}
      selectedElementId={state.selectedElementId}
      selectedElementIds={state.selectedElementIds}
      selectedAudioTrackId={state.selectedAudioTrackId}
      selectedTrackId={state.selectedTrackId}
    />
  );
}

const TimelineLanes = memo(function TimelineLanes(state: LaneProps) {
  const canvasBacked = useIsCanvasBacked();
  const t = useScopedI18n("editor");
  const {
    config, dispatch, markersInToolbar, layout, contentRef, totalWidth,
    handleScrubStart, handleWheel, isScrubbing, isDragging, insertionFrame, dragPreview, startDrag,
  } = state;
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
  const laneWidth = Number.isFinite(viewport.width) ? Math.max(totalWidth, viewport.width) : totalWidth;
  // Keep the left label column vertically in sync with the lane scroll.
  const labelsInnerRef = useRef<HTMLDivElement>(null);
  const handleContentScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const inner = labelsInnerRef.current;
    if (inner) inner.style.transform = `translateY(${-e.currentTarget.scrollTop}px)`;
    const element = e.currentTarget;
    setViewport((old) => old.left === element.scrollLeft && old.width === element.clientWidth ? old : { left: element.scrollLeft, width: element.clientWidth || Number.POSITIVE_INFINITY });
  };
  const tracks: Track[] = config.tracks ?? [...DEFAULT_TRACKS];

  // Reveal clips chosen outside the timeline, including virtualized off-screen clips.
  // Never chase the playhead while the user is scrolling, dragging, or typing.
  const selection = state.selectedGroupId ?? state.selectedElementId ?? state.selectedAudioTrackId;
  const previous = useRef({ selection, lane: state.selectedTrackId });
  useEffect(() => {
    const area = contentRef.current;
    const changed = previous.current.selection !== selection;
    const laneChanged = previous.current.lane !== state.selectedTrackId;
    previous.current = { selection, lane: state.selectedTrackId };
    if (!area || (!changed && !laneChanged)) return;
    const clip = changed && selection
      ? config.groups?.find(group => group.id === selection)
        ?? config.elements.find(element => element.id === selection)
        ?? config.audioTracks?.find(audio => audio.id === selection)
      : undefined;
    const lane = clip ? clip.trackId ?? (state.selectedAudioTrackId ? "A1" : "V1") : state.selectedTrackId;
    const index = tracks.findIndex(track => track.id === lane);
    if (index >= 0) {
      const { top, height } = layout.rows[index];
      if (top - RULER_HEIGHT < area.scrollTop) area.scrollTop = top - RULER_HEIGHT;
      else if (top + height > area.scrollTop + area.clientHeight) {
        area.scrollTop = top + height - area.clientHeight;
      }
    }
    if (clip) {
      const left = clip.from * state.zoomLevel;
      const right = (clip.from + clip.duration) * state.zoomLevel;
      if (right <= area.scrollLeft || left >= area.scrollLeft + area.clientWidth) {
        area.scrollLeft = Math.max(0, left - 32);
      }
    }
  }, [config, contentRef, layout, selection, state.selectedAudioTrackId, state.selectedTrackId, state.zoomLevel, tracks]);

  // Build group map for filtering
  const groupedElementIds = buildElementToGroupMap(config.groups);

  const [contextMenu, setContextMenu] = useState<ClipMenuTarget | null>(null);
  const closeMenu = useCallback(() => setContextMenu(null), []);
  const menuTrigger = (id: string, kind: ClipMenuTarget["kind"], locked: boolean) => {
    if (locked) return {};
    const open = (trigger: HTMLElement, x: number, y: number) => {
      if (kind === "element") dispatch({ type: "SELECT_ELEMENT", elementId: id });
      else if (kind === "audio") dispatch({ type: "SELECT_AUDIO_TRACK", trackId: id });
      else dispatch({ type: "SELECT_GROUP", groupId: id });
      setContextMenu({ trigger, id, kind, x, y });
    };
    return {
      tabIndex: 0,
      "aria-haspopup": "menu" as const,
      "aria-expanded": contextMenu?.id === id,
      onContextMenu: (event: React.MouseEvent<HTMLDivElement>) => {
        event.preventDefault();
        event.stopPropagation();
        open(event.currentTarget, event.clientX, event.clientY);
      },
      onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
        event.preventDefault();
        event.stopPropagation();
        const bounds = event.currentTarget.getBoundingClientRect();
        open(event.currentTarget, bounds.left + 12, bounds.bottom);
      },
    };
  };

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
        <div className="tve-track-labels w-32 shrink-0 border-r border-border/70 flex flex-col overflow-hidden">
          {/* Ruler header placeholder (stays aligned with the sticky ruler) */}
          <div className="shrink-0 border-b border-border/70" style={{height:RULER_HEIGHT}}>
            {markersInToolbar ? <AddTrack/> : !canvasBacked && <TimelineMarkerControls />}
          </div>
          <div className="flex-1 overflow-hidden">
            <div ref={labelsInnerRef} className="will-change-transform">
              {tracks.map((track, index) => (
                <TrackLabel key={track.id} track={track} row={layout.rows[index]} dispatch={dispatch}
                  selected={track.id === state.selectedTrackId}
                  occupied={elementsByTrack.has(track.id) || groupsByTrack.has(track.id) || audioByTrack.has(track.id)} />
              ))}
            </div>
          </div>
        </div>

        {/* Scrollable content area */}
        <div
          ref={contentRef}
          tabIndex={-1}
          className="tve-lanes flex-1 overflow-x-auto overflow-y-auto relative select-none"
          onScroll={handleContentScroll}
          onWheel={handleWheel}
          onMouseDown={event => { if (event.button === 0) handleScrubStart(event); }}
          style={{ cursor: isScrubbing || isDragging ? "grabbing" : "crosshair" }}
        >
          <div
            className="relative"
            style={{
              width: laneWidth,
              minHeight: layout.totalHeight,
            }}
          >
            {/* Ruler */}
            <MemoTimeRuler
              visibleStart={visibleStart}
              visibleEnd={visibleEnd}
              markers={!canvasBacked}
              dragPreview={dragPreview}
              fps={config.fps}
              zoomLevel={state.zoomLevel}
              totalWidth={laneWidth}
            />
            {insertionFrame !== null && <div role="separator" aria-label={t("timeline.insertHere")} className="pointer-events-none absolute top-0 z-30 w-0.5 bg-primary" style={{ left: insertionFrame * state.zoomLevel, height: layout.totalHeight }} />}

            {/* Render clips per track */}
            {tracks.map((track, trackIndex) => {
              const { top, height, kind } = layout.rows[trackIndex];

              // Get clips for this track
              const isAudioTrack = track.type === "audio";
              const videoClips = elementsByTrack.get(track.id) ?? [];
              const groupClips = groupsByTrack.get(track.id) ?? [];
              const audioClips = audioByTrack.get(track.id) ?? [];

              return (
                <div key={track.id} data-lane-kind={kind} data-track-hidden={!isAudioTrack && track.hidden || undefined}>
                  {/* Track row separator */}
                  <div
                    className="absolute left-0 right-0 border-b border-border/60"
                    style={{ top: top + height - 1, height: 0 }}
                  />

                  {/* Video element clips */}
                  {!isAudioTrack &&
                    videoClips.filter((el) => inViewport(dragPreview?.id === el.id ? dragPreview.from : el.from, el.duration)).map((el) => {
                      const left = (dragPreview?.id === el.id ? dragPreview.from : el.from) * state.zoomLevel;
                      const width = el.duration * state.zoomLevel;
                      const clipW = Math.max(4, width);
                      const clipH = height - 8;
                      const isSelected = state.selectedElementId === el.id || state.selectedElementIds?.includes(el.id);
                      const color =
                        ELEMENT_TYPE_COLORS[
                          el.type as keyof typeof ELEMENT_TYPE_COLORS
                        ] ?? "#6366f1";
                      const hasMedia = el.type === "video" || el.type === "image";
                      // Whether this video clip carries embedded audio worth visualising
                      const hasEmbeddedAudio = el.type === "video" && !!el.src && el.volume > 0;
                      // Split clip height: filmstrip on top, waveform strip at bottom
                      const titleH = 20;
                      const filmstripH = clipH - titleH - 2;

                      return (
                        <div
                          key={el.id} data-tve-clip={el.type} data-selected={isSelected || undefined} title={el.name}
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
                              elementId: el.id, additive: !canvasBacked && (e.ctrlKey || e.metaKey || e.shiftKey),
                            });
                          }}
                          {...menuTrigger(el.id, "element", track.locked)}
                          onMouseDown={(e) => {
                            if (e.button !== 0 || track.locked) return;
                            e.stopPropagation();
                            if (e.metaKey || e.ctrlKey || e.shiftKey) return;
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
                              className="tve-filmstrip absolute inset-x-0 overflow-hidden"
                              style={{ top: titleH, height: filmstripH }}
                            >
                              <MemoClipThumbnails
                                elementType={el.type}
                                src={el.src}
                                clipWidth={clipW}
                                // Video thumbnails include two 6px perforation strips. Crop those
                                // strips in the filmstrip viewport to leave room for the title.
                                clipHeight={el.type === "video" ? filmstripH + 12 : filmstripH}
                                fps={config.fps}
                                trimStart={el.type === "video" ? el.trimStart : 0}
                                durationFrames={el.duration}
                              />
                            </div>
                          )}

                          {/* ── Embedded audio waveform strip (video clips only) ── */}
                          {hasEmbeddedAudio && (
                            <div
                              className="tve-embedded-wave"
                            >
                              <MemoAudioWaveformViz
                                src={el.src}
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
                              title={t("timeline.enterAnimation") + " · " + el.enter.duration + t("timeline.unitFrame")}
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
                              title={t("timeline.exitAnimation") + " · " + el.exit.duration + t("timeline.unitFrame")}
                            />
                          )}
                          {/* Transition diamond marker */}
                          {el.transition && el.transition.type !== "none" && (
                            <div
                              className="absolute top-0 bottom-0 left-0 flex items-center pointer-events-none"
                              style={{
                                width: Math.max(6, el.transition.duration * state.zoomLevel),
                              }}
                              title={t("timeline.transitionAtCut") + " · " + el.transition.duration + t("timeline.unitFrame")}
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
                          {isSelected && <SplitIndicator from={el.from} duration={el.duration} />}
                          <span className="tve-clip-title">
                            <LayerIcon item={el}/><span className="truncate">{el.name}</span>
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
                    return <TimelineTransitionMenu key={`transition-${after.id}`} before={before} after={after} top={top + height / 2 - 10} zoom={state.zoomLevel} locked={track.locked} />;
                  })}

                  {/* Group clips (purple) */}
                  {!isAudioTrack &&
                    groupClips.filter((g) => inViewport(g.from, g.duration)).map((g) => {
                      const left = g.from * state.zoomLevel;
                      const width = g.duration * state.zoomLevel;
                      const isSelected = state.selectedGroupId === g.id;

                      return (
                        <div
                          key={g.id} data-tve-clip="group" data-selected={isSelected || undefined} title={g.name}
                          className={`group absolute rounded-[4px] cursor-grab active:cursor-grabbing hover:brightness-110 ${
                            isSelected ? "ring-2 ring-primary/90 shadow-[0_0_8px_rgba(0,0,0,0.15)] dark:shadow-[0_0_8px_rgba(255,255,255,0.3)]" : ""
                          } ${track.locked ? "pointer-events-none opacity-50" : ""}`}
                          style={{
                            top: top + 4,
                            left,
                            width: Math.max(4, width),
                            height: height - 8,
                            background: `linear-gradient(to right, ${GROUP_CLIP_COLOR}cc, ${GROUP_CLIP_COLOR}99)`,
                            border: `1px solid ${GROUP_CLIP_COLOR}33`,
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            dispatch({ type: "SELECT_GROUP", groupId: g.id });
                          }}
                          {...menuTrigger(g.id, "group", track.locked)}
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
                          {isSelected && <SplitIndicator from={g.from} duration={g.duration} />}
                          {/* Group name + child count badge */}
                          <span className="tve-clip-title">
                            <LayerIcon item={g}/><span className="truncate">{g.name}</span>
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
                      const clipH = height - 8;
                      const isSelected = state.selectedAudioTrackId === at.id;
                      const fadeInRatio = at.fadeIn > 0 ? at.fadeIn / at.duration : 0;
                      const fadeOutRatio = at.fadeOut > 0 ? at.fadeOut / at.duration : 0;

                      return (
                        <div
                          key={at.id} data-tve-clip="audio" data-selected={isSelected || undefined} title={at.name}
                          className={`group absolute rounded-[4px] cursor-grab active:cursor-grabbing overflow-hidden ${
                            isSelected ? "ring-2 ring-primary/90 shadow-[0_0_10px_rgba(0,0,0,0.4)]" : "hover:brightness-110"
                          } ${track.locked ? "pointer-events-none opacity-50" : ""}`}
                          style={{
                            top: top + 4,
                            left,
                            width: clipW,
                            height: clipH,
                            background: "#214a46",
                            border: `1px solid ${AUDIO_TRACK_COLOR}40`,
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            dispatch({
                              type: "SELECT_AUDIO_TRACK",
                              trackId: at.id,
                            });
                          }}
                          {...menuTrigger(at.id, "audio", track.locked)}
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
                          <div className="tve-track-wave">
                            {at.src && <MemoAudioWaveformViz
                              src={at.src}
                              clipId={at.id}
                              color={AUDIO_TRACK_COLOR}
                              fadeInRatio={fadeInRatio}
                              fadeOutRatio={fadeOutRatio}
                            />}
                          </div>
                          <span className="tve-clip-title">
                            <LayerIcon item={at}/><span className="truncate">{at.name}</span>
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
            <Playhead height={layout.totalHeight} />
          </div>
        </div>
      </div>

      {contextMenu && <ClipMenu target={contextMenu} close={closeMenu} />}
    </div>
  );
});
