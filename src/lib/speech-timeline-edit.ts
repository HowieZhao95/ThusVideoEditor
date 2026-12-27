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
import { captionName, captionPrefix } from "./captions";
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
  const starts = new Map(
    [...config.elements, ...(config.audioTracks ?? [])].map((c) => [c.id, c.from])
  );
  if (
    [...pictures.slice(1), ...sounds.slice(1)].some((p) =>
      starts.has(p.clip.id)
    )
  )
    return config;
  const audioTracks = shifted.audioTracks?.flatMap((a) =>
    a.id === voice?.id ? sounds.map((s) => s.clip) : [a]
  );
  if (newAudioOverlap(config.audioTracks ?? [], audioTracks ?? []))
    return config;
  const targets = new Set([captionPrefix(selected.id)]);
  if (voice) targets.add(captionPrefix(voice.id));
  if (video) targets.add(captionPrefix(video.id));
  // Follow actual source movement, including linked audio, without shifting unrelated lanes.
  const moved = new Map<string, number>();
  for (const clip of [...shifted.elements, ...(shifted.audioTracks ?? [])]) {
    if ("type" in clip && clip.type !== "video") continue;
    const start = starts.get(clip.id);
    if (start !== undefined && start !== clip.from)
      moved.set(captionPrefix(clip.id), clip.from - start);
  }
  const elements: VideoStudioConfig["elements"] = [];
  for (const el of shifted.elements) {
    if (el.id === video?.id) {
      elements.push(...pictures.map((p) => p.clip));
      continue;
    }
    if (el.type !== "text" || el.role !== "subtitle") {
      elements.push(el);
      continue;
    }
    // Clip IDs are URI encoded, so the first colon always separates the segment ID.
    const prefix = el.id.slice(0, el.id.indexOf(":") + 1);
    const targetLine = targets.has(prefix);
    const start = starts.get(el.id) ?? el.from;
    const delta = moved.get(prefix);
    const from = targetLine
      ? compressedFrame(start, cuts)
      : delta === undefined ? el.from : start + delta;
    const duration = targetLine
      ? compressedFrame(start + el.duration, cuts) - from
      : el.duration;
    const replacement = targetLine && edit.captions?.find(
      (c) => c.id === el.id && c.expected === el.content
    );
    const content = replacement ? replacement.text : el.content;
    if (from === start && duration === el.duration && content === el.content) {
      elements.push(el);
      continue;
    }
    if (locked.has(el.trackId ?? "V1") || from < 0) return config;
    if (duration <= 0 || (replacement && !content)) continue;
    // Older captions predate the explicit autoName flag.
    const autoName = el.autoName ?? el.name === captionName(el.content);
    elements.push({
      ...el, from, duration, content,
      name: autoName && content !== el.content ? captionName(content) : el.name,
    });
  }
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
