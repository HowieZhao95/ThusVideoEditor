"use client";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";
import { useEditorState } from "./hooks/useEditorState";
import { getPlaybackClockFrame } from "./hooks/usePlaybackClock";
import { captureClipStill } from "./lib/clip-media-source";
import { insertFreezeFrame } from "./lib/clip-time-edits";
import { stabilizedClip } from "./lib/stabilized-crop";
import type { VideoExportSink } from "./lib/video-export-stream";
import { useVideoEditorI18n } from "./useVideoEditorI18n";
import type { VideoElement } from "./types";

export type ClipMediaHost = {
  scope?: { projectId: string; canvasId: string };
  upload?: (file: File, signal?: AbortSignal) => Promise<string | null>;
  openStream?: (
    mime: string
  ) => Promise<VideoExportSink & { finish(): Promise<string> }>;
};
export const ClipMediaHostContext = createContext<ClipMediaHost>({});

export function ClipTimeControls({ element }: { element: VideoElement }) {
  const { state, dispatch } = useEditorState();
  const host = useContext(ClipMediaHostContext),
    t = useVideoEditorI18n();
  const [seconds, setSeconds] = useState(2);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const job = useRef<AbortController | null>(null);
  useEffect(() => {
    setBusy(false);
    setMessage("");
    return () => {
      job.current?.abort();
      job.current = null;
    };
  }, [
    element.id,
    element.src,
    element.from,
    element.duration,
    element.trimStart,
    element.playbackRate,
    state.config.fps,
  ]);
  const capture = async () => {
    if (!host.upload || job.current) return;
    const atFrame = state.isPlaying
      ? getPlaybackClockFrame()
      : state.currentFrame;
    const local = atFrame - element.from;
    const sourceFrame = element.trimStart + local * element.playbackRate;
    const edit = {
      type: "INSERT_FREEZE_FRAME" as const,
      elementId: element.id,
      atFrame,
      sourceFrame,
      expectedSrc: element.src,
      id: crypto.randomUUID(),
      name: t("freezeFrame"),
      duration: Math.max(1, Math.round(seconds * state.config.fps)),
    };
    if (
      insertFreezeFrame(state.config, { ...edit, image: element.src }) ===
      state.config
    ) {
      setMessage(t("timeEditConflict"));
      return;
    }
    if (state.isPlaying) dispatch({ type: "SET_PLAYING", playing: false });
    const controller = new AbortController();
    job.current = controller;
    setBusy(true);
    setMessage("");
    try {
      const still = await captureClipStill(
        stabilizedClip(element, atFrame, state.config.fps),
        sourceFrame / state.config.fps,
        local / state.config.fps,
        controller.signal
      );
      const src = await host.upload(still.file, controller.signal);
      controller.signal.throwIfAborted();
      if (!src) throw new Error("VIDEO_UPLOAD_FAILED");
      dispatch({ ...edit, image: src, bakedCrop: still.bakedCrop });
    } catch {
      if (!controller.signal.aborted) setMessage(t("timeEditFailed"));
    } finally {
      if (job.current === controller) {
        job.current = null;
        setBusy(false);
      }
    }
  };
  return (
    <div className="grid gap-1.5 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!host.upload || busy}
          className="inline-flex h-7 items-center gap-1.5 rounded border border-border-strong px-2 hover:bg-accent focus-visible:bg-accent disabled:opacity-45"
          onClick={capture}
        >
          <Camera size={13} />
          {t("freezeFrame")}
        </button>
        <label className="inline-flex items-center gap-1 text-surface-muted-foreground">
          <input
            aria-label={t("freezeSeconds")}
            className="h-7 w-14 rounded border border-border-strong bg-surface-raised px-1 text-right"
            type="number"
            value={seconds}
            min={1 / state.config.fps}
            max={600}
            step={0.1}
            onChange={(event) => {
              const n = event.currentTarget.valueAsNumber;
              if (n > 0 && n <= 600) setSeconds(n);
            }}
          />
          {t("seconds")}
        </label>
      </div>
      {message && <output className="text-destructive">{message}</output>}
    </div>
  );
}
