"use client";

import {
  type CSSProperties,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { readMedia } from "./media-environment";
import { decodeTimelineGif, type TimelineGif } from "./lib/timeline-gif";
import { drawClipEffects, type EffectClip } from "./lib/clip-effects";
import { effectPreviewSize } from "./media-effect-canvas";
import { gifEchoFrames } from "./lib/echo-frames";

export function TimelineGifImage({
  src,
  name,
  timeMs,
  style,
  onDimensions,
  effectClip, previewScale = 1,
}: {
  src: string;
  name: string;
  timeMs: number;
  style: CSSProperties;
  onDimensions?: (size: { width: number; height: number }) => void;
  effectClip?: EffectClip;
  previewScale?: number;
}) {
  const target = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState<{ src: string; gif: TimelineGif }>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let gif: TimelineGif | undefined;
    async function load() {
      const { blob } = await readMedia(src, { signal });
      gif = await decodeTimelineGif(blob, signal);
      if (signal.aborted) {
        gif.dispose();
        return;
      }
      onDimensions?.({ width: gif.width, height: gif.height });
      setReady({ src, gif });
    }
    load().catch(() => {
      if (!signal.aborted) {
        setReady(undefined);
      }
    });
    return () => {
      controller.abort();
      gif?.dispose();
    };
  }, [src, onDimensions]);
  useLayoutEffect(() => {
    const canvas = target.current;
    const ctx = canvas?.getContext("2d");
    if (!(canvas && ctx) || ready?.src !== src) {
      return;
    }
    const { gif } = ready;
    const size = effectClip ? effectPreviewSize(effectClip, previewScale) : gif;
    if (canvas.width !== size.width || canvas.height !== size.height) {
      canvas.width = size.width;
      canvas.height = size.height;
    }
    ctx.clearRect(0, 0, size.width, size.height);
    const image = gif.frameAt(timeMs);
    if (effectClip) drawClipEffects(ctx, image, gif, effectClip, { x: 0, y: 0, width: size.width, height: size.height }, timeMs / 1000,()=>gifEchoFrames(gif,timeMs));
    else ctx.drawImage(image, 0, 0);
  }, [src, ready, timeMs, effectClip, previewScale]);
  return (
    <canvas aria-label={name} key={src} ref={target} role="img" data-clip-effects={effectClip?.id} style={style} />
  );
}
