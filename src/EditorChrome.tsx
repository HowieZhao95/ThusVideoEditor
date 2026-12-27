"use client";

import { editorShortcuts } from "./lib/editor-shortcuts";

import { type ReactNode } from "react";
import {
  CheckCircle2,
  ChevronDown,
  Keyboard,
  LayoutPanelLeft,
  Maximize,
  Minimize,
  Pause,
  Play,
  Scan,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useEditorState } from "./hooks/useEditorState";
import { useVideoEditorI18n } from "./useVideoEditorI18n";
import { getPlaybackClockFrame } from "./hooks/usePlaybackClock";
import { projectName } from "./lib/editor-names";
import { VIDEO_ASPECT_RATIOS, deriveVideoAspectRatio, dimensionsForAspect } from "./lib/video-resolution";
import { InlineName } from "./ui/inline-name";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "./ui/dialog";
import { LiveTimecode, formatTimecode } from "./Timecode";
import { calculateTotalFrames, isEmptyComposition } from "./types";

export function EditorHeader({
  actions,
  status,
  toggle,
  compact,
  settings,
}: {
  actions?: ReactNode;
  status?: ReactNode;
  toggle: () => void;
  compact: boolean;
  settings: () => void;
}) {
  const t = useVideoEditorI18n();
  const {
    state: { config },
    dispatch,
  } = useEditorState();
  const items = [
    ["Space", "playPause"],
    ["←  /  →", "stepFrame"],
    ["Shift + ←  /  →", "stepTen"],
    [editorShortcuts.split, "splitLabel"],
    ["M", "addMarker"],
    [editorShortcuts.duplicate, "duplicate"],
    [editorShortcuts.undo, "undoLabel"],
    [editorShortcuts.redo, "redoLabel"],
    [editorShortcuts.delete, "delete"],
    ["Shift + " + t("clickClip"), "selectMultiple"],
  ];
  return (
    <header className="tve-header">
      <div className="tve-brand">
        <svg viewBox="0 0 28 24" width="27" height="24" aria-hidden="true">
          <path fill="#b5a4ff" d="M1 1h22l-4 6H1Z" />
          <path fill="#957cff" d="M8 10h8L8 23H1Z" />
          <path fill="#d0c5ff" d="M20 8l7 4-12 8Z" />
        </svg>
        <span>
          <b>Thus</b>VideoEditor
        </span>
      </div>
      {status && (
        <div className="tve-save">
          <CheckCircle2 size={14} />
          {status}
        </div>
      )}
      <div className="tve-project">
        <InlineName
          value={projectName(config, t("untitledProject"))}
          onChange={(name) => dispatch({ type: "UPDATE_GLOBAL", patch: { name: name || undefined } })}
        />
        <button className="tve-icon" type="button" title={t("projectSettings")} onClick={settings}>
          <ChevronDown />
        </button>
      </div>
      <div className="tve-header-actions">
        <Dialog>
          <DialogTrigger asChild>
            <button className="tve-icon" type="button" title={t("shortcuts")}>
              <Keyboard />
            </button>
          </DialogTrigger>
          <DialogContent className="tve-dialog" aria-describedby={undefined}>
            <DialogTitle>{t("shortcuts")}</DialogTitle>
            {items.map(([keys, name]) => (
              <div className="tve-shortcut" key={keys}>
                {t(name)}
                <kbd>{keys}</kbd>
              </div>
            ))}
          </DialogContent>
        </Dialog>
        <button
          className="tve-icon"
          type="button"
          aria-pressed={compact}
          onClick={toggle}
          title={t(compact ? "showPanels" : "hidePanels")}
        >
          <LayoutPanelLeft />
        </button>
        {actions}
      </div>
    </header>
  );
}

export function PreviewHeader({
  slot,
  cropping,
  zoom,
  setZoom,
  safe,
  setSafe,
}: {
  slot?: ReactNode;
  cropping?: boolean;
  zoom: number;
  setZoom: (n: number) => void;
  safe: boolean;
  setSafe: (v: boolean) => void;
}) {
  const t = useVideoEditorI18n();
  const {
    state: { config },
    dispatch,
  } = useEditorState();
  const { width, height, fps } = config;
  if (cropping) {
    return (
      <div className="tve-preview-head">
        <b>{t("sourceCrop")}</b>
        <button
          type="button"
          className="tve-link ml-auto"
          onClick={() => dispatch({ type: "SET_CROP_EDITING", elementId: null })}
        >
          {t("finishCrop")}
        </button>
      </div>
    );
  }
  return (
    <div className="tve-preview-head">
      {slot ?? (
        <label>
          <Scan size={13} />
          <select
            aria-label={t("aspectRatio")}
            value={config.aspectRatio ?? deriveVideoAspectRatio(width, height)}
            onChange={(e) => {
              const aspectRatio = VIDEO_ASPECT_RATIOS.find((v) => v === e.target.value)!;
              dispatch({
                type: "RESIZE_CANVAS",
                aspectRatio,
                resolution: config.resolution,
                ...dimensionsForAspect(width, height, aspectRatio),
              });
            }}
          >
            {VIDEO_ASPECT_RATIOS.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
      )}
      <span>
        {width} × {height}　·　{fps} fps
      </span>
      <label className="tve-zoom">
        <select aria-label={t("previewZoom")} value={zoom} onChange={(e) => setZoom(+e.target.value)}>
          {[0.5, 0.75, 1, 1.25, 1.5, 2].map((n) => (
            <option key={n} value={n}>
              {n === 1 ? t("fitPreview") : Math.round(n * 100) + "%"}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="tve-icon"
        aria-pressed={safe}
        title={t("safeArea")}
        onClick={() => setSafe(!safe)}
      >
        <Scan />
      </button>
    </div>
  );
}

export function Transport({
  muted,
  onMute,
  fullscreen,
  onFullscreen,
}: {
  muted: boolean;
  onMute: () => void;
  fullscreen: boolean;
  onFullscreen: () => void;
}) {
  const t = useVideoEditorI18n();
  const {
    state: { config, currentFrame, isPlaying },
    dispatch,
  } = useEditorState();
  const total = isEmptyComposition(config) ? 0 : calculateTotalFrames(config);
  const step = (delta: number) => {
    const frame = isPlaying ? getPlaybackClockFrame() : currentFrame;
    dispatch({ type: "SET_PLAYING", playing: false });
    dispatch({ type: "SET_FRAME", frame: Math.max(0, Math.min(total - 1, frame + delta)) });
  };
  return (
    <div className="tve-transport">
      <div className="tve-clock">
        <LiveTimecode currentFrame={total ? currentFrame : 0} fps={config.fps} playing={isPlaying} />
        <span> / {formatTimecode(total, config.fps)}</span>
      </div>
      <div className="tve-playback">
        <button type="button" className="tve-icon" disabled={!total} title={t("prevFrame")} onClick={() => step(-1)}>
          <SkipBack />
        </button>
        <button
          type="button"
          disabled={!total}
          className="tve-icon tve-play"
          title={t(isPlaying ? "pause" : "play")}
          onClick={() => dispatch({ type: "SET_PLAYING", playing: !isPlaying })}
        >
          {isPlaying ? <Pause /> : <Play />}
        </button>
        <button type="button" className="tve-icon" disabled={!total} title={t("nextFrame")} onClick={() => step(1)}>
          <SkipForward />
        </button>
      </div>
      <div className="tve-monitor">
        <select
          aria-label={t("playbackSpeed", { rate: config.playbackRate })}
          value={config.playbackRate}
          onChange={(e) => dispatch({ type: "SET_PLAYBACK_RATE", rate: +e.target.value })}
        >
          {Array.from(new Set([0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4, config.playbackRate])).map((n) => (
            <option key={n} value={n}>
              {n}×
            </option>
          ))}
        </select>
        <button type="button" className="tve-icon" title={t("monitorMute")} aria-pressed={muted} onClick={onMute}>
          {muted ? <VolumeX /> : <Volume2 />}
        </button>
        <button
          type="button"
          className="tve-icon"
          title={t(fullscreen ? "exitFullscreen" : "enterFullscreen")}
          onClick={onFullscreen}
        >
          {fullscreen ? <Minimize /> : <Maximize />}
        </button>
      </div>
    </div>
  );
}
