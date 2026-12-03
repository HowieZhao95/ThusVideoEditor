"use client";

import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import { drawClipEffects, type EffectClip } from "./lib/clip-effects";
import { EchoFrameReader } from "./lib/echo-frames";
import { useVideoEditorI18n } from "./useVideoEditorI18n";

function EchoUnavailable({ style }: { style: CSSProperties }) {
  const t = useVideoEditorI18n();
  return (
    <span
      role="status"
      style={style}
      className="grid place-items-center bg-background/80 text-xs text-foreground"
    >
      {t("previewUnavailable")}
    </span>
  );
}

export function effectPreviewSize(clip: EffectClip, scale: number) {
  const density = Math.min(
    1,
    Math.max(0.01, scale) * (globalThis.devicePixelRatio || 1)
  );
  return {
    width: Math.max(1, Math.round(clip.width * density)),
    height: Math.max(1, Math.round(clip.height * density)),
  };
}

export function MediaEffectCanvas({
  source,
  clip,
  time,
  scale,
  fps = 30,
  style,
}: {
  source: RefObject<HTMLImageElement | HTMLVideoElement | null>;
  clip: EffectClip;
  time: number;
  scale: number;
  fps?: number;
  style: CSSProperties;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const draw = useRef<() => void>(() => {});
  const size = effectPreviewSize(clip, scale);
  const reader = useRef<{
    source: EchoFrameReader;
    loading: boolean;
    failed: boolean;
  } | null>(null);
  const [error, setError] = useState(false);
  const echo =
    clip.type === "video" &&
    clip.effects?.some((effect) => effect.type === "echo" && effect.amount > 0);
  useLayoutEffect(() => {
    setError(false);
    if (!echo) return;
    const value = {
      source: new EchoFrameReader(clip.src, size.width, size.height),
      loading: false,
      failed: false,
    };
    reader.current = value;
    return () => {
      reader.current = null;
      value.source.dispose();
    };
  }, [clip.src, echo, size.width, size.height]);
  useLayoutEffect(() => {
    draw.current = () => {
      const node = source.current;
      if (!node || !canvas.current) return;
      const width =
        node instanceof HTMLVideoElement ? node.videoWidth : node.naturalWidth;
      const height =
        node instanceof HTMLVideoElement
          ? node.videoHeight
          : node.naturalHeight;
      if (
        !width ||
        !height ||
        (node instanceof HTMLVideoElement && node.readyState < 2)
      )
        return;
      const ctx = canvas.current.getContext("2d");
      if (!ctx) return;
      const dest = {
        x: 0,
        y: 0,
        width: canvas.current.width,
        height: canvas.current.height,
      };
      ctx.clearRect(0, 0, dest.width, dest.height);
      const history = reader.current;
      const ghosts =
        history && clip.type === "video"
          ? history.source.peek(clip, time, fps)
          : [];
      drawClipEffects(
        ctx,
        node,
        { width, height },
        clip,
        dest,
        time,
        ghosts ?? []
      );
      if (
        ghosts === null &&
        history &&
        !history.loading &&
        !history.failed &&
        clip.type === "video"
      ) {
        history.loading = true;
        history.source.read(clip, time, fps).then(
          () => {
            history.loading = false;
            if (reader.current === history) draw.current();
          },
          () => {
            if (reader.current === history) {
              history.failed = true;
              setError(true);
            }
          }
        );
      }
    };
    draw.current();
  }, [source, clip, time, size.width, size.height, fps]);
  useLayoutEffect(() => {
    const media = source.current;
    const repaint = () => draw.current();
    const events = ["load", "loadeddata", "seeked"];
    for (const event of events) media?.addEventListener(event, repaint);
    return () => {
      for (const event of events) media?.removeEventListener(event, repaint);
    };
  }, [source, clip.src, !!clip.sourceCrop]);
  return (
    <>
      <canvas
        ref={canvas}
        {...size}
        role="img"
        aria-label={clip.name}
        data-clip-effects={clip.id}
        style={style}
      />
      {error && <EchoUnavailable style={style} />}
    </>
  );
}
