"use client";

import {
  ContentToolbarGroup,
  ContentToolbarRow,
} from "./ui/toolbar-row";
import type { ReactNode } from "react";
import {
  Undo2,
  Redo2,
  SplitSquareHorizontal,
  Gauge,
  Play,
  Pause,
  Maximize,
  Minimize,
  Magnet,
  ZoomIn,
  ZoomOut,
  Type,
  Music,
  Layers,
} from "lucide-react";
import { useVideoEditorI18n } from "./useVideoEditorI18n";
import { useEditorState } from "./hooks/useEditorState";
import { LiveTimecode, formatTimecode } from "./Timecode";
import {
  DEFAULT_TRACKS,
  calculateTotalFrames,
  type AudioTrack,
  type Track,
  type TextElement,
} from "./types";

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
      className={`h-8 w-8 shrink-0 rounded-md flex items-center justify-center transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${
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
  const fps = state.config.fps;
  const totalFrames = calculateTotalFrames(state.config);

  const canUndo = state.canUndo ?? state.historyIndex > 0;
  const canRedo =
    state.canRedo ?? state.historyIndex < state.history.length - 1;

  const selectedEl = state.selectedElementId
    ? state.config.elements.find((el) => el.id === state.selectedElementId)
    : null;
  const selectedAudio = state.selectedAudioTrackId
    ? (state.config.audioTracks ?? []).find(
        (a) => a.id === state.selectedAudioTrackId
      )
    : null;
  const splitTarget = selectedEl ?? selectedAudio ?? null;
  const canSplit = splitTarget
    ? state.currentFrame > splitTarget.from &&
      state.currentFrame < splitTarget.from + splitTarget.duration
    : false;
  const doSplit = () => {
    if (selectedEl)
      dispatch({
        type: "SPLIT_ELEMENT",
        elementId: selectedEl.id,
        atFrame: state.currentFrame,
      });
    else if (selectedAudio)
      dispatch({
        type: "SPLIT_AUDIO_TRACK",
        trackId: selectedAudio.id,
        atFrame: state.currentFrame,
      });
  };

  const setZoom = (z: number) =>
    dispatch({
      type: "SET_ZOOM",
      zoomLevel: Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z)),
    });

  // ── Add helpers ────────────────────────────────────────────────────────────
  const addText = () => {
    const id = `text-${Date.now()}`;
    const trackId =
      (state.config.tracks ?? DEFAULT_TRACKS).find((t) => t.type === "video")
        ?.id ?? "V1";
    const element: TextElement = {
      id,
      name: t("newTextName"),
      type: "text",
      from: state.currentFrame,
      duration: 90,
      trackId,
      x: Math.round(state.config.width * 0.1),
      y: Math.round(state.config.height * 0.4),
      width: Math.round(state.config.width * 0.8),
      height: Math.round(state.config.height * 0.2),
      opacity: 1,
      content: t("newTextContent"),
      fontSize: 48,
      fontFamily: "Inter",
      fontWeight: 700,
      color: "#ffffff",
      textAlign: "center",
    };
    dispatch({ type: "ADD_ELEMENT", element });
    dispatch({ type: "REQUEST_TEXT_EDIT", elementId: id });
  };

  const addAudioTrack = () => {
    const track: AudioTrack = {
      id: `audio-${Date.now()}`,
      name: `Audio ${(state.config.audioTracks?.length ?? 0) + 1}`,
      src: "",
      from: 0,
      duration: 90,
      trimStart: 0,
      volume: 1,
      fadeIn: 0,
      fadeOut: 0,
      playbackRate: 1,
    };
    dispatch({ type: "ADD_AUDIO_TRACK", track });
  };

  const addVideoTrack = () => {
    const tracks = state.config.tracks ?? [...DEFAULT_TRACKS];
    // Derive the next id from the MAX existing V-index, not the count, so it
    // never collides with an existing track id after a delete.
    let maxV = 0;
    for (const tr of tracks) {
      const m = /^V(\d+)$/.exec(tr.id);
      if (m) maxV = Math.max(maxV, Number(m[1]));
    }
    const n = maxV + 1;
    const newTrack: Track = {
      id: `V${n}`,
      name: `V${n}`,
      type: "video",
      locked: false,
      muted: false,
    };
    dispatch({ type: "ADD_TRACK", track: newTrack });
  };

  return (
    <ContentToolbarRow className="select-none border-b" end={rightSlot}>
      {/* Undo, redo, split and snap */}
      <ContentToolbarGroup>
        <IconBtn
          title={t("undo")}
          disabled={!canUndo}
          onClick={() => dispatch({ type: "UNDO" })}
        >
          <Undo2 className="h-4 w-4" />
        </IconBtn>
        <IconBtn
          title={t("redo")}
          disabled={!canRedo}
          onClick={() => dispatch({ type: "REDO" })}
        >
          <Redo2 className="h-4 w-4" />
        </IconBtn>
        <Divider />
        <IconBtn
          title={t("splitAtPlayhead")}
          disabled={!canSplit}
          onClick={doSplit}
        >
          <SplitSquareHorizontal className="h-4 w-4" />
        </IconBtn>
        <IconBtn
          title={state.snapEnabled ? t("snapOn") : t("snapOff")}
          active={state.snapEnabled}
          onClick={() => dispatch({ type: "TOGGLE_SNAP" })}
        >
          <Magnet className="h-4 w-4" />
        </IconBtn>
      </ContentToolbarGroup>

      {/* Playback controls and fullscreen */}
      <ContentToolbarGroup className="min-w-[212px]">
        <LiveTimecode
          currentFrame={state.currentFrame}
          fps={fps}
          playing={state.isPlaying}
          className="font-mono text-xs tabular-nums text-foreground min-w-[54px] text-right"
        />
        <button
          type="button"
          onClick={() =>
            dispatch({ type: "SET_PLAYING", playing: !state.isPlaying })
          }
          title={state.isPlaying ? t("pause") : t("play")}
          className="h-9 w-9 shrink-0 rounded-full flex items-center justify-center bg-primary text-primary-foreground hover:bg-primary/90 shadow-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:bg-primary/75"
        >
          {state.isPlaying ? (
            <Pause className="h-4 w-4" />
          ) : (
            <Play className="h-4 w-4 translate-x-px" />
          )}
        </button>
        <span className="font-mono text-xs tabular-nums text-muted-foreground min-w-[54px]">
          {formatTimecode(totalFrames, fps)}
        </span>
        <button
          type="button"
          onClick={() => {
            const opts = [0.25, 0.5, 1, 1.5, 2, 4];
            const i = opts.findIndex((o) => o === state.config.playbackRate);
            dispatch({
              type: "SET_PLAYBACK_RATE",
              rate: opts[(i + 1) % opts.length],
            });
          }}
          aria-label={t("playbackSpeed", { rate: state.config.playbackRate })}
          title={t("playbackSpeed", { rate: state.config.playbackRate })}
          className="h-8 px-2 shrink-0 rounded-md flex items-center gap-1.5 text-muted-foreground hover:text-foreground hover:bg-accent transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:bg-primary/20 focus-visible:text-primary"
        >
          <Gauge className="h-4 w-4" />
          <span className="font-mono text-xs tabular-nums">
            {state.config.playbackRate}x
          </span>
        </button>
        <IconBtn
          title={isFullscreen ? t("exitFullscreen") : t("enterFullscreen")}
          onClick={onToggleFullscreen}
        >
          {isFullscreen ? (
            <Minimize className="h-4 w-4" />
          ) : (
            <Maximize className="h-4 w-4" />
          )}
        </IconBtn>
      </ContentToolbarGroup>

      {/* Timeline zoom and adding elements or tracks */}
      <ContentToolbarGroup>
        <IconBtn
          title={t("zoomOut")}
          disabled={state.zoomLevel <= ZOOM_MIN}
          onClick={() => setZoom(state.zoomLevel - 1)}
        >
          <ZoomOut className="h-4 w-4" />
        </IconBtn>
        <input
          type="range"
          min={ZOOM_MIN}
          max={ZOOM_MAX}
          step={0.5}
          value={state.zoomLevel}
          onChange={(e) => setZoom(Number(e.target.value))}
          aria-label={t("timelineZoom")}
          title={t("timelineZoom")}
          className="w-20 h-1 accent-primary cursor-pointer"
        />
        <IconBtn
          title={t("zoomIn")}
          disabled={state.zoomLevel >= ZOOM_MAX}
          onClick={() => setZoom(state.zoomLevel + 1)}
        >
          <ZoomIn className="h-4 w-4" />
        </IconBtn>
      </ContentToolbarGroup>
      <ContentToolbarGroup>
        <IconBtn title={t("addText")} onClick={addText}>
          <Type className="h-4 w-4" />
        </IconBtn>
        <IconBtn title={t("addAudioTrack")} onClick={addAudioTrack}>
          <Music className="h-4 w-4" />
        </IconBtn>
        <IconBtn title={t("addVideoTrack")} onClick={addVideoTrack}>
          <Layers className="h-4 w-4" />
        </IconBtn>
      </ContentToolbarGroup>
    </ContentToolbarRow>
  );
}
