import type { SpeechSegment } from "../speech-segment";
import { normalizeMediaReference } from "../media-environment";
import {
  DEFAULT_TRACKS,
  TextElementSchema,
  type VideoStudioConfig,
} from "../types";

export function captionPrefix(clipId: string) {
  return `caption-${encodeURIComponent(clipId)}:`;
}

export function captionName(text: string) {
  return text.slice(0, 40);
}

export function addClipCaptions(
  config: VideoStudioConfig,
  clipId: string,
  src: string,
  segments: SpeechSegment[],
  trackName: string
) {
  const clip =
    config.audioTracks?.find((audio) => audio.id === clipId) ??
    config.elements.find(
      (element) => element.type === "video" && element.id === clipId
    );
  if (
    !clip ||
    !("src" in clip) ||
    !("trimStart" in clip) ||
    normalizeMediaReference(clip.src) !== normalizeMediaReference(src)
  )
    return config;
  const existing = new Set(config.elements.map((element) => element.id));
  const captions = segments.flatMap((segment) => {
    const id = captionPrefix(clipId) + encodeURIComponent(segment.id);
    const text = segment.text.trim();
    const { start, end } = captionFrameRange(clip, segment, config.fps);
    if (!text || end <= start || existing.has(id)) return [];
    existing.add(id);
    return [
      TextElementSchema.parse({
        id,
        type: "text",
        name: captionName(text),
        autoName: true,
        role: "subtitle",
        content: text,
        from: clip.from + start,
        duration: end - start,
        x: Math.round(config.width * 0.08),
        y: Math.round(config.height * 0.79),
        width: Math.round(config.width * 0.84),
        height: Math.round(config.height * 0.15),
        fontSize: Math.max(12, Math.round(config.height * 0.052)),
        strokeColor: "#121212",
        strokeWidth: Math.max(1, Math.round(config.height * 0.0025)),
      }),
    ];
  });
  if (!captions.length) return config;
  const tracks = [...(config.tracks?.length ? config.tracks : DEFAULT_TRACKS)];
  const available = tracks.find((track) => {
    if (
      !track.id.startsWith("captions-") ||
      track.type !== "video" ||
      track.locked
    )
      return false;
    return config.elements
      .filter((element) => element.trackId === track.id)
      .every(
        (element) =>
          !captions.some(
            (line) =>
              line.from < element.from + element.duration &&
              element.from < line.from + line.duration
          )
      );
  });
  let trackId = available?.id;
  if (!trackId) {
    let index = 1;
    while (tracks.some((track) => track.id === "captions-" + index)) index++;
    trackId = "captions-" + index;
    tracks.unshift({
      id: trackId,
      type: "video",
      name: trackName,
      muted: false,
      locked: false,
    });
  }
  return {
    ...config,
    tracks,
    elements: [
      ...config.elements,
      ...captions.map((caption) => ({ ...caption, trackId })),
    ],
  };
}

export function captionFrameRange(
  clip: { trimStart: number; duration: number; playbackRate: number },
  segment: { startMs: number; endMs: number },
  fps: number
) {
  const frame = (ms: number) =>
    Math.round(((ms * fps) / 1000 - clip.trimStart) / clip.playbackRate);
  return {
    start: Math.max(0, frame(segment.startMs)),
    end: Math.min(clip.duration, frame(segment.endMs)),
  };
}
