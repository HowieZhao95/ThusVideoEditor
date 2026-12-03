"use client";

import { useEffect, useCallback, useRef, useState, type ReactNode } from "react";
import { Play, Pause, Volume2, Music, Layers, Scissors, PanelRightClose, PanelRightOpen } from "lucide-react";
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
} from "./ui/resizable";
import { useScopedI18n as _useScopedI18n } from "./i18n";
import {
  ControlledEditorProvider,
  EditorProvider,
  useEditorState,
} from "./hooks/useEditorState";
import { getPlaybackClockFrame, subscribePlaybackClock } from "./hooks/usePlaybackClock";
import type { VideoEditorCommands } from "./commands";
import {
  useExternalSelectionSync,
  useInternalSelectionNotify,
} from "./hooks/useEditorExternalSync";

const useScopedI18n = _useScopedI18n as (scope: string) => (key: string, params?: Record<string, unknown>) => string;
import { Toolbar } from "./Toolbar";
import { PropertiesPanel } from "./PropertiesPanel";
import { Timeline } from "./Timeline";
import { SpeedControl } from "./SpeedControl";
import { LiveTimecode, formatTimecode } from "./Timecode";
import { DEFAULT_TRACKS, calculateTotalFrames, type AudioTrack, type Track, type VideoStudioConfig } from "./types";

// ---------------------------------------------------------------------------
// Playback state passed to the preview render prop
// ---------------------------------------------------------------------------

export interface PreviewPlaybackState {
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
  }, [onViewStateChange, state.selectedElementId, state.selectedAudioTrackId, state.selectedGroupId, state.currentFrame, state.config.fps, state.isPlaying]);
  useEffect(() => subscribePlaybackClock((currentFrame) => {
    if (liveViewRef.current) onViewStateChange?.({ ...liveViewRef.current, currentFrame });
  }), [onViewStateChange]);
  const toggleFullscreen = useCallback(() => {
    const el = previewContainerRef.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen?.();
    else el.requestFullscreen?.();
  }, []);
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(!!document.fullscreenElement);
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
    [dispatch],
  );

  const handlePlayingChange = useCallback(
    (playing: boolean) => {
      dispatch({ type: "SET_PLAYING", playing });
    },
    [dispatch],
  );

  // Keyboard shortcuts
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      // Form controls and modal pickers own their keyboard navigation.
      const target = e.target as HTMLElement;
      if (e.defaultPrevented || e.isComposing || target.isContentEditable ||
        target.closest?.("input, textarea, select, [role=textbox], [aria-modal=true]") ||
        (e.key === " " && target.closest?.("button, a, [role=button]"))) {
        return;
      }

      if (e.key === " ") {
        e.preventDefault();
        dispatch({ type: "SET_PLAYING", playing: !state.isPlaying });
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
      } else if ((e.metaKey || e.ctrlKey) && e.key === "z") {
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
        if (state.selectedElementId) {
          dispatch({
            type: "SPLIT_ELEMENT",
            elementId: state.selectedElementId,
            atFrame: state.currentFrame,
          });
        } else if (state.selectedAudioTrackId) {
          dispatch({
            type: "SPLIT_AUDIO_TRACK",
            trackId: state.selectedAudioTrackId,
            atFrame: state.currentFrame,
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
          frame: state.currentFrame + step,
        });
      }
    },
    [dispatch, state],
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
    config: state.config,
    isPlaying: state.isPlaying,
    currentFrame: state.currentFrame,
    totalFrames,
    onFrameUpdate: handleFrameUpdate,
    onPlayingChange: handlePlayingChange,
  });

  // ── Timeline-only mode: single-bar controls + timeline + properties ──
  if (timelineOnly) {
    const addAudioTrack = () => {
      const at: AudioTrack = {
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
      dispatch({ type: "ADD_AUDIO_TRACK", track: at });
    };
    const addVideoTrack = () => {
      const tracks = state.config.tracks ?? [...DEFAULT_TRACKS];
      const videoCount = tracks.filter((t) => t.type === "video").length;
      const t: Track = { id: `V${videoCount + 1}`, name: `NewTimeline${videoCount + 1}`, type: "video", locked: false, muted: false };
      dispatch({ type: "ADD_TRACK", track: t });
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
                onClick={() =>
                  dispatch({ type: "SET_PLAYING", playing: !state.isPlaying })
                }
                className={`h-7 w-7 shrink-0 rounded-md flex items-center justify-center transition-all duration-200 ${
                  state.isPlaying
                    ? "bg-primary/20 text-primary"
                    : "bg-muted hover:bg-accent text-foreground/90 hover:text-foreground dark:hover:text-white"
                }`}
              >
                {state.isPlaying ? (
                  <Pause className="h-3.5 w-3.5" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
              </button>
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums whitespace-nowrap shrink-0">
                <LiveTimecode
                  currentFrame={state.currentFrame}
                  fps={state.config.fps}
                  playing={state.isPlaying}
                />
                {" / "}
                {formatTimecode(totalFrames, state.config.fps)}
              </span>
              {/* Split button */}
              {(() => {
                const selectedEl = state.selectedElementId
                  ? state.config.elements.find((e) => e.id === state.selectedElementId)
                  : undefined;
                const canSplit = selectedEl
                  ? state.currentFrame > selectedEl.from && state.currentFrame < selectedEl.from + selectedEl.duration
                  : false;
                return (
                  <>
                    <div className="w-px h-4 bg-accent shrink-0" />
                    <button
                      type="button"
                      disabled={!canSplit}
                      onClick={() => {
                        if (selectedEl) {
                          dispatch({ type: "SPLIT_ELEMENT", elementId: selectedEl.id, atFrame: state.currentFrame });
                        }
                      }}
                      className={`h-7 w-7 shrink-0 rounded-md bg-muted hover:bg-accent border border-border hover:border-input dark:hover:border-white/[0.15] transition-all duration-200 flex items-center justify-center ${!canSplit ? "opacity-30 pointer-events-none" : ""}`}
                      title={t("timeline.splitAtPlayhead")}
                    >
                      <Scissors className="h-3.5 w-3.5 text-muted-foreground" />
                    </button>
                  </>
                );
              })()}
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
          <div className={`shrink-0 border-l border-border transition-all duration-200 ${propertiesCollapsed ? "w-8" : "w-72"}`}>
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
              <PropertiesPanel onUploadBackground={onUploadBackground} collapseButton={
                <button
                  type="button"
                  onClick={() => setPropertiesCollapsed(true)}
                  className="h-6 w-6 rounded flex items-center justify-center hover:bg-accent text-muted-foreground hover:text-muted-foreground dark:hover:text-white/60 transition-colors"
                >
                  <PanelRightClose className="h-3.5 w-3.5" />
                </button>
              } />
            )}
          </div>
          )}
        </div>
      </div>
    );
  }

  // ── Full editor mode ────────────────────────────────────────────────────
  return (
    <div data-video-editor="" className="flex flex-col h-full bg-background text-foreground">
      {renderProperties?.(<PropertiesPanel onUploadBackground={onUploadBackground} />)}
      {/* Vertical resizable: main area + timeline */}
      <ResizablePanelGroup direction="vertical" className="flex-1 min-h-0">
        {/* Main area: preview + properties */}
        <ResizablePanel defaultSize={72} minSize={30}>
          <div className="flex h-full min-h-0">
            {/* Center: Preview + playback controls */}
            <div className="flex-1 flex flex-col min-h-0 bg-background">
              <div ref={previewContainerRef} className={`relative flex-1 min-h-0 bg-background ${previewFill ? "overflow-hidden" : "flex items-center justify-center p-6"}`}>
                {(previewTopLeftSlot || previewActions) && (
                  <div
                    className="pointer-events-none absolute right-3 top-3 z-20 flex flex-wrap items-start gap-2"
                    style={{ left: "calc(0.75rem + var(--canvas-controls-start-inset, 0px))" }}
                  >
                    {previewTopLeftSlot && <div className="pointer-events-auto min-w-0">{previewTopLeftSlot}</div>}
                    {previewActions && (
                      <div className="pointer-events-auto ml-auto max-w-full rounded-lg border border-border bg-background/90 p-1 backdrop-blur-sm">
                        {previewActions}
                      </div>
                    )}
                  </div>
                )}
                {previewFill ? (
                  <div className="w-full h-full overflow-hidden">
                    {previewNode}
                  </div>
                ) : (
                  <div
                    className="max-w-4xl max-h-full bg-black rounded-xl border border-border shadow-2xl ring-1 ring-white/[0.04] overflow-hidden"
                    style={{
                      aspectRatio: `${state.config.width} / ${state.config.height}`,
                      // Portrait frames are height-constrained (width follows the ratio);
                      // landscape frames are width-constrained. Picking the right axis lets
                      // the box hug the composition instead of pillar-/letter-boxing it.
                      ...(state.config.height > state.config.width
                        ? { height: "100%" }
                        : { width: "100%" }),
                    }}
                  >
                    {previewNode}
                  </div>
                )}
              </div>

            </div>

            {/* Right: Properties (collapsible) */}
            {!propertiesInSidebar && !renderProperties && <div className={`shrink-0 border-l border-border transition-all duration-200 ${propertiesCollapsed ? "w-8" : "w-72"}`}>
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
                <PropertiesPanel onUploadBackground={onUploadBackground} collapseButton={
                  <button
                    type="button"
                    onClick={() => setPropertiesCollapsed(true)}
                    className="h-6 w-6 rounded flex items-center justify-center hover:bg-accent text-muted-foreground hover:text-muted-foreground dark:hover:text-white/60 transition-colors"
                  >
                    <PanelRightClose className="h-3.5 w-3.5" />
                  </button>
                } />
              )}
            </div>}
          </div>
        </ResizablePanel>

        {/* Resize handle */}
        <ResizableHandle className="bg-accent hover:bg-primary/30 transition-colors duration-150" />

        {/* Bottom: Toolbar + Timeline (resizable) */}
        <ResizablePanel defaultSize={28} minSize={16} maxSize={60}>
          <div className="flex flex-col h-full">
            <Toolbar rightSlot={toolbarRightSlot} onToggleFullscreen={toggleFullscreen} isFullscreen={isFullscreen} />
            <div className="flex-1 min-h-0">
              <Timeline />
            </div>
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );
}

// ---------------------------------------------------------------------------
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
