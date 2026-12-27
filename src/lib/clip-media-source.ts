import { corsMediaUrl } from "./cors-media-url";
import { resolveMediaReference } from "../media-environment";
import type { VideoElement } from "../types";
import { drawClipEffects, needsEffectCanvas } from "./clip-effects";
import { sourceTimecode } from "./source-timecode";

/** Range-based source shared by frame capture, time remapping and motion analysis. */
export async function openClipSource(src: string, signal: AbortSignal) {
  const { Input, UrlSource, ALL_FORMATS } = await import("mediabunny");
  signal.throwIfAborted();
  const url = new URL(corsMediaUrl(resolveMediaReference(src)), window.location.href);
  const input = new Input({
    source: new UrlSource(url, {
      maxCacheSize: 8 * 1024 * 1024,
      getRetryDelay: () => null,
      fetchFn: (request, options) =>
        fetch(request, {
          ...options,
          signal: options?.signal
            ? AbortSignal.any([signal, options.signal])
            : signal,
        }),
    }),
    formats: ALL_FORMATS,
  });
  const close = () => {
    signal.removeEventListener("abort", close);
    input.dispose();
  };
  signal.addEventListener("abort", close, { once: true });
  return { input, close };
}

export async function captureClipStill(
  clip: VideoElement,
  sourceSeconds: number,
  localSeconds: number,
  signal: AbortSignal
) {
  const { CanvasSink } = await import("mediabunny");
  const source = await openClipSource(clip.src, signal);
  try {
    const track = await source.input.getPrimaryVideoTrack();
    if (!track) throw new Error("VIDEO_NO_PICTURE");
    const duration = clip.loop ? await track.computeDuration() : undefined;
    const time = duration ? sourceSeconds % duration : sourceSeconds;
    const frame = await new CanvasSink(track, { poolSize: 1 }).getCanvas(
      Math.max(
        await track.getFirstTimestamp(),
        clip.retimeSource
          ? sourceTimecode(time, await track.getTimeResolution())
          : time
      )
    );
    signal.throwIfAborted();
    if (!frame) throw new Error("VIDEO_FRAME_UNAVAILABLE");
    const raster = document.createElement("canvas");
    const image = frame.canvas;
    const bakedCrop = needsEffectCanvas(clip);
    const density = Math.max(
      1,
      Math.min(image.width / clip.width, image.height / clip.height)
    );
    raster.width = bakedCrop
      ? Math.max(1, Math.round(clip.width * density))
      : image.width;
    raster.height = bakedCrop
      ? Math.max(1, Math.round(clip.height * density))
      : image.height;
    const ctx = raster.getContext("2d");
    if (!ctx) throw new Error("VIDEO_FRAME_UNAVAILABLE");
    if (bakedCrop)
      drawClipEffects(
        ctx,
        image,
        image,
        clip,
        { x: 0, y: 0, width: raster.width, height: raster.height },
        localSeconds
      );
    else ctx.drawImage(image, 0, 0);
    const blob = await new Promise<Blob>((resolve, reject) =>
      raster.toBlob(
        (value) =>
          value ? resolve(value) : reject(new Error("VIDEO_FRAME_UNAVAILABLE")),
        "image/png"
      )
    );
    signal.throwIfAborted();
    return {
      file: new File([blob], "freeze-frame.png", { type: "image/png" }),
      bakedCrop,
    };
  } finally {
    source.close();
  }
}
