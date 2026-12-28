"use client";

/**
 * VideoEditorLite — standalone browser-only video editor.
 *
 * Wraps VideoEditor with:
 *   - VideoPreviewRenderer  : real HTML/DOM compositor driven by a RAF loop.
 *   - Browser-local MP4, WebM, MP3 and WAV export.
 *
 * No server, no tldraw, no Remotion dependency.
 * Replaces the FCPXML Pro export that requires the tldraw editor context.
 */

import {
  ArrowUpFromLine,
  CheckCircle2,
  Download,
  FileAudio,
  FileVideo,
  Loader2,
  Monitor,
  RotateCcw,
  WandSparkles,
  X,
} from "lucide-react";
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "./ui/dialog";
import { InlineName } from "./ui/inline-name";
import { formatTimecode } from "./Timecode";
import { exportName, projectName } from "./lib/editor-names";
import { useEditorState } from "./hooks/useEditorState";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { exportVideo, exportVideoToStream } from "./browser-webm-export";
import type { VideoExportSink } from "./lib/video-export-stream";
import { CanvasInteractionOverlay } from "./CanvasInteractionOverlay";
import { ImportMediaButton } from "./import-media-button";
import { ClipMediaHostContext } from "./clip-time-controls";
import { NarrationTasks } from "./extensions";
import { MulticamControls } from "./multicam-controls";
import { visibleHtmlLayers } from "./lib/video-export-preflight";
import { getVideoBitrate } from "./lib/browser-webm-export";
import { prepareMp4AudioEncoder } from "./lib/mp4-audio-encoder";
import { hasAudibleSources, withMutedTrackVolumes } from "./lib/track-audio";
import { prepareVideoExportAudio } from "./lib/video-export-audio-policy";
import type { AudioFileOptions } from "./lib/export-audio-file";
import { calculateTotalFrames, isEmptyComposition, type VideoStudioConfig } from "./types";
import { VideoEditor, type VideoEditorProps } from "./VideoEditor";
import { VideoPreviewRenderer } from "./VideoPreviewRenderer";
import { useVideoEditorI18n } from "./useVideoEditorI18n";

// ── Canvas export ─────────────────────────────────────────────────────────────

type VideoFormat = "webm" | "mp4";
type AudioFormat = "wav" | "mp3";
type Delivery = { name: string; summary: string; destination: "canvas" | "download"; audioOnly: boolean };
type ExportState =
  | { status: "idle" }
  | { status: "exporting"; progress: number; delivery: Delivery }
  | { status: "done"; delivery: Delivery }
  | { status: "error"; message: string; pickerBlocked?: boolean };

function outputSettings(config: VideoStudioConfig, resolution: number, fps: number) {
  const ratio = resolution / Math.min(config.width, config.height);
  const scale = (n: number) => (resolution ? Math.max(2, Math.round((n * ratio) / 2) * 2) : n);
  return { width: scale(config.width), height: scale(config.height), fps: fps || config.fps };
}

function videoSummary({ width, height, fps }: { width: number; height: number; fps: number }) {
  return width + " × " + height + "  ·  " + fps + " fps";
}

type Mp4Issue = "exportNoAVC" | "exportNoAAC" | null;

// Match the encoder's actual output settings, including stereo AAC for an audible mix.
// Silent sources can still export MP4 on browsers with H.264 but no AAC encoder.
async function checkMp4(
  config: VideoStudioConfig,
  video: { width: number; height: number; bitrate: number },
  signal: AbortSignal
): Promise<Mp4Issue> {
  const bunny = await import("mediabunny");
  if (!(await bunny.canEncodeVideo("avc", video))) return "exportNoAVC";
  if (!hasAudibleSources(config)) return null;
  if (!hasAudibleSources({ ...config, elements: [] })) {
    // A video with volume enabled can still be silent. Check metadata before
    // loading a software encoder for a project that has no soundtrack.
    signal.throwIfAborted();
    const sources = await prepareVideoExportAudio(withMutedTrackVolumes(config), signal, { streamVideo: true });
    if (!hasAudibleSources(sources)) return null;
  }
  signal.throwIfAborted();
  return await prepareMp4AudioEncoder(bunny) ? null : "exportNoAAC";
}

function useMp4Check(
  enabled: boolean,
  config: VideoStudioConfig,
  output: ReturnType<typeof outputSettings>,
  quality: number
) {
  const { width, height } = output;
  const bitrate = Math.round(getVideoBitrate(output) * quality);
  const request = useMemo(
    () => (enabled ? { config, video: { width, height, bitrate } } : null),
    [enabled, config, width, height, bitrate]
  );
  const [result, setResult] = useState<{ request: typeof request; issue: Mp4Issue }>();
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const settle = (issue: Mp4Issue) => {
      if (!controller.signal.aborted) setResult({ request, issue });
    };
    // An inconclusive probe must not suppress the encoder's normal export attempt.
    checkMp4(request.config, request.video, controller.signal).then(settle, () => settle(null));
    return () => controller.abort();
  }, [request]);
  if (!request) return null;
  return result?.request === request ? result.issue : "exportChecking";
}

function Choices<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (next: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="tve-segments">
      {options.map(([option, caption]) => (
        <button type="button" key={option} aria-pressed={option === value} onClick={() => onChange(option)}>
          {caption}
        </button>
      ))}
    </div>
  );
}

// Keep the in-flight delivery alive across document changes, but cancel it
// when the workspace closes. Only export controls subscribe to progress.
function useExportSession() {
  const [exportState, setExportState] = useState<ExportState>({ status: "idle" });
  const controllerRef = useRef<AbortController | null>(null);
  useEffect(() => () => controllerRef.current?.abort(), []);
  return { exportState, setExportState, controllerRef };
}

const ExportContext = createContext<ReturnType<typeof useExportSession> | null>(null);

function ExportScope({ children }: { children: ReactNode }) {
  const session = useExportSession();
  return <ExportContext.Provider value={session}>{children}</ExportContext.Provider>;
}

function ExportButton({
  configRef,
  onExport,
  openExportStream,
  onStreamExport,
}: {
  configRef: React.RefObject<VideoStudioConfig>;
  onExport?: VideoEditorLiteProps["onExport"];
  openExportStream?: (mimeType: string) => Promise<VideoExportSink & { finish(): Promise<string> }>;
  onStreamExport?: (path: string, mimeType: string, config: VideoStudioConfig) => void | Promise<void>;
}) {
  const t = useVideoEditorI18n();
  const {
    state: { config, currentFrame, isPlaying },
    dispatch,
  } = useEditorState();
  const session = useContext(ExportContext);
  if (!session) throw new Error("Missing video export scope");
  const { exportState, setExportState, controllerRef } = session;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [customName, setCustomName] = useState("");
  const [audioOnly, setAudioOnly] = useState(false);
  const [videoFormat, setVideoFormat] = useState<VideoFormat>("mp4");
  const [audioFormat, setAudioFormat] = useState<AudioFormat>("mp3");
  const [sampleRate, setSampleRate] = useState<NonNullable<AudioFileOptions["sampleRate"]>>(48000);
  const [bitrate, setBitrate] = useState<NonNullable<AudioFileOptions["bitrate"]>>(192000);
  const [quality, setQuality] = useState(1);
  const [videoDestination, setVideoDestination] = useState<"download" | "canvas">("download");
  const [resolution, setResolution] = useState(0);
  const [outputFps, setOutputFps] = useState(0);
  const format = audioOnly ? audioFormat : videoFormat;
  const canvasAvailable = !audioOnly && !!(onExport || (openExportStream && onStreamExport));
  const destination = canvasAvailable ? videoDestination : "download";
  const blocked = settingsOpen && !audioOnly ? visibleHtmlLayers(config, outputFps || config.fps) : [];
  const audioSummary = sampleRate / 1000 + " kHz" + (audioFormat === "mp3" ? "  ·  " + bitrate / 1000 + " kb/s" : "");
  const automatic = projectName(config, t("untitledProject"));
  const fileName = exportName(customName || automatic, format);
  const output = outputSettings(config, resolution, outputFps);
  const summary = audioOnly ? audioSummary : videoSummary(output);
  const empty = isEmptyComposition(config);
  const totalFrames = empty ? 0 : calculateTotalFrames(config);
  const duration = formatTimecode(totalFrames, config.fps);
  const isExporting = exportState.status === "exporting";
  const isDone = exportState.status === "done";
  const pickerBlocked = exportState.status === "error" && !!exportState.pickerBlocked && destination === "download";
  const progress = isExporting ? Math.round(exportState.progress * 100) : 0;
  const mp4Issue = useMp4Check(
    settingsOpen && !empty && format === "mp4" && !isExporting && !isDone && !blocked.length,
    config,
    output,
    quality
  );
  const exportDisabled = empty || !!blocked.length || !!mp4Issue;

  const handleExport = useCallback(
    async (browserDownload = false) => {
      const config = configRef.current;
      if (
        exportDisabled ||
        controllerRef.current ||
        !config ||
        (!audioOnly && visibleHtmlLayers(config, outputFps || config.fps).length)
      )
        return;
      // The host can update the project during a render. Keep the progress and completion
      // information tied to the same immutable document used by the encoder.
      const output = outputSettings(config, resolution, outputFps);
      const delivery: Delivery = {
        destination,
        audioOnly,
        name: exportName(customName || projectName(config, t("untitledProject")), format),
        summary:
          (audioOnly ? audioSummary : videoSummary(output)) +
          "  ·  " +
          formatTimecode(calculateTotalFrames(config), config.fps),
      };
      setExportState({ status: "exporting", progress: 0, delivery });
      const controller = new AbortController();
      controllerRef.current = controller;
      try {
        const settings = {
          format,
          ...(audioOnly && { audio: { sampleRate, bitrate } }),
          quality,
          output,
          signal: controller.signal,
          onProgress: (p: number) => {
            if (!controller.signal.aborted) setExportState({ status: "exporting", progress: p, delivery });
          },
        };
        const renderedConfig = {
          ...config,
          ...output,
          duration: Math.ceil((calculateTotalFrames(config) * output.fps) / config.fps),
        };
        const picker = (
          window as typeof window & {
            showSaveFilePicker?: (options: { suggestedName: string }) => Promise<{
              createWritable(): Promise<{
                write(data: { type: "write"; position: number; data: Uint8Array }): Promise<void>;
                close(): Promise<void>;
                abort(): Promise<void>;
              }>;
            }>;
          }
        ).showSaveFilePicker;
        if (destination === "download" && picker && !browserDownload) {
          const file = await picker
            .call(window, { suggestedName: delivery.name })
            .then((handle) => handle.createWritable())
            .catch((reason: unknown) => {
              if (
                reason instanceof DOMException &&
                ["NotAllowedError", "SecurityError", "NotSupportedError"].includes(reason.name)
              )
                return null;
              throw reason;
            });
          if (!file) {
            if (!controller.signal.aborted) setExportState({ status: "error", message: "", pickerBlocked: true });
            return;
          }
          let aborted = false;
          const sink: VideoExportSink = {
            write: (data, position) => file.write({ type: "write", position, data }),
            abort: async () => {
              if (!aborted) {
                aborted = true;
                await file.abort();
              }
            },
          };
          try {
            controller.signal.throwIfAborted();
            await exportVideoToStream(config, settings, sink);
            controller.signal.throwIfAborted();
            await file.close();
          } catch (error) {
            await sink.abort().catch(() => undefined);
            throw error;
          }
        } else if (destination === "canvas" && openExportStream && onStreamExport) {
          const mimeType = `video/${format}`;
          const sink = await openExportStream(mimeType);
          try {
            controller.signal.throwIfAborted();
            await exportVideoToStream(config, settings, sink);
            controller.signal.throwIfAborted();
            const path = await sink.finish();
            controller.signal.throwIfAborted();
            await onStreamExport(path, mimeType, renderedConfig);
          } catch (error) {
            await sink.abort();
            throw error;
          }
        } else {
          const blob = await exportVideo(config, settings);
          controller.signal.throwIfAborted();

          if (destination === "canvas" && onExport) {
            await onExport(blob, blob.type, renderedConfig, controller.signal);
            controller.signal.throwIfAborted();
          } else {
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = delivery.name;
            a.click();
            URL.revokeObjectURL(url);
          }
        }
        if (!controller.signal.aborted) setExportState({ status: "done", delivery });
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
          if (controllerRef.current === controller) setExportState({ status: "idle" });
          return;
        }
        setExportState({
          status: "error",
          message: err instanceof Error ? err.message : t("exportFailed"),
        });
      } finally {
        if (controllerRef.current === controller) controllerRef.current = null;
      }
    },
    [
      audioOnly,
      audioSummary,
      bitrate,
      configRef,
      customName,
      destination,
      exportDisabled,
      format,
      onExport,
      onStreamExport,
      openExportStream,
      outputFps,
      quality,
      resolution,
      sampleRate,
      t,
    ]
  );

  const changeOpen = (open: boolean) => {
    if (open && isPlaying) dispatch({ type: "SET_PLAYING", playing: false });
    if (!open && !isExporting) setExportState({ status: "idle" });
    setSettingsOpen(open);
  };
  const cancel = () => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setExportState({ status: "idle" });
  };
  const clearError = () => {
    if (exportState.status === "error") setExportState({ status: "idle" });
  };
  const delivery = isExporting || isDone ? exportState.delivery : null;
  const FileIcon = (delivery?.audioOnly ?? audioOnly) ? FileAudio : FileVideo;
  const completedLabel = t(delivery?.destination === "canvas" ? "renderedToCanvas" : "downloaded");
  const triggerLabel = isExporting ? progress + "%" : isDone ? completedLabel :
    exportState.status === "error" ? t("exportFailed") : t("exportMedia");

  return (
    <Dialog open={settingsOpen} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <button className="tve-primary tve-export-trigger" title={t("exportMediaDescription")} type="button">
          <ArrowUpFromLine size={15} />
          {settingsOpen ? t("exportMedia") : triggerLabel}
        </button>
      </DialogTrigger>
      <DialogContent
        className="tve-dialog tve-export"
        data-compact={isExporting || isDone || undefined}
        aria-describedby={undefined}
        aria-modal="true"
        showCloseButton={false}
        onEscapeKeyDown={(event) => {
          if (event.target instanceof HTMLInputElement) event.preventDefault();
        }}
      >
        <header>
          <DialogTitle>
            {isExporting
              ? t("exportProgress")
              : isDone
                ? completedLabel
                : t("exportTitle")}
          </DialogTitle>
          <DialogClose className="tve-icon" aria-label={t("closeExportSettings")}>
            <X />
          </DialogClose>
        </header>
        {isExporting || isDone ? (
          <div className="tve-delivery" role="status">
            <div>
              <FileIcon size={26} />
              <div>
                <strong>{exportState.delivery.name}</strong>
                <span>{exportState.delivery.summary}</span>
              </div>
              {isDone ? <CheckCircle2 size={22} /> : <span>{progress}%</span>}
            </div>
            {isExporting && <progress aria-label={t("exportProgress")} max={100} value={progress} />}
          </div>
        ) : (
          <>
            <div className="tve-export-body">
              <div className="tve-export-preview">
                <div aria-hidden="true" className="tve-export-frame" inert>
                  {settingsOpen && !blocked.length && (
                    <div style={{ aspectRatio: config.width / config.height }}>
                      <VideoPreviewRenderer
                        config={{ ...config, audioTracks: [] }}
                        currentFrame={currentFrame}
                        totalFrames={totalFrames}
                        previewMuted
                        isPlaying={false}
                        onPlayingChange={() => {}}
                        onFrameUpdate={() => {}}
                      />
                    </div>
                  )}
                  {!!blocked.length && <FileIcon size={30} />}
                </div>
                <div className="tve-export-name">
                  {destination === "download" ? (
                    <>
                      <InlineName
                        value={fileName.slice(0, -(format.length + 1))}
                        onChange={(name) => {
                          clearError();
                          setCustomName(name.replace(/\.(mp4|webm|mp3|wav)$/i, ""));
                        }}
                      />
                      <button
                        className="tve-auto-name"
                        type="button"
                        title={t("automaticName")}
                        disabled={!customName}
                        onClick={() => {
                          clearError();
                          setCustomName("");
                        }}
                      >
                        {customName ? <RotateCcw size={12} /> : <WandSparkles size={13} />}
                        {t("automaticName")}
                      </button>
                    </>
                  ) : (
                    <strong className="tve-truncate">{automatic}</strong>
                  )}
                  <time>{duration}</time>
                </div>
                <p>
                  {t("exportSource")}　{videoSummary(config)}
                </p>
              </div>
              <div
                className="tve-export-settings"
                onChangeCapture={clearError}
                onClickCapture={(event) => {
                  if ((event.target as HTMLElement).closest("button")) clearError();
                }}
              >
                <Choices
                  label={t("exportMediaDescription")}
                  value={audioOnly ? "audio" : "video"}
                  options={[
                    ["video", t("sectionVideo")],
                    ["audio", t("audioBin")],
                  ]}
                  onChange={(next) => setAudioOnly(next === "audio")}
                />
                <div>
                  <span>{t("exportFormat")}</span>
                  {audioOnly ? (
                    <Choices<AudioFormat>
                      value={audioFormat}
                      options={[
                        ["mp3", "MP3"],
                        ["wav", "WAV"],
                      ]}
                      label={t("exportFormat")}
                      onChange={setAudioFormat}
                    />
                  ) : (
                    <Choices<VideoFormat>
                      value={videoFormat}
                      options={[
                        ["mp4", "MP4"],
                        ["webm", "WebM"],
                      ]}
                      label={t("exportFormat")}
                      onChange={setVideoFormat}
                    />
                  )}
                </div>
                {audioOnly ? (
                  <>
                    <label>
                      <span>{t("exportAudioSampleRate")}</span>
                      <select
                        value={sampleRate}
                        onChange={(event) => setSampleRate(Number(event.target.value) as typeof sampleRate)}
                      >
                        {[32000, 44100, 48000].map((rate) => (
                          <option key={rate} value={rate}>
                            {rate / 1000} kHz
                          </option>
                        ))}
                      </select>
                    </label>
                    {format === "mp3" && (
                      <label>
                        <span>{t("exportAudioBitrate")}</span>
                        <select
                          value={bitrate}
                          onChange={(event) => setBitrate(Number(event.target.value) as typeof bitrate)}
                        >
                          {[128000, 192000, 256000, 320000].map((rate) => (
                            <option key={rate} value={rate}>
                              {rate / 1000} kb/s
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </>
                ) : (
                  <>
                    <label>
                      <span>{t("exportResolution")}</span>
                      <select value={resolution} onChange={(event) => setResolution(Number(event.target.value))}>
                        <option value={0}>
                          {Math.min(config.width, config.height)}p　{t("exportSource")}
                        </option>
                        {[720, 1080, 2160].map((size) => (
                          <option key={size} value={size}>
                            {size}p
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <span>{t("exportFps")}</span>
                      <select value={outputFps} onChange={(event) => setOutputFps(Number(event.target.value))}>
                        <option value={0}>
                          {config.fps} fps　{t("exportSource")}
                        </option>
                        {[24, 30, 60].map((rate) => (
                          <option key={rate} value={rate}>
                            {rate} fps
                          </option>
                        ))}
                      </select>
                    </label>
                    <div>
                      <span>{t("exportQuality")}</span>
                      <Choices<number>
                        label={t("exportQuality")}
                        value={quality}
                        options={[
                          [0.6, t("exportQualityStandard")],
                          [1, t("exportQualityHigh")],
                          [1.5, t("exportQualityMaximum")],
                        ]}
                        onChange={setQuality}
                      />
                    </div>
                  </>
                )}
                <label>
                  <span>{t("exportDestination")}</span>
                  {canvasAvailable ? (
                    <select
                      value={destination}
                      onChange={(event) => setVideoDestination(event.target.value as typeof destination)}
                    >
                      <option value="download">{t("exportDownload")}</option>
                      <option value="canvas">{t("renderToCanvas")}</option>
                    </select>
                  ) : (
                    <span className="tve-download">
                      <Download size={14} />
                      {t("exportDownload")}
                    </span>
                  )}
                </label>
              </div>
            </div>
            {empty && (
              <p role="status" className="tve-empty-export">
                {t("blankProject")}
              </p>
            )}
            {!!blocked.length && (
              <p role="alert">
                {t("exportHtmlLayers")} {blocked.join(", ")}
              </p>
            )}
            {mp4Issue && mp4Issue !== "exportChecking" && (
              <div role="alert" className="tve-codec-warning">
                <span>{t(mp4Issue)}</span>
                <button
                  type="button"
                  className="tve-export-secondary"
                  onClick={() => {
                    clearError();
                    setVideoFormat("webm");
                  }}
                >
                  {t("exportUseWebM")}
                </button>
              </div>
            )}
            {!mp4Issue && exportState.status === "error" && (
              <p role="alert">
                {t(
                  pickerBlocked
                    ? "nativeSaveUnavailable"
                    : /unavailable|cannot be encoded/i.test(exportState.message)
                      ? "exportUnavailable"
                      : "exportFailed"
                )}
              </p>
            )}
          </>
        )}
        <footer>
          {isExporting ? (
            <>
              <div className="tve-export-meta">
                <Loader2 size={15} className="animate-spin" />
                {t("exportLocal")}
              </div>
              <button className="tve-export-secondary" type="button" onClick={cancel}>
                {t("cancelExport")}
              </button>
            </>
          ) : isDone ? (
            <DialogClose className="tve-primary">{t("closeExportSettings")}</DialogClose>
          ) : (
            <>
              <div className="tve-export-meta">
                <Monitor size={15} />
                <span>
                  {t("exportOutput")}　{format.toUpperCase()} · {summary}
                </span>
              </div>
              <DialogClose className="tve-export-secondary">{t("closeExportSettings")}</DialogClose>
              {pickerBlocked && (
                <button
                  className="tve-export-secondary"
                  type="button"
                  disabled={exportDisabled}
                  onClick={() => void handleExport()}
                >
                  {t("exportRetry")}
                </button>
              )}
              <button
                disabled={exportDisabled}
                className="tve-primary"
                type="button"
                onClick={() => void handleExport(pickerBlocked)}
              >
                {mp4Issue === "exportChecking" ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : (
                  <Download size={15} />
                )}
                {t(
                  mp4Issue === "exportChecking"
                    ? "exportChecking"
                    : pickerBlocked
                      ? "useBrowserDownload"
                      : exportState.status === "error"
                        ? "exportRetry"
                        : "startExport"
                )}
              </button>
            </>
          )}
        </footer>
      </DialogContent>
    </Dialog>
  );
}

// ── Public component ──────────────────────────────────────────────────────────

export type VideoEditorLiteProps = Omit<VideoEditorProps, "preview"> & {
  /** Reset editing state without interrupting the export of the previous cut. */
  documentKey?: string;
  mediaScope?: { projectId: string; canvasId: string };
  /** Publish the rendered file to its originating canvas while this export is active. */
  onExport?: (blob: Blob, mimeType: string, config?: VideoStudioConfig, signal?: AbortSignal) => void | Promise<void>;
  openExportStream?: (mimeType: string) => Promise<VideoExportSink & { finish(): Promise<string> }>;
  openPreviewOutput?: () => Promise<VideoExportSink & { finish(): Promise<string> }>;
  onStreamExport?: (path: string, mimeType: string, config: VideoStudioConfig) => void | Promise<void>;
  /** Standalone-only legacy close callback. Controlled documents save each action. */
  onClose?: (finalConfig: VideoStudioConfig) => void;
};

export function VideoEditorLite({
  documentKey,
  mediaScope,
  onExport,
  openExportStream,
  openPreviewOutput,
  onStreamExport,
  onClose,
  ...editorProps
}: VideoEditorLiteProps) {
  // Track the latest config (updated by edits) via a ref so the export
  // function always uses the current state even though it's async.
  const configRef = useRef<VideoStudioConfig>(editorProps.config);

  // Keep a stable ref to onClose so the cleanup effect captures the latest value.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = editorProps.commands ? undefined : onClose;
  useEffect(
    () => () => {
      onCloseRef.current?.(configRef.current);
    },
    []
  );

  const editor = (
    <ClipMediaHostContext.Provider
      value={{ upload: editorProps.onUploadBackground, openStream: openExportStream, scope: mediaScope }}
    >
      <VideoEditor
        key={documentKey}
        {...editorProps}
        toolbarRightSlot={
          <>
            {!editorProps.timelineOnly && <MulticamControls />}
            {editorProps.toolbarRightSlot}
          </>
        }
        preview={(playback) => {
          // Keep configRef in sync — the playback state carries the live config.
          configRef.current = playback.config;
          return (
            <VideoPreviewRenderer
              {...playback}
              openPreviewOutput={openPreviewOutput}
              overlayRender={({ scale, offsetX, offsetY, currentFrame }) => (
                <CanvasInteractionOverlay
                  currentFrame={currentFrame}
                  offsetX={offsetX}
                  offsetY={offsetY}
                  scale={scale}
                />
              )}
            />
          );
        }}
        previewActions={
          <div className="flex flex-wrap items-center justify-end gap-1">
            <NarrationTasks />
            {editorProps.timelineOnly && <MulticamControls />}
            {editorProps.timelineOnly && editorProps.onUploadBackground && (
              <ImportMediaButton upload={editorProps.onUploadBackground} />
            )}
            <ExportButton
              configRef={configRef}
              onExport={onExport}
              openExportStream={openExportStream}
              onStreamExport={onStreamExport}
            />
          </div>
        }
      />
    </ClipMediaHostContext.Provider>
  );
  return <ExportScope>{editor}</ExportScope>;
}
