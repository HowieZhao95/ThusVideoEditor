"use client";

/**
 * VideoEditorLite — standalone browser-only video editor.
 *
 * Wraps VideoEditor with:
 *   - VideoPreviewRenderer  : real HTML/DOM compositor driven by a RAF loop.
 *   - Browser WebM export   : canvas-based frame render → WebCodecs/WebM.
 *
 * No server, no tldraw, no Remotion dependency.
 * Replaces the FCPXML Pro export that requires the tldraw editor context.
 */

import { Download, Loader2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { exportVideo, exportVideoToStream } from "./browser-webm-export";
import type { VideoExportSink } from "./lib/video-export-stream";
import { CanvasInteractionOverlay } from "./CanvasInteractionOverlay";
import { ImportMediaButton } from "./import-media-button";
import { ClipMediaHostContext } from "./clip-time-controls";
import { NarrationTasks } from "./extensions";
import { MulticamControls } from "./multicam-controls";
import { visibleHtmlLayers } from "./lib/video-export-preflight";
import type { AudioFileOptions } from "./lib/export-audio-file";
import { calculateTotalFrames, type VideoStudioConfig } from "./types";
import { VideoEditor, type VideoEditorProps } from "./VideoEditor";
import { VideoPreviewRenderer } from "./VideoPreviewRenderer";
import { useVideoEditorI18n } from "./useVideoEditorI18n";

// ── Canvas export ─────────────────────────────────────────────────────────────

type ExportState =
  | { status: "idle" }
  | { status: "exporting"; progress: number }
  | { status: "done" }
  | { status: "error"; message: string; pickerBlocked?: boolean };

const PERCENT_SCALE = 100;
const BUTTON_BASE_CLASSES =
  "flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-3 font-medium text-[12px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50";

function getExportToneClasses(state: ExportState): string {
  if (state.status === "exporting") {
    return "cursor-not-allowed border-primary/20 bg-primary/15 text-primary";
  }
  if (state.status === "done") {
    return "border-emerald-500/30 bg-emerald-500/15 text-emerald-400 focus-visible:bg-emerald-500/30";
  }
  if (state.status === "error") {
    return "border-destructive/30 bg-destructive/15 text-destructive focus-visible:bg-destructive/30";
  }
  return "border-primary bg-primary text-primary-foreground shadow-sm hover:bg-primary/90 focus-visible:bg-primary/75";
}

function renderExportButtonContent(
  state: ExportState,
  progress: number,
  t: ReturnType<typeof useVideoEditorI18n>,
  destination: "download" | "canvas"
): ReactNode {
  if (state.status === "exporting") {
    return (
      <>
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        <span>{Math.round(progress * PERCENT_SCALE)}%</span>
      </>
    );
  }
  if (state.status === "done") {
    return (
      <>
        <Download className="h-3.5 w-3.5" />
        <span>{t(destination === "canvas" ? "renderedToCanvas" : "downloaded")}</span>
      </>
    );
  }
  if (state.status === "error") {
    return <span>{t("exportFailed")}</span>;
  }
  return (
    <>
      <Download className="h-3.5 w-3.5" />
      <span>{t("exportMedia")}</span>
    </>
  );
}

// ── Export button ─────────────────────────────────────────────────────────────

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
  const [exportState, setExportState] = useState<ExportState>({
    status: "idle",
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [format, setFormat] = useState<"mp4" | "webm" | "wav" | "mp3">("webm");
  const [sampleRate,setSampleRate]=useState<NonNullable<AudioFileOptions["sampleRate"]>>(48000);
  const [bitrate,setBitrate]=useState<NonNullable<AudioFileOptions["bitrate"]>>(192000);
  const audioOnly=format==="wav"||format==="mp3";
  const [quality, setQuality] = useState(1);
  const [destination, setDestination] = useState<"download" | "canvas">("download");
  const [resolution, setResolution] = useState(0);
  const [outputFps, setOutputFps] = useState(0);
  const controllerRef = useRef<AbortController | null>(null);
  const blocked=settingsOpen && !audioOnly ? visibleHtmlLayers(configRef.current,outputFps||configRef.current.fps) : [];

  const handleExport = useCallback(async (browserDownload = false) => {
    const config = configRef.current;
    if (!config || (!audioOnly&&visibleHtmlLayers(config,outputFps||config.fps).length)) {
      return;
    }

    setExportState({ status: "exporting", progress: 0 });
    const controller = new AbortController();
    controllerRef.current = controller;
    const output = {
      width: resolution ? Math.max(2, Math.round(config.width * resolution / Math.min(config.width, config.height) / 2) * 2) : config.width,
      height: resolution ? Math.max(2, Math.round(config.height * resolution / Math.min(config.width, config.height) / 2) * 2) : config.height,
      fps: outputFps || config.fps,
    };
    try {
      const settings = {
        format,
        ...(audioOnly && {audio:{sampleRate,bitrate}}),
        quality,
        output,
        signal: controller.signal,
        onProgress: (p: number) => { if (!controller.signal.aborted) setExportState({ status: "exporting", progress: p }); },
      };
      const renderedConfig = { ...config, ...output, duration: Math.ceil(calculateTotalFrames(config) * output.fps / config.fps) };
      const picker = (window as typeof window & { showSaveFilePicker?: (options: { suggestedName: string }) => Promise<{ createWritable(): Promise<{ write(data: { type: "write"; position: number; data: Uint8Array }): Promise<void>; close(): Promise<void>; abort(): Promise<void> }> }> }).showSaveFilePicker;
      if (destination === "download" && picker && !browserDownload) {
        const file = await picker.call(window, { suggestedName: `export.${format}` })
          .then(handle => handle.createWritable())
          .catch((reason: unknown) => {
            if (reason instanceof DOMException && ["NotAllowedError", "SecurityError", "NotSupportedError"].includes(reason.name)) return null;
            throw reason;
          });
        if (!file) {
          if (!controller.signal.aborted) setExportState({ status: "error", message: "", pickerBlocked: true });
          return;
        }
        let aborted = false;
        const sink: VideoExportSink = {
          write: (data, position) => file.write({ type: "write", position, data }),
          abort: async () => { if (!aborted) { aborted = true; await file.abort(); } },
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
        a.download = `export.${format}`;
        a.click();
        URL.revokeObjectURL(url);
      }
      }
      setExportState({ status: "done" });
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
  }, [configRef, destination, format, onExport, onStreamExport, openExportStream, outputFps, quality, resolution, t,audioOnly,sampleRate,bitrate]);

  const isExporting = exportState.status === "exporting";
  const progress = isExporting ? exportState.progress : 0;

  return (
    <div className="flex items-center gap-1.5">
      <Popover open={settingsOpen} onOpenChange={setSettingsOpen}>
      <PopoverTrigger asChild>
      <button
        className={`${BUTTON_BASE_CLASSES} ${getExportToneClasses(exportState)}`}
        title={exportState.status === "error" ? t("exportFailed") : t("exportMediaDescription")}
        type="button"
      >
        {renderExportButtonContent(exportState, progress, t, destination)}
      </button>
      </PopoverTrigger>
        <PopoverContent align="end" side="top" className="grid max-h-[min(70vh,560px)] w-64 gap-3 overflow-y-auto p-4">
          <label className="grid gap-1">
            {t("exportFormat")}
            <select disabled={isExporting} value={format} onChange={(event) => { const next = event.target.value as typeof format; setFormat(next); if (next === "wav"||next==="mp3") setDestination("download"); }}>
              <option value="mp4">MP4</option>
              <option value="webm">WebM</option>
              <option value="wav">WAV</option>
              <option value="mp3">MP3</option>
            </select>
          </label>
          {audioOnly ? <>
          <label className="grid gap-1">{t("exportAudioSampleRate")}<select value={sampleRate} onChange={e=>setSampleRate(Number(e.target.value) as typeof sampleRate)}>
            {[32000,44100,48000].map(rate=><option key={rate} value={rate}>{rate/1000} kHz</option>)}
          </select></label>
          {format==="mp3"&&<label className="grid gap-1">{t("exportAudioBitrate")}<select value={bitrate} onChange={e=>setBitrate(Number(e.target.value) as typeof bitrate)}>
            {[128000,192000,256000,320000].map(rate=><option key={rate} value={rate}>{rate/1000} kb/s</option>)}
          </select></label>}
          </> : <><label className="grid gap-1">{t("exportQuality")}
            <select value={quality} onChange={(event) => setQuality(Number(event.target.value))}>
              <option value={0.6}>{t("exportQualityStandard")}</option>
              <option value={1}>{t("exportQualityHigh")}</option>
              <option value={1.5}>{t("exportQualityMaximum")}</option>
            </select>
          </label>
          <label className="grid gap-1">{t("exportResolution")}
            <select value={resolution} onChange={(event) => setResolution(Number(event.target.value))}>
              <option value={0}>{t("exportSource")}</option>
              <option value={720}>720p</option>
              <option value={1080}>1080p</option>
              <option value={2160}>2160p</option>
            </select>
          </label>
          <label className="grid gap-1">{t("exportFps")}
            <select value={outputFps} onChange={(event) => setOutputFps(Number(event.target.value))}>
              <option value={0}>{t("exportSource")}</option>
              <option value={24}>24 fps</option>
              <option value={30}>30 fps</option>
              <option value={60}>60 fps</option>
            </select>
          </label>
          </>}<label className="grid gap-1">{t("exportDestination")}
            <select value={destination} onChange={(event) => setDestination(event.target.value as "download" | "canvas")}>
              <option value="download">{t("exportDownload")}</option>
              {onExport && !audioOnly && <option value="canvas">{t("renderToCanvas")}</option>}
            </select>
          </label>
          {blocked.length>0 && <p role="alert" className="text-xs text-destructive">{t("exportHtmlLayers")} {blocked.join(", ")}</p>}
          {exportState.status === "error" && (
            <p className="text-destructive" role="alert">
              {t(exportState.pickerBlocked ? "nativeSaveUnavailable" : /unavailable|cannot be encoded/i.test(exportState.message) ? "exportUnavailable" : "exportFailed")}
            </p>
          )}
          {isExporting ? (
            <button onClick={() => { controllerRef.current?.abort(); setExportState({ status: "idle" }); }} type="button">{t("cancelExport")}</button>
          ) : (
            <>
              {exportState.status === "error" && exportState.pickerBlocked && destination === "download" && (
                <button type="button" className="rounded bg-primary px-2 py-1.5 text-primary-foreground" disabled={blocked.length>0} onClick={() => void handleExport(true)}>
                  {t("useBrowserDownload")}
                </button>
              )}
              <button disabled={blocked.length>0} onClick={() => void handleExport()} type="button">{t("startExport")}</button>
            </>
          )}
          <button onClick={() => setSettingsOpen(false)} type="button">{t("closeExportSettings")}</button>
        </PopoverContent>
      </Popover>
    </div>
  );
}

// ── Public component ──────────────────────────────────────────────────────────

export type VideoEditorLiteProps = Omit<VideoEditorProps, "preview"> & {
  mediaScope?:{projectId:string;canvasId:string};
  /** Publish the rendered file to its originating canvas while this export is active. */
  onExport?: (blob: Blob, mimeType: string, config?: VideoStudioConfig, signal?: AbortSignal) => void | Promise<void>;
  openExportStream?: (mimeType: string) => Promise<VideoExportSink & { finish(): Promise<string> }>;
  openPreviewOutput?: () => Promise<VideoExportSink & { finish(): Promise<string> }>;
  onStreamExport?: (path: string, mimeType: string, config: VideoStudioConfig) => void | Promise<void>;
  /** Standalone-only legacy close callback. Controlled documents save each action. */
  onClose?: (finalConfig: VideoStudioConfig) => void;
};

export function VideoEditorLite({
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

  return (
    <ClipMediaHostContext.Provider value={{upload:editorProps.onUploadBackground,openStream:openExportStream,scope:mediaScope}}><VideoEditor
      {...editorProps}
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
          <MulticamControls />
          {editorProps.onUploadBackground && <ImportMediaButton upload={editorProps.onUploadBackground} />}
          <ExportButton configRef={configRef} onExport={onExport} openExportStream={openExportStream} onStreamExport={onStreamExport} />
        </div>
      }
    /></ClipMediaHostContext.Provider>
  );
}
