import { normalizeMediaReference } from "../media-environment";
import type { VideoStudioConfig } from "../types";

export function storedVideoReference(
  value: string,
  readLegacy = false
): string {
  const path = normalizeMediaReference(value);
  if (readLegacy && /^https?:\/\//i.test(path)) return path;
  if (
    /^(?:[a-z][a-z0-9+.-]*:|[\\/])/i.test(path) ||
    path.split(/[\\/]/).includes("..")
  )
    throw new Error("VIDEO_MEDIA_NOT_UPLOADED");
  return path;
}
export function outsideVideoSources(config: VideoStudioConfig) {
  const urls = new Set<string>();
  mapVideoSources(config, (value) => {
    const path = normalizeMediaReference(value);
    if (/^https?:\/\//i.test(path)) urls.add(path);
    return value;
  });
  return [...urls];
}
export async function fileFromMediaLink(url: string, signal: AbortSignal) {
  const parsed = new URL(url);
  if (!["https:", "http:"].includes(parsed.protocol))
    throw new Error("VIDEO_MEDIA_NOT_UPLOADED");
  const response = await fetch(parsed, {
    mode: "cors",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal,
  });
  if (!response.ok) throw new Error("VIDEO_MEDIA_NOT_UPLOADED");
  const blob = await response.blob();
  signal.throwIfAborted();
  return new File(
    [blob],
    parsed.pathname.split("/").filter(Boolean).at(-1) ?? "media",
    { type: blob.type }
  );
}

export function mapVideoSources(
  config: VideoStudioConfig,
  transform: (value: string) => string
): VideoStudioConfig {
  const mapElement = <T extends VideoStudioConfig["elements"][number]>(
    element: T
  ): T => ({
    ...element,
    ...(element.type === "video" &&
      element.retimeSource && {
        retimeSource: {
          ...element.retimeSource,
          src: transform(element.retimeSource.src),
        },
      }),
    ...("src" in element && element.src && { src: transform(element.src) }),
    ...("coverSrc" in element &&
      element.coverSrc && { coverSrc: transform(element.coverSrc) }),
  });
  return {
    ...config,
    ...(config.backgroundImage
      ? { backgroundImage: transform(config.backgroundImage) }
      : {}),
    elements: config.elements.map(mapElement),
    ...(config.multicamGroups && {
      multicamGroups: config.multicamGroups.map((group) => ({
        ...group,
        angles: group.angles.map((a) => ({ ...a, clip: mapElement(a.clip) })),
      })),
    }),
    ...(config.audioTracks
      ? {
          audioTracks: config.audioTracks.map((track) => ({
            ...track,
            src: track.src ? transform(track.src) : track.src,
            ...(track.retimeSource && {
              retimeSource: {
                ...track.retimeSource,
                src: transform(track.retimeSource.src),
              },
            }),
            ...(track.audioTreatment && {
              audioTreatment: {
                ...track.audioTreatment,
                origin: {
                  ...track.audioTreatment.origin,
                  src: transform(track.audioTreatment.origin.src),
                  ...(track.audioTreatment.origin.retimeSource && {
                    retimeSource: {
                      ...track.audioTreatment.origin.retimeSource,
                      src: transform(
                        track.audioTreatment.origin.retimeSource.src
                      ),
                    },
                  }),
                },
                ...(track.audioTreatment.vocals && {
                  vocals: transform(track.audioTreatment.vocals),
                }),
                ...(track.audioTreatment.background && {
                  background: transform(track.audioTreatment.background),
                }),
              },
            }),
          })),
        }
      : {}),
  };
}
