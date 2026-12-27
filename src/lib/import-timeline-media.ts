import { uniqueName } from "./editor-names";
import {
  DEFAULT_TRACKS,
  AudioTrackSchema,
  ElementSchema,
  type Track,
  type VideoStudioConfig,
} from "../types";

export type TimelineImport = {
  id: string;
  name: string;
  src: string;
  kind: "image" | "video" | "audio";
  seconds: number;
};

export async function readTimelineMedia(
  file: File,
  signal: AbortSignal
): Promise<Pick<TimelineImport, "kind" | "seconds">> {
  signal.throwIfAborted();
  if (
    file.type.startsWith("image/") ||
    (!file.type && /\.(png|jpe?g|webp|gif|avif)$/i.test(file.name))
  ) {
    const bitmap = await createImageBitmap(file);
    bitmap.close();
    signal.throwIfAborted();
    return { kind: "image", seconds: 3 };
  }
  const { Input, BlobSource, ALL_FORMATS } = await import("mediabunny");
  signal.throwIfAborted();
  const source = new BlobSource(file).ref();
  const input = new Input({ source, formats: ALL_FORMATS });
  let identified = false;
  const dispose = () => {
    if (source.freed) return;
    // Mediabunny 1.45 rethrows a rejected format probe from Input.dispose().
    // Until the probe succeeds there is only a source to release.
    if (identified) input.dispose();
    else source.free();
  };
  signal.addEventListener("abort", dispose, { once: true });
  try {
    await input.getFormat();
    identified = true;
    signal.throwIfAborted();
    const video = await input.getPrimaryVideoTrack();
    const track = video ?? (await input.getPrimaryAudioTrack());
    if (!track) throw new Error("VIDEO_IMPORT_UNSUPPORTED");
    const metadata = await input.getDurationFromMetadata();
    const seconds =
      metadata && Number.isFinite(metadata) && metadata > 0
        ? metadata
        : await input.computeDuration();
    signal.throwIfAborted();
    if (!Number.isFinite(seconds) || seconds <= 0)
      throw new Error("VIDEO_IMPORT_DURATION_UNAVAILABLE");
    return { kind: video ? "video" : "audio", seconds };
  } finally {
    signal.removeEventListener("abort", dispose);
    dispose();
  }
}

/** Append in picker order to the selected lane, using the freshest document after upload completes. */
export function appendTimelineMedia(
  config: VideoStudioConfig,
  items: TimelineImport[],
  atFrame: number,
  selectedTrackId: string | null
) {
  const tracks = [...(config.tracks?.length ? config.tracks : DEFAULT_TRACKS)];
  const elements = [...config.elements];
  const audioTracks = [...(config.audioTracks ?? [])];
  const ids = new Set([...elements, ...audioTracks].map((clip) => clip.id));
  const ends = new Map<string, number>();
  for (const clip of [...elements, ...audioTracks, ...(config.groups ?? [])]) {
    const laneId = clip.trackId ?? ("fadeIn" in clip ? "A1" : "V1");
    ends.set(
      laneId,
      Math.max(ends.get(laneId) ?? 0, clip.from + clip.duration)
    );
  }
  function laneFor(type: Track["type"]) {
    const target =
      tracks.find(
        (track) =>
          track.id === selectedTrackId && track.type === type && !track.locked
      ) ?? tracks.find((track) => track.type === type && !track.locked);
    if (target) return target.id;
    const prefix = type === "audio" ? "A" : "V";
    let n = 1;
    while (tracks.some((track) => track.id === prefix + n)) n++;
    const id = prefix + n;
    tracks.push({ id, name: id, type, locked: false, muted: false });
    return id;
  }
  for (const item of items) {
    if (ids.has(item.id)) continue;
    const trackId = laneFor(item.kind === "audio" ? "audio" : "video");
    const from = Math.max(0, Math.round(atFrame), ends.get(trackId) ?? 0);
    const duration = Math.max(1, Math.round(item.seconds * config.fps));
    const common = {
      id: item.id,
      name: uniqueName(item.name, [...elements, ...audioTracks].map(clip => clip.name)),
      src: item.src,
      from,
      duration,
      trackId,
    };
    if (item.kind === "audio") audioTracks.push(AudioTrackSchema.parse(common));
    else
      elements.push(
        ElementSchema.parse({
          ...common,
          autoName: true,
          type: item.kind,
          width: config.width,
          height: config.height,
          objectFit: "contain",
        })
      );
    ids.add(item.id);
    ends.set(trackId, from + duration);
  }
  if (
    elements.length === config.elements.length &&
    audioTracks.length === (config.audioTracks?.length ?? 0)
  )
    return config;
  return {
    ...config,
    tracks,
    elements,
    ...(audioTracks.length && { audioTracks }),
  };
}
