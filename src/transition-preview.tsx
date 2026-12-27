"use client";

import { Pause, Play } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { drawCompositeFrame, loadMediaAssets } from "./browser-webm-export";
import {
  type ClipEffect,
  type Transition,
  VideoStudioConfigSchema,
} from "./types";
import { applyMotionPreset, type MotionPreset } from "./lib/motion-presets";
import { useVideoEditorI18n } from "./useVideoEditorI18n";

const shots = [
  new URL("./previews/canyon.webp", import.meta.url).href,
  new URL("./previews/lake.webp", import.meta.url).href,
];
const width = 320;
const height = 180;
const pan = new URL("./previews/lake-pan.gif", import.meta.url).href;

/** Use the file compositor so the sample also reflects direction, hold and timing edits. */
type Demo =
  | { kind: "transition"; transition?: Transition }
  | { kind: "motion"; motion: MotionPreset }
  | { kind: "effect"; effect: ClipEffect };

export function EditingPreview({ fps, demo }: { fps: number; demo: Demo }) {
  const t = useVideoEditorI18n();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [play, setPlay] = useState(
    () =>
      typeof window !== "undefined" &&
      !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
  const lastPresented = useRef<number | null>(null);
  const [images, setImages] = useState<Map<string, HTMLImageElement> | null>(
    null
  );
  const [error, setError] = useState(false);
  const [moving, setMoving] = useState<Awaited<
    ReturnType<typeof loadMediaAssets>
  > | null>(null);
  const transition = demo.kind === "transition" ? demo.transition : undefined;
  const motion = demo.kind === "motion" ? demo.motion : undefined;
  const effect = demo.kind === "effect" ? demo.effect : undefined;
  const showEcho = effect?.type === "echo";
  useEffect(() => {
    setError(false);
    if (!showEcho) return;
    const controller = new AbortController();
    const media = VideoStudioConfigSchema.parse({
      elements: [
        { id: "1", name: "", type: "image", src: pan, from: 0, duration: 72 },
      ],
    });
    let assets: Awaited<ReturnType<typeof loadMediaAssets>> | undefined;
    loadMediaAssets(media, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) {
          result.dispose();
          return;
        }
        assets = result;
        setMoving(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => {
      controller.abort();
      assets?.dispose();
      setMoving(null);
    };
  }, [showEcho]);
  const sample = useMemo(() => {
    if (effect || motion) {
      const duration = Math.max(2, Math.round(fps * 2.4));
      const config = VideoStudioConfigSchema.parse({
        width,
        height,
        fps,
        elements: [
          {
            id: "1",
            name: "",
            type: "image",
            src: effect?.type === "echo" ? pan : shots[1],
            width,
            height,
            from: 0,
            duration,
            effects: effect ? [effect] : undefined,
          },
        ],
      });
      if (motion)
        config.elements[0].keyframes = applyMotionPreset(
          config.elements[0],
          motion
        );
      return {
        config,
        start: 0,
        length: duration,
        middle: Math.floor(duration / 2),
      };
    }
    const duration = transition?.duration ?? Math.round(fps / 2);
    const hold = Math.max(1, Math.round(fps / 2));
    const cut = Math.max(hold, duration + 1);
    const config = VideoStudioConfigSchema.parse({
      width,
      height,
      fps,
      elements: shots.map((src, index) => ({
        id: String(index),
        name: String(index),
        type: "image",
        src,
        width,
        height,
        trackId: "V1",
        from: index ? cut : 0,
        duration: index ? duration + hold : cut,
        ...(index ? { transition } : {}),
      })),
    });
    return {
      config,
      start: cut - hold,
      length: duration + 2 * hold,
      middle: cut + Math.floor(duration / 2),
    };
  }, [fps, transition, effect, motion]);

  useEffect(() => {
    let active = true;
    Promise.all(
      shots.map(async (src, index) => {
        const img = new Image();
        const loaded = new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () =>
            reject(new Error("Transition sample image unavailable"));
        });
        img.src = src;
        await loaded;
        return [String(index), img] as const;
      })
    )
      .then((entries) => {
        if (active) setImages(new Map(entries));
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    lastPresented.current = null;
  }, [sample]);
  useEffect(() => {
    if (!images || (showEcho && !moving)) return;
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    const started = performance.now();
    const startFrame =
      lastPresented.current ?? (play ? sample.start : sample.middle);
    const assets = (showEcho && moving) || {
      videoEls: new Map<string, HTMLVideoElement>(),
      imageEls: images,
      bgImage: null,
    };
    let active = true;
    let request = 0;
    let lastFrame = -1;
    const tick = async (time: number) => {
      if (!active) return;
      const elapsedFrames = Math.floor(((time - started) * fps) / 1000);
      const frame = play
        ? sample.start +
          ((startFrame - sample.start + elapsedFrames) % sample.length)
        : startFrame;
      if (frame !== lastFrame) {
        lastFrame = frame;
        try {
          await drawCompositeFrame(ctx, frame, sample.config, assets);
          if (active) lastPresented.current = frame;
        } catch {
          if (active) setError(true);
          return;
        }
      }
      if (active && play) request = requestAnimationFrame(tick);
    };
    void tick(started);
    return () => {
      active = false;
      cancelAnimationFrame(request);
    };
  }, [images, sample, fps, play, showEcho, moving]);

  return (
    <div className="relative overflow-hidden rounded-md border border-border-strong bg-surface-panel">
      <img
        src={demo.kind === "transition" ? shots[0] : shots[1]}
        alt=""
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full object-cover"
      />
      <canvas
        ref={canvas}
        role="img"
        aria-label={t(
          demo.kind === "transition" ? "transitionPreview" : demo.kind === "motion" ? "motionPreview" : "effectPreview"
        )}
        data-transition={
          demo.kind === "transition" ? (transition?.type ?? "none") : undefined
        }
        width={width}
        height={height}
        className="relative block aspect-video w-full"
      />
      {error ? (
        <span className="absolute inset-0 grid place-items-center text-xs">
          {t("previewUnavailable")}
        </span>
      ) : (
        <button
          type="button"
          aria-label={t(play ? "pause" : "play")}
          aria-pressed={play}
          className="absolute bottom-1.5 right-1.5 grid size-7 place-items-center rounded-full bg-background/90 text-foreground shadow-sm hover:bg-background focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => setPlay(!play)}
          onKeyDown={(event) => {
            if (event.key === " ") event.stopPropagation();
          }}
        >
          {play ? <Pause size={13} /> : <Play size={13} />}
        </button>
      )}
    </div>
  );
}
