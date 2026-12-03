import type {
  AudioTrack,
  VideoElement,
  VideoStudioConfig,
  VideoMarker,
} from "../types";
import {
  newAudioOverlap,
  sameTiming,
  shiftFollowingPictures,
} from "./clip-time-edits";
import { splitKeyframes } from "./transform-keyframes";
import type { TimedMediaClip } from "./speed-curve";

export type SpeechRange = { start: number; end: number };
export type ApplySpeechCuts = {
  type: "APPLY_SPEECH_CUTS";
  clipId: string;
  expected: TimedMediaClip;
  fps: number;
  id: string;
  cuts: SpeechRange[];
  captions?: { id: string; expected: string; text: string }[];
};

export function mergeCuts(input: readonly SpeechRange[]): SpeechRange[] {
  const sorted = [...input].sort((a, b) => a.start - b.start),
    out: SpeechRange[] = [];
  for (const item of sorted) {
    const prev = out.at(-1);
    if (prev && item.start <= prev.end) prev.end = Math.max(prev.end, item.end);
    else out.push({ ...item });
  }
  return out;
}
function compressedFrame(time: number, cuts: SpeechRange[]) {
  let removed = 0;
  for (const cut of cuts) {
    if (cut.start >= time) break;
    removed += Math.min(cut.end, time) - cut.start;
  }
  return time - removed;
}
function remaining(clip: TimedMediaClip, cuts: SpeechRange[]) {
  let cursor = clip.from;
  const end = clip.from + clip.duration,
    parts: SpeechRange[] = [];
  for (const cut of cuts) {
    if (cut.end <= cursor) continue;
    if (cut.start >= end) break;
    if (cut.start > cursor) parts.push({ start: cursor, end: cut.start });
    cursor = Math.max(cursor, cut.end);
  }
  if (cursor < end) parts.push({ start: cursor, end });
  return parts;
}
function audioParts(audio: AudioTrack, cuts: SpeechRange[], id: string) {
  return remaining(audio, cuts).map((range, index) => {
    const skip = range.start - audio.from;
    return {
      range,
      clip: {
        ...audio,
        id: index ? id + "-a" + index : audio.id,
        from: compressedFrame(range.start, cuts),
        duration: range.end - range.start,
        trimStart: audio.trimStart + skip * audio.playbackRate,
        envelopeOffset: (audio.envelopeOffset ?? 0) + skip,
        envelopeDuration: audio.envelopeDuration ?? audio.duration,
      },
    };
  });
}
function pictureParts(video: VideoElement, cuts: SpeechRange[], id: string) {
  const ranges = remaining(video, cuts);
  return ranges.map((range, index) => {
    const skip = range.start - video.from;
    let curves = video.keyframes;
    if (curves && range.end < video.from + video.duration)
      curves = splitKeyframes(curves, range.end - video.from)[0];
    if (curves && skip) curves = splitKeyframes(curves, skip)[1];
    return {
      range,
      clip: {
        ...video,
        id: index ? id + "-v" + index : video.id,
        from: compressedFrame(range.start, cuts),
        duration: range.end - range.start,
        trimStart: video.trimStart + skip * video.playbackRate,
        ...(curves && { keyframes: curves }),
        ...(index > 0 && { enter: undefined, transition: undefined }),
        ...(index < ranges.length - 1 && { exit: undefined }),
      },
    };
  });
}
export function applySpeechCuts(
  config: VideoStudioConfig,
  edit: ApplySpeechCuts
): VideoStudioConfig {
  const audio = config.audioTracks?.find((a) => a.id === edit.clipId);
  const directVideo = config.elements.find(
    (e): e is VideoElement => e.type === "video" && e.id === edit.clipId
  );
  const selected = directVideo ?? audio;
  if (
    !selected ||
    edit.fps !== config.fps ||
    !sameTiming(selected, edit.expected) ||
    !edit.cuts.length
  )
    return config;
  const video =
    directVideo ??
    config.elements.find(
      (e): e is VideoElement =>
        e.type === "video" &&
        e.audioLinked !== false &&
        e.linkedAudioId === audio?.id &&
        !!audio
    );
  const voice =
    video?.audioLinked !== false && video?.linkedAudioId
      ? config.audioTracks?.find((a) => a.id === video.linkedAudioId)
      : audio;
  const target = video ?? selected;
  const locked = new Set(
    config.tracks?.filter((t) => t.locked).map((t) => t.id)
  );
  if (
    locked.has(target.trackId ?? (video ? "V1" : "A1")) ||
    (voice && locked.has(voice.trackId ?? "A1"))
  )
    return config;
  if (
    edit.cuts.some(
      (r) =>
        !Number.isSafeInteger(r.start) ||
        !Number.isSafeInteger(r.end) ||
        r.end <= r.start ||
        r.start < target.from ||
        r.end > target.from + target.duration ||
        r.start < selected.from ||
        r.end > selected.from + selected.duration
    )
  )
    return config;
  const cuts = mergeCuts(edit.cuts),
    removed = cuts.reduce((n, r) => n + r.end - r.start, 0);
  if (removed >= target.duration) return config;
  const oldEnd = target.from + target.duration;
  const shifted = video
    ? shiftFollowingPictures(config, video, oldEnd, -removed)
    : {
        ...config,
        audioTracks: config.audioTracks?.map((a) =>
          a.trackId === target.trackId && !a.linkedVideoId && a.from >= oldEnd
            ? { ...a, from: a.from - removed }
            : a
        ),
      };
  if (!shifted) return config;
  const pictures = video ? pictureParts(video, cuts, edit.id) : [];
  const sounds = voice ? audioParts(voice, cuts, edit.id) : [];
  if (video && voice) {
    for (const picture of pictures) {
      const partner = sounds.find(
        (sound) =>
          sound.range.start < picture.range.end &&
          picture.range.start < sound.range.end
      );
      picture.clip.linkedAudioId = partner?.clip.id;
      if (!partner) delete picture.clip.audioLinked;
    }
    for (const sound of sounds)
      sound.clip.linkedVideoId = pictures.find(
        (p) => p.clip.linkedAudioId === sound.clip.id
      )?.clip.id;
  } else if (video?.audioLinked === false) {
    for (const p of pictures.slice(1)) {
      delete p.clip.linkedAudioId;
      delete p.clip.audioLinked;
    }
  }
  const occupied = new Set(
    [...config.elements, ...(config.audioTracks ?? [])].map((c) => c.id)
  );
  if (
    [...pictures.slice(1), ...sounds.slice(1)].some((p) =>
      occupied.has(p.clip.id)
    )
  )
    return config;
  const audioTracks = shifted.audioTracks?.flatMap((a) =>
    a.id === voice?.id ? sounds.map((s) => s.clip) : [a]
  );
  if (newAudioOverlap(config.audioTracks ?? [], audioTracks ?? []))
    return config;
  const ids = new Set([
    selected.id,
    ...(voice ? [voice.id] : []),
    ...(video ? [video.id] : []),
  ]);
  const captionPrefixes = [...ids].map(
    (id) => `caption-${encodeURIComponent(id)}:`
  );
  const elements = shifted.elements.flatMap((el) => {
    if (el.id === video?.id) return pictures.map((p) => p.clip);
    if (
      el.type !== "text" ||
      el.role !== "subtitle" ||
      !captionPrefixes.some((prefix) => el.id.startsWith(prefix))
    )
      return [el];
    const from = compressedFrame(el.from, cuts),
      duration = compressedFrame(el.from + el.duration, cuts) - from;
    const replacement = edit.captions?.find(
      (c) => c.id === el.id && c.expected === el.content
    );
    return duration > 0 && replacement?.text !== ""
      ? [
          {
            ...el,
            from,
            duration,
            ...(replacement && { content: replacement.text }),
          },
        ]
      : [];
  });
  const markers = config.markers?.flatMap<VideoMarker>((m) => {
    if (m.kind !== "clip") return [m];
    const old =
      m.clipId === video?.id
        ? video
        : m.clipId === voice?.id
          ? voice
          : undefined;
    if (!old) return [m];
    const frame = old.from + (m.sourceFrame - old.trimStart) / old.playbackRate;
    const parts = old === video ? pictures : sounds;
    const owner = parts.find(
      (p) =>
        p.range.start <= frame &&
        (frame < p.range.end || (frame === oldEnd && frame === p.range.end))
    );
    return owner ? [{ ...m, clipId: owner.clip.id }] : [];
  });
  return {
    ...shifted,
    elements,
    ...(audioTracks && { audioTracks }),
    ...(markers && { markers }),
  };
}
