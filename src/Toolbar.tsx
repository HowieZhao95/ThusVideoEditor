"use client";

import { editorShortcuts } from "./lib/editor-shortcuts";

import { ContentToolbarGroup, ContentToolbarRow } from "./ui/toolbar-row";
import type { ReactNode } from "react";
import {
  Undo2,
  Redo2,
  Scissors,
  Copy,
  Trash2,
  MousePointer2,
  Minus,
  Plus,
  Maximize,
  Minimize,
  Magnet,
  Type,
  Music,
} from "lucide-react";
import { useVideoEditorI18n } from "./useVideoEditorI18n";
import { useEditorState, useIsCanvasBacked } from "./hooks/useEditorState";
import { getSplitFrame, useCanSplitAtPlayhead } from "./hooks/usePlaybackClock";
import { Parameter } from "./ui/parameter";
import { useNewLayer } from "./hooks/useNewLayer";
import { TimelineMarkerControls } from "./timeline-markers";
import { uniqueName } from "./lib/editor-names";
import type { AudioTrack } from "./types";

const ZOOM_MIN = 1;
const ZOOM_MAX = 20;

// Square icon button — ghost style aligned with the shadcn Button "ghost" variant.
function IconBtn({
  onClick,
  title,
  active,
  disabled,
  children,
}: {
  onClick?: () => void;
  title: string;
  active?: boolean;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      aria-pressed={active}
      className={`tve-tool-icon h-8 w-8 shrink-0 rounded-md flex items-center justify-center transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${
        disabled
          ? "opacity-40 pointer-events-none text-muted-foreground"
          : active
            ? "bg-primary/15 text-primary hover:bg-primary/25 focus-visible:bg-primary/30"
            : "text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:bg-primary/20 focus-visible:text-primary"
      }`}
    >
      {children}
    </button>
  );
}

function Divider() {
  return <div className="w-px h-5 bg-border mx-1.5 shrink-0" />;
}

export function Toolbar({
  rightSlot,
  onToggleFullscreen,
  isFullscreen,
}: {
  rightSlot?: ReactNode;
  onToggleFullscreen?: () => void;
  isFullscreen?: boolean;
}) {
  const t = useVideoEditorI18n();
  const { state, dispatch } = useEditorState();
  const canvasBacked = useIsCanvasBacked();

  const canUndo = state.canUndo ?? state.historyIndex > 0;
  const canRedo = state.canRedo ?? state.historyIndex < state.history.length - 1;

  const selectedEl =
    !state.selectedGroupId && state.selectedElementId
      ? state.config.elements.find((el) => el.id === state.selectedElementId)
      : null;
  const selectedAudio = state.selectedAudioTrackId
    ? (state.config.audioTracks ?? []).find((a) => a.id === state.selectedAudioTrackId)
    : null;
  const selectedGroup = state.selectedGroupId
    ? state.config.groups?.find((group) => group.id === state.selectedGroupId)
    : null;
  const splitTarget = selectedGroup ?? selectedEl ?? selectedAudio;
  const canSplit = useCanSplitAtPlayhead(state, splitTarget);
  const doSplit = () => {
    const atFrame = getSplitFrame(state, splitTarget);
    if (atFrame === null) return;
    if (selectedGroup)
      dispatch({
        type: "SPLIT_GROUP",
        groupId: selectedGroup.id,
        atFrame,
      });
    else if (selectedEl)
      dispatch({
        type: "SPLIT_ELEMENT",
        elementId: selectedEl.id,
        atFrame,
      });
    else if (selectedAudio)
      dispatch({
        type: "SPLIT_AUDIO_TRACK",
        trackId: selectedAudio.id,
        atFrame,
      });
  };

  const setZoom = (z: number) =>
    dispatch({
      type: "SET_ZOOM",
      zoomLevel: Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z)),
    });

  // ── Add helpers ────────────────────────────────────────────────────────────
  const create = useNewLayer();
  const addText = () => create("heading");
  const addAudioTrack = () => {
    const track: AudioTrack = {
      id: crypto.randomUUID(),
      name: uniqueName(
        t("audioTrack"),
        (state.config.audioTracks ?? []).map((item) => item.name)
      ),
      src: "",
      from: state.currentFrame,
      duration: Math.round(state.config.fps * 3),
      trimStart: 0,
      volume: 1,
      fadeIn: 0,
      fadeOut: 0,
      playbackRate: 1,
    };
    dispatch({ type: "ADD_AUDIO_TRACK", track });
  };

  const selectedLane = splitTarget?.trackId ?? (selectedAudio ? "A1" : "V1");
  const locked = state.config.tracks?.some((track) => track.id === selectedLane && track.locked);
  const multi = (state.selectedElementIds?.length ?? 0) > 1;
  return (
    <ContentToolbarRow className="tve-tools">
      <ContentToolbarGroup>
        <IconBtn
          title={t("undoLabel") + " (" + editorShortcuts.undo + ")"}
          disabled={!canUndo}
          onClick={() => dispatch({ type: "UNDO" })}
        >
          <Undo2 />
        </IconBtn>
        <IconBtn
          title={t("redoLabel") + " (" + editorShortcuts.redo + ")"}
          disabled={!canRedo}
          onClick={() => dispatch({ type: "REDO" })}
        >
          <Redo2 />
        </IconBtn>
        <Divider />
        <IconBtn
          title={t("clearSelection")}
          active
          onClick={() => dispatch({ type: "SELECT_ELEMENT", elementId: null })}
        >
          <MousePointer2 />
        </IconBtn>
        <IconBtn
          title={t(selectedGroup ? "splitGroup" : "splitAtPlayhead")}
          disabled={!canSplit || locked || multi}
          onClick={doSplit}
        >
          <Scissors />
        </IconBtn>
        <IconBtn
          title={t("duplicate")}
          disabled={!selectedEl || locked || multi}
          onClick={() => selectedEl && dispatch({ type: "DUPLICATE_ELEMENT", elementId: selectedEl.id })}
        >
          <Copy />
        </IconBtn>
        <IconBtn
          title={t("delete")}
          disabled={(!selectedEl && !selectedAudio) || locked || multi}
          onClick={() => {
            if (selectedEl) dispatch({ type: "DELETE_ELEMENT", elementId: selectedEl.id });
            if (selectedAudio) dispatch({ type: "DELETE_AUDIO_TRACK", trackId: selectedAudio.id });
          }}
        >
          <Trash2 />
        </IconBtn>
        <Divider />
        {!canvasBacked && <TimelineMarkerControls />}
        <IconBtn title={t("addText")} onClick={addText}>
          <Type />
        </IconBtn>
        <IconBtn title={t("addAudioClip")} onClick={addAudioTrack}>
          <Music />
        </IconBtn>
        {rightSlot && <Divider />}
        {rightSlot}
      </ContentToolbarGroup>
      <ContentToolbarGroup className="ml-auto">
        <IconBtn
          title={state.snapEnabled ? t("snapOn") : t("snapOff")}
          active={state.snapEnabled}
          onClick={() => dispatch({ type: "TOGGLE_SNAP" })}
        >
          <Magnet />
        </IconBtn>
        <Divider />
        <IconBtn
          title={t("zoomOut")}
          disabled={state.zoomLevel <= ZOOM_MIN}
          onClick={() => setZoom(state.zoomLevel - 0.5)}
        >
          <Minus />
        </IconBtn>
        <Parameter
          label={t("timelineZoom")}
          min={ZOOM_MIN}
          max={ZOOM_MAX}
          value={state.zoomLevel}
          step={0.5}
          decimals={1}
          unit="×"
          onChange={setZoom}
        />
        <IconBtn
          title={t("zoomIn")}
          disabled={state.zoomLevel >= ZOOM_MAX}
          onClick={() => setZoom(state.zoomLevel + 0.5)}
        >
          <Plus />
        </IconBtn>
        {onToggleFullscreen && (
          <IconBtn title={t(isFullscreen ? "exitFullscreen" : "enterFullscreen")} onClick={onToggleFullscreen}>
            {isFullscreen ? <Minimize /> : <Maximize />}
          </IconBtn>
        )}
      </ContentToolbarGroup>
    </ContentToolbarRow>
  );
}
