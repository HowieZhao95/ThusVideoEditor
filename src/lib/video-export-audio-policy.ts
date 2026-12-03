import { corsMediaUrl } from "./cors-media-url";
import type { VideoStudioConfig } from "../types";

/** Runtime projection only: muted/silent source detection never changes saved clip volume. */
export async function prepareVideoExportAudio(
  config: VideoStudioConfig,
  signal?: AbortSignal,
  options?: { streamVideo?: boolean }
): Promise<VideoStudioConfig> {
  const candidates = config.elements.filter(
    (element) =>
      element.type === "video" && element.src && (element.volume ?? 1) > 0
  );
  if (candidates.length === 0) {
    return config;
  }
  const { Input, BlobSource, UrlSource, ALL_FORMATS } = await import("mediabunny");
  const hasAudioBySource = new Map<string, boolean>();
  for (const element of candidates) {
    if (element.type !== "video" || hasAudioBySource.has(element.src)) {
      continue;
    }
    signal?.throwIfAborted();
    let source: InstanceType<typeof BlobSource> | InstanceType<typeof UrlSource>;
    if (options?.streamVideo) {
      source = new UrlSource(new URL(corsMediaUrl(element.src), window.location.href), { maxCacheSize: 8 * 1024 * 1024, getRetryDelay: () => null });
    } else {
      const response = await fetch(corsMediaUrl(element.src), { cache: "force-cache", signal });
      if (!response.ok) {
        throw new Error(`Video source could not be inspected: ${element.name}`);
      }
      source = new BlobSource(await response.blob());
    }
    const input = new Input({
      source,
      formats: ALL_FORMATS,
    });
    const abort = () => input.dispose();
    signal?.addEventListener("abort", abort, { once: true });
    try {
      hasAudioBySource.set(
        element.src,
        (await input.getPrimaryAudioTrack()) !== null
      );
    } finally {
      signal?.removeEventListener("abort", abort);
      input.dispose();
    }
  }
  return {
    ...config,
    elements: config.elements.map((element) =>
      element.type === "video" && hasAudioBySource.get(element.src) === false
        ? { ...element, volume: 0 }
        : element
    ),
  };
}
