"use client";

import { ownsEditorKey } from "./lib/editor-shortcuts";

import { useEffect, useCallback, useRef, useState, type ReactNode } from "react";
import { uniqueName } from "./lib/editor-names";
import { MediaBin, type ProjectFile } from "./MediaBin";
import { EditorHeader, PreviewHeader, Transport } from "./EditorChrome";
import { useMediaImport } from "./import-media-button";
import { useVideoEditorI18n } from "./useVideoEditorI18n";
import {
  Plus,
  Clapperboard,
  FileVideo2,
  PanelLeftOpen,
  Play,
  Pause,
  Volume2,
  Music,
  Layers,
  Scissors,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from "./ui/resizable";
import { useScopedI18n as _useScopedI18n } from "./i18n";
import { ControlledEditorProvider, EditorProvider, useEditorState } from "./hooks/useEditorState";
import { getPlaybackClockFrame, getSplitFrame, subscribePlaybackClock, useCanSplitAtPlayhead } from "./hooks/usePlaybackClock";
import type { VideoEditorCommands } from "./commands";
import { useExternalSelectionSync, useInternalSelectionNotify } from "./hooks/useEditorExternalSync";

const useScopedI18n = _useScopedI18n as (scope: string) => (key: string, params?: Record<string, unknown>) => string;
import { Toolbar } from "./Toolbar";
import { PropertiesPanel } from "./PropertiesPanel";
import { Timeline } from "./Timeline";
import { SpeedControl } from "./SpeedControl";
import { LiveTimecode, formatTimecode } from "./Timecode";
import {
  DEFAULT_TRACKS,
  calculateTotalFrames,
  isEmptyComposition,
  type AudioTrack,
  type Track,
  type VideoStudioConfig,
} from "./types";

// ---------------------------------------------------------------------------
// Playback state passed to the preview render prop
// ---------------------------------------------------------------------------

export interface PreviewPlaybackState {
  previewMuted?: boolean;
  config: VideoStudioConfig;
  isPlaying: boolean;
  currentFrame: number;
  totalFrames: number;
  onFrameUpdate: (frame: number) => void;
  onPlayingChange: (playing: boolean) => void;
}

export interface VideoEditorViewState {
  selectedElementId: string | null;
  selectedAudioTrackId: string | null;
  selectedGroupId: string | null;
  currentFrame: number;
  fps: number;
}

interface VideoEditorWorkspaceSlots {
  saveStatus?: ReactNode;
  mediaFiles?: readonly ProjectFile[];
  /** Render the existing properties under the same editor context (for example through a portal). */
  renderProperties?: (children: ReactNode) => ReactNode;
  previewTopLeftSlot?: ReactNode;
  previewActions?: ReactNode;
  onUploadBackground?: (file: File, signal?: AbortSignal) => Promise<string | null>;
  onViewStateChange?: (view: VideoEditorViewState) => void;
}

// ---------------------------------------------------------------------------
// Inner editor (needs context)
// ---------------------------------------------------------------------------

function EditorInner({
  preview,
  previewFill,
  timelineOnly,
  propertiesInSidebar,
  selectedShapeId,
  onSelectionChange,
  toolbarRightSlot,
  renderProperties,
  previewTopLeftSlot,
  previewActions,
  onUploadBackground,
  onViewStateChange,
  saveStatus,
  mediaFiles,
}: {
  preview: (playback: PreviewPlaybackState) => ReactNode;
  previewFill?: boolean;
  timelineOnly?: boolean;
  /** Hide the inline properties column (it's relocated to the right-side sidebar). */
  propertiesInSidebar?: boolean;
  selectedShapeId?: string | null;
  onSelectionChange?: (selectedId: string | null, kind: "element" | "group" | null) => void;
  toolbarRightSlot?: ReactNode;
} & VideoEditorWorkspaceSlots) {
  const { state, dispatch } = useEditorState();
  const t = useScopedI18n("editor");
  const [propertiesCollapsed, setPropertiesCollapsed] = useState(false);
  const tr = useVideoEditorI18n();
  const media = useMediaImport(onUploadBackground);
  const [binCollapsed, setBinCollapsed] = useState(false);
  const importFailed = !!media.feedback;
  useEffect(() => {
    if (importFailed) setBinCollapsed(false);
  }, [importFailed]);
  const [requestedZoom, setViewZoom] = useState(1);
  const cropping = !!state.cropEditingId && state.cropEditingId === state.selectedElementId;
  const viewZoom = cropping ? 1 : requestedZoom;
  const [muted, setMuted] = useState(false);
  const [safe, setSafe] = useState(false);
  const [dragging, setDragging] = useState(false);
  const previewContainerRef = useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const liveViewRef = useRef<VideoEditorViewState>(null);
  liveViewRef.current = {
    selectedElementId: state.selectedElementId,
    selectedAudioTrackId: state.selectedAudioTrackId,
    selectedGroupId: state.selectedGroupId,
    currentFrame: state.isPlaying ? getPlaybackClockFrame() : state.currentFrame,
    fps: state.config.fps,
  };
  useEffect(() => {
    if (liveViewRef.current) onViewStateChange?.(liveViewRef.current);
  }, [
    onViewStateChange,
    state.selectedElementId,
    state.selectedAudioTrackId,
    state.selectedGroupId,
    state.currentFrame,
    state.config.fps,
    state.isPlaying,
  ]);
  useEffect(
    () =>
      subscribePlaybackClock((currentFrame) => {
        if (liveViewRef.current) onViewStateChange?.({ ...liveViewRef.current, currentFrame });
      }),
    [onViewStateChange]
  );
  const toggleFullscreen = useCallback(() => {
    const el = previewContainerRef.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen?.();
    else el.requestFullscreen?.();
  }, []);
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(document.fullscreenElement === previewContainerRef.current);
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  // Canvas selection ⇄ timeline selection sync.
  useExternalSelectionSync(selectedShapeId);
  useInternalSelectionNotify(selectedShapeId, onSelectionChange);

  const totalFrames = calculateTotalFrames(state.config);

  const handleFrameUpdate = useCallback(
    (frame: number) => {
      dispatch({ type: "SET_FRAME", frame });
    },
    [dispatch]
  );

  const handlePlayingChange = useCallback(
    (playing: boolean) => {
      dispatch({ type: "SET_PLAYING", playing });
    },
    [dispatch]
  );

  // Keyboard shortcuts
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (ownsEditorKey(e)) return;
      if (state.cropEditingId && e.key === "Escape" && !state.previewing) {
        e.preventDefault();
        dispatch({ type: "SET_CROP_EDITING", elementId: null });
        return;
      }

      const selected =
        state.config.elements.find((el) => el.id === state.selectedElementId) ??
        state.config.audioTracks?.find((a) => a.id === state.selectedAudioTrackId);
      const protectedSelection =
        state.selectedGroupId ||
        (state.selectedElementIds?.length ?? 0) > 1 ||
        state.config.tracks?.some((track) => track.locked && track.id === selected?.trackId);
      if (
        protectedSelection &&
        (e.key === "Delete" || e.key === "Backspace" || e.key === "s" || ((e.metaKey || e.ctrlKey) && e.key === "d"))
      ) {
        e.preventDefault();
        return;
      }
      if (e.key === " ") {
        e.preventDefault();
        if (!isEmptyComposition(state.config)) dispatch({ type: "SET_PLAYING", playing: !state.isPlaying });
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (state.selectedElementId) {
          dispatch({
            type: "DELETE_ELEMENT",
            elementId: state.selectedElementId,
          });
        } else if (state.selectedAudioTrackId) {
          dispatch({
            type: "DELETE_AUDIO_TRACK",
            trackId: state.selectedAudioTrackId,
          });
        }
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) {
          dispatch({ type: "REDO" });
        } else {
          dispatch({ type: "UNDO" });
        }
      } else if ((e.metaKey || e.ctrlKey) && e.key === "d") {
        e.preventDefault();
        // Duplicate selected element
        if (state.selectedElementId) {
          dispatch({
            type: "DUPLICATE_ELEMENT",
            elementId: state.selectedElementId,
          });
        }
      } else if (e.key === "s" && !e.metaKey && !e.ctrlKey) {
        // Split at playhead (element or audio clip, whichever is selected)
        const atFrame = getSplitFrame(state, selected);
        if (atFrame === null) return;
        if (state.selectedElementId) {
          dispatch({
            type: "SPLIT_ELEMENT",
            elementId: state.selectedElementId,
            atFrame,
          });
        } else if (state.selectedAudioTrackId) {
          dispatch({
            type: "SPLIT_AUDIO_TRACK",
            trackId: state.selectedAudioTrackId,
            atFrame,
          });
        }
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        dispatch({
          type: "SET_FRAME",
          frame: Math.max(0, state.currentFrame - step),
        });
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        dispatch({
          type: "SET_FRAME",
          frame: Math.min(totalFrames - 1, state.currentFrame + step),
        });
      }
    },
    [dispatch, state, totalFrames]
  );

  useEffect(() => {
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  // NOTE: playback is driven by the Remotion Player (it self-plays and reports
  // frames into the transient playback clock — see usePlaybackClock). There is
  // deliberately NO RAF loop here: routing every frame through React state
  // re-rendered the entire editor tree at playback rate (the "7fps playback"
  // jank). React state only changes on scrub and on the pause commit.

  // Invoke preview render prop to keep playback state flowing even in timelineOnly mode
  const previewNode = preview({
    previewMuted: muted,
    config: state.config,
    isPlaying: state.isPlaying,
    currentFrame: state.currentFrame,
    totalFrames,
    onFrameUpdate: handleFrameUpdate,
    onPlayingChange: handlePlayingChange,
  });

  // ── Timeline-only mode: single-bar controls + timeline + properties ──
  const selectedEl = timelineOnly && state.selectedElementId
    ? state.config.elements.find((e) => e.id === state.selectedElementId)
    : undefined;
  const canSplit = useCanSplitAtPlayhead(state, selectedEl);
  if (timelineOnly) {
    const addAudioTrack = () => {
      const at: AudioTrack = {
        id: `audio-${Date.now()}`,
        name: uniqueName(
          t("timeline.audioTrack"),
          (state.config.audioTracks ?? []).map((a) => a.name)
        ),
        src: "",
        from: 0,
        duration: 90,
        trimStart: 0,
        volume: 1,
        fadeIn: 0,
        fadeOut: 0,
        playbackRate: 1,
      };
      dispatch({ type: "ADD_AUDIO_TRACK", track: at });
    };
    const addVideoTrack = () => {
      const tracks = state.config.tracks ?? [...DEFAULT_TRACKS];
      let n = 1;
      while (tracks.some((track) => track.id === "V" + n)) n++;
      const track: Track = { id: "V" + n, name: "V" + n, type: "video", locked: false, muted: false };
      dispatch({ type: "ADD_TRACK", track });
    };

    return (
      <div data-video-editor="" className="flex flex-col h-full bg-background text-foreground">
        {renderProperties?.(<PropertiesPanel onUploadBackground={onUploadBackground} />)}
        {/* Hidden preview node (keeps playback state synced) */}
        <div className="hidden">{previewNode}</div>

        {/* Main content: timeline + properties */}
        <div className="flex flex-1 min-h-0">
          {/* Left: playback bar + timeline */}
          <div className="flex-1 flex flex-col min-h-0">
            {/* Single control bar: play + timecode | speed + volume + add tracks + render */}
            <div className="flex items-center gap-2 h-9 px-3 shrink-0 border-b border-border bg-card/60 overflow-x-auto">
              <button
                type="button"
                onClick={() => dispatch({ type: "SET_PLAYING", playing: !state.isPlaying })}
                className={`h-7 w-7 shrink-0 rounded-md flex items-center justify-center transition-all duration-200 ${
                  state.isPlaying
                    ? "bg-primary/20 text-primary"
                    : "bg-muted hover:bg-accent text-foreground/90 hover:text-foreground dark:hover:text-white"
                }`}
              >
                {state.isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              </button>
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums whitespace-nowrap shrink-0">
                <LiveTimecode currentFrame={state.currentFrame} fps={state.config.fps} playing={state.isPlaying} />
                {" / "}
                {formatTimecode(totalFrames, state.config.fps)}
              </span>
              {/* Split button */}
              <div className="w-px h-4 bg-accent shrink-0" />
              <button
                type="button"
                disabled={!canSplit}
                onClick={() => {
                  const atFrame = getSplitFrame(state, selectedEl);
                  if (selectedEl && atFrame !== null) {
                    dispatch({ type: "SPLIT_ELEMENT", elementId: selectedEl.id, atFrame });
                  }
                }}
                className={`h-7 w-7 shrink-0 rounded-md bg-muted hover:bg-accent border border-border hover:border-input dark:hover:border-white/[0.15] transition-all duration-200 flex items-center justify-center ${!canSplit ? "opacity-30 pointer-events-none" : ""}`}
                title={t("timeline.splitAtPlayhead")}
              >
                <Scissors className="h-3.5 w-3.5 text-muted-foreground" />
              </button>
              <div className="flex-1" />
              <SpeedControl />
              <Volume2 className="h-3 w-3 text-muted-foreground/70 shrink-0" />
              <div className="w-px h-4 bg-accent shrink-0" />
              <button
                type="button"
                onClick={addAudioTrack}
                className="h-7 w-7 shrink-0 rounded-md bg-muted hover:bg-accent border border-border hover:border-input dark:hover:border-white/[0.15] transition-all duration-200 flex items-center justify-center"
                title={t("timeline.addAudioTrack")}
              >
                <Music className="h-3.5 w-3.5 text-muted-foreground" />
              </button>
              <button
                type="button"
                onClick={addVideoTrack}
                className="h-7 w-7 shrink-0 rounded-md bg-muted hover:bg-accent border border-border hover:border-input dark:hover:border-white/[0.15] transition-all duration-200 flex items-center justify-center"
                title={t("timeline.addVideoTrack")}
              >
                <Layers className="h-3.5 w-3.5 text-muted-foreground" />
              </button>
              {previewActions && <div className="sticky right-0 ml-auto shrink-0 bg-card">{previewActions}</div>}
            </div>

            {/* Timeline fills remaining space */}
            <div className="flex-1 min-h-0">
              <Timeline />
            </div>
          </div>

          {/* Right: Properties — hidden when relocated to the right-side sidebar */}
          {!propertiesInSidebar && !renderProperties && (
            <div
              className={`shrink-0 border-l border-border transition-all duration-200 ${propertiesCollapsed ? "w-8" : "w-72"}`}
            >
              {propertiesCollapsed ? (
                <div className="flex items-center h-9 px-1 border-b border-border">
                  <button
                    type="button"
                    onClick={() => setPropertiesCollapsed(false)}
                    className="h-6 w-6 rounded flex items-center justify-center hover:bg-accent text-muted-foreground hover:text-muted-foreground dark:hover:text-white/60 transition-colors"
                  >
                    <PanelRightOpen className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <PropertiesPanel
                  onUploadBackground={onUploadBackground}
                  collapseButton={
                    <button
                      type="button"
                      onClick={() => setPropertiesCollapsed(true)}
                      className="h-6 w-6 rounded flex items-center justify-center hover:bg-accent text-muted-foreground hover:text-muted-foreground dark:hover:text-white/60 transition-colors"
                    >
                      <PanelRightClose className="h-3.5 w-3.5" />
                    </button>
                  }
                />
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // The timeline is a sibling of all three columns, including in compact windows.
  const showInspector = !propertiesInSidebar && !renderProperties;
  const empty = isEmptyComposition(state.config);
  const showSettings = () => {
    dispatch({ type: "SELECT_ELEMENT", elementId: null });
    setPropertiesCollapsed(false);
  };
  const reduced = binCollapsed || propertiesCollapsed;
  return (
    <div
      data-video-editor=""
      className="tve-desktop"
      data-drag={dragging || undefined}
      onDragOver={(e) => {
        if (onUploadBackground && e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        if (onUploadBackground && e.dataTransfer.files.length) {
          e.preventDefault();
          setDragging(false);
          void media.append(Array.from(e.dataTransfer.files));
        }
      }}
    >
      {renderProperties?.(<PropertiesPanel onUploadBackground={onUploadBackground} />)}
      <EditorHeader
        status={saveStatus}
        actions={previewActions}
        compact={reduced}
        settings={showSettings}
        toggle={() => {
          setBinCollapsed(!reduced);
          setPropertiesCollapsed(!reduced);
        }}
      />
      <ResizablePanelGroup direction="vertical" className="flex-1 min-h-0">
        <ResizablePanel defaultSize={66.5} minSize={30}>
          <div className="tve-workspace">
            <div className="tve-bin-column" hidden={binCollapsed}>
              <MediaBin
                files={mediaFiles}
                upload={onUploadBackground}
                onCollapse={() => setBinCollapsed(true)}
                importButton={onUploadBackground && media.trigger}
                importFeedback={media.feedback}
              />
            </div>
            {binCollapsed && (
              <button type="button" className="tve-expand" title={tr("bin")} onClick={() => setBinCollapsed(false)}>
                <PanelLeftOpen size={16} />
              </button>
            )}
            <div className="tve-view" ref={previewContainerRef}>
              {!isFullscreen && (
                <PreviewHeader
                  slot={previewTopLeftSlot}
                  cropping={cropping}
                  zoom={viewZoom}
                  setZoom={setViewZoom}
                  safe={safe}
                  setSafe={setSafe}
                />
              )}
              <div
                className="tve-stage"
                data-fill={previewFill || undefined}
                onMouseDown={(e) => {
                  if (e.target === e.currentTarget) showSettings();
                }}
              >
                <div
                  className="tve-frame"
                  data-safe={(safe && !cropping) || undefined}
                  style={{
                    aspectRatio: state.config.width / state.config.height,
                    width: previewFill
                      ? 100 * viewZoom + "%"
                      : "min(" +
                        100 * viewZoom +
                        "cqw, " +
                        (100 * viewZoom * state.config.width) / state.config.height +
                        "cqh)",
                    height: previewFill ? 100 * viewZoom + "%" : undefined,
                  }}
                >
                  {previewNode}
                  {empty && onUploadBackground && (
                    <button type="button" className="tve-welcome" onClick={media.choose} disabled={media.active}>
                      <span>
                        <Clapperboard size={34} strokeWidth={1.65} />
                      </span>
                      <b>{tr("startWithMedia")}</b>
                      <small>{tr("dragHere")}</small>
                      <strong>
                        <Plus size={15} />
                        {tr("importMedia")}
                      </strong>
                    </button>
                  )}
                </div>
              </div>
              <Transport
                muted={muted}
                onMute={() => setMuted(!muted)}
                fullscreen={isFullscreen}
                onFullscreen={toggleFullscreen}
              />
            </div>
            {showInspector &&
              (propertiesCollapsed ? (
                <button
                  type="button"
                  className="tve-expand"
                  title={tr("showInspector")}
                  onClick={() => setPropertiesCollapsed(false)}
                >
                  <PanelRightOpen size={16} />
                </button>
              ) : (
                <div className="tve-properties-column">
                  <PropertiesPanel
                    showLibrary={false}
                    onUploadBackground={onUploadBackground}
                    collapseButton={
                      <button
                        type="button"
                        className="tve-icon"
                        title={tr("hideInspector")}
                        onClick={() => setPropertiesCollapsed(true)}
                      >
                        <PanelRightClose />
                      </button>
                    }
                  />
                </div>
              ))}
          </div>
        </ResizablePanel>
        <ResizableHandle className="tve-resize" />
        <ResizablePanel defaultSize={33.5} minSize={16} maxSize={60}>
          <div className="tve-timeline">
            <Toolbar rightSlot={toolbarRightSlot} />
            <div className="flex-1 min-h-0">
              <Timeline markersInToolbar />
            </div>
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
      {dragging && (
        <div className="tve-drop">
          <FileVideo2 />
          {tr("dropHere")}
        </div>
      )}
    </div>
  );
}

// Public API
// ---------------------------------------------------------------------------

export interface VideoEditorProps extends VideoEditorWorkspaceSlots {
  config: VideoStudioConfig;
  /** Canvas-backed mode: document edits are routed here (single source of
   * truth = tldraw). When omitted the editor owns the config in memory. */
  commands?: VideoEditorCommands;
  preview: (playback: PreviewPlaybackState) => ReactNode;
  /** Fill the entire center area instead of the aspect-video box */
  previewFill?: boolean;
  /** Show only playback controls + timeline, hiding preview/layers/properties */
  timelineOnly?: boolean;
  /** Hide the inline properties column (relocated to the editor's right-side sidebar). */
  propertiesInSidebar?: boolean;
  /** External selected shape ID from canvas — syncs canvas selection → timeline highlight */
  selectedShapeId?: string | null;
  /** Callback when timeline selection changes internally (for timeline → canvas sync) */
  onSelectionChange?: (selectedId: string | null, kind: "element" | "group" | null) => void;
  /** Extra content rendered in the right section of the top Toolbar (e.g. export button). */
  toolbarRightSlot?: ReactNode;
}

export function VideoEditor({
  config,
  commands,
  preview,
  previewFill,
  timelineOnly,
  propertiesInSidebar,
  selectedShapeId,
  onSelectionChange,
  toolbarRightSlot,
  renderProperties,
  previewTopLeftSlot,
  previewActions,
  onUploadBackground,
  onViewStateChange,
  saveStatus,
  mediaFiles,
}: VideoEditorProps) {
  const inner = (
    <EditorInner
      preview={preview}
      previewFill={previewFill}
      timelineOnly={timelineOnly}
      propertiesInSidebar={propertiesInSidebar}
      selectedShapeId={selectedShapeId}
      onSelectionChange={onSelectionChange}
      toolbarRightSlot={toolbarRightSlot}
      renderProperties={renderProperties}
      previewTopLeftSlot={previewTopLeftSlot}
      previewActions={previewActions}
      onUploadBackground={onUploadBackground}
      onViewStateChange={onViewStateChange}
      saveStatus={saveStatus}
      mediaFiles={mediaFiles}
    />
  );
  if (commands) {
    return (
      <ControlledEditorProvider config={config} commands={commands}>
        {inner}
      </ControlledEditorProvider>
    );
  }
  return <EditorProvider initialConfig={config}>{inner}</EditorProvider>;
}
