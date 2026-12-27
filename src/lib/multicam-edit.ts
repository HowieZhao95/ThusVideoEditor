import { normalizeMediaReference } from "../media-environment";
import {
  AudioTrackSchema,
  DEFAULT_TRACKS,
  type AudioTrack,
  type Element,
  type MultiCameraGroup,
  type Track,
  type VideoElement,
  type VideoStudioConfig,
} from "../types";
import { sameTiming } from "./clip-time-edits";
import { sourceAtTime, timeAtSource } from "./speed-curve";
import { splitKeyframes } from "./transform-keyframes";

export type CreateMulticam = {
  type: "CREATE_MULTICAM";
  id: string;
  name: string;
  masterId: string;
  masterHasAudio: boolean;
  audioId: string;
  fps: number;
  angles: { expected: Element; offsetSeconds: number }[];
};
export type SwitchMulticam = {
  type: "SWITCH_MULTICAM";
  groupId: string;
  angleId: string;
  atFrame: number;
  id: string;
};
const video = (element: Element): element is VideoElement =>
  element.type === "video";
function slice(clip: VideoElement, skip: number, length: number, id: string) {
  let keys = clip.keyframes;
  if (keys && skip + length < clip.duration)
    keys = splitKeyframes(keys, skip + length)[0];
  if (keys && skip) keys = splitKeyframes(keys, skip)[1];
  return {
    ...clip,
    id,
    from: clip.from + skip,
    duration: length,
    trimStart: clip.trimStart + skip * clip.playbackRate,
    ...(keys && { keyframes: keys }),
    ...(skip && { enter: undefined, transition: undefined }),
    ...(skip + length < clip.duration && { exit: undefined }),
  };
}
function spans(group: MultiCameraGroup, targetFps: number) {
  const ranges = group.angles.map((a) => ({
    angle: a,
    start: Math.round(a.offsetSeconds * targetFps),
    end: Math.round(
      (a.offsetSeconds + a.clip.duration / group.fps) * targetFps
    ),
  }));
  const times = [...new Set(ranges.flatMap((r) => [r.start, r.end]))].sort(
    (a, b) => a - b
  );
  const out: {
    start: number;
    end: number;
    angle: MultiCameraGroup["angles"][number];
  }[] = [];
  for (let i = 0; i < times.length - 1; i++) {
    const start = times[i],
      end = times[i + 1],
      available = ranges.filter((r) => r.start <= start && r.end >= end);
    const angle = (
      available.find((r) => r.angle.clip.id === group.masterId) ??
      available.find((r) => r.angle === out.at(-1)?.angle) ??
      available[0]
    )?.angle;
    if (!angle) continue;
    const prior = out.at(-1);
    if (prior?.angle === angle && prior.end === start) prior.end = end;
    else out.push({ start, end, angle });
  }
  return out;
}
export function createMulticam(
  config: VideoStudioConfig,
  action: CreateMulticam,
  place: (
    config: VideoStudioConfig,
    a: AudioTrack
  ) => { tracks: Track[]; audio: AudioTrack }
): VideoStudioConfig {
  if (
    action.fps !== config.fps ||
    !action.name.trim() ||
    action.angles.length < 2 ||
    config.multicamGroups?.some((g) => g.id === action.id)
  )
    return config;
  const ids = new Set(action.angles.map((a) => a.expected.id)),
    locked = new Set(config.tracks?.filter((t) => t.locked).map((t) => t.id));
  if (
    ids.size !== action.angles.length ||
    config.groups?.some((g) => g.childIds.some((id) => ids.has(id)))
  )
    return config;
  const angles: MultiCameraGroup["angles"] = [];
  const anchor = action.angles.find(
    (a) => a.expected.id === action.masterId
  )?.offsetSeconds;
  if (anchor === undefined) return config;
  for (const choice of action.angles) {
    const clip = config.elements.find((e) => e.id === choice.expected.id);
    if (
      clip?.type !== "video" ||
      !video(choice.expected) ||
      clip.camera ||
      locked.has(clip.trackId ?? "V1") ||
      !sameTiming(clip, choice.expected) ||
      !Number.isFinite(choice.offsetSeconds)
    )
      return config;
    angles.push({ clip, offsetSeconds: choice.offsetSeconds - anchor });
  }
  const group: MultiCameraGroup = {
    id: action.id,
    name: action.name.trim(),
    fps: config.fps,
    masterId: action.masterId,
    angles,
  };
  const master = angles.find((a) => a.clip.id === action.masterId)!.clip;
  const intervals = spans(group, config.fps);
  if (!intervals.length) return config;
  const origin = Math.max(master.from, -intervals[0].start);
  let trackId = master.trackId ?? "V1",
    tracks = [...(config.tracks?.length ? config.tracks : DEFAULT_TRACKS)];
  const other = config.elements.filter((e) => !ids.has(e.id));
  if (
    other.some(
      (e) =>
        e.trackId === trackId &&
        intervals.some(
          (i) =>
            origin + i.start < e.from + e.duration && e.from < origin + i.end
        )
    )
  ) {
    let n = 1;
    while (tracks.some((t) => t.id === "MC" + n)) n++;
    trackId = "MC" + n;
    tracks.unshift({
      id: trackId,
      type: "video",
      name: group.name,
      locked: false,
      muted: false,
    });
  }
  const pictures = intervals.map(({ angle, start, end }, index) => {
    const offset = Math.max(
      0,
      start - Math.round(angle.offsetSeconds * config.fps)
    );
    const picture = slice(
      angle.clip,
      offset,
      end - start,
      angle.clip.id === master.id ? master.id : `${action.id}-initial-${index}`
    );
    return {
      ...picture,
      from: origin + start,
      trackId,
      volume: 0,
      linkedAudioId: undefined,
      audioLinked: undefined,
      transition: undefined,
      camera: { groupId: group.id, angleId: angle.clip.id },
    };
  });
  if (pictures.some((p) => other.some((e) => e.id === p.id))) return config;
  const linkedIds = new Set(
    angles.map((a) => a.clip.linkedAudioId).filter((id) => !!id)
  );
  if (
    config.audioTracks?.some(
      (a) => linkedIds.has(a.id) && locked.has(a.trackId ?? "A1")
    )
  )
    return config;
  let audioTracks = (config.audioTracks ?? []).filter(
    (a) => !linkedIds.has(a.id)
  );
  const linked = config.audioTracks?.find((a) => a.id === master.linkedAudioId);
  if (linked || action.masterHasAudio) {
    if (audioTracks.some((a) => a.id === action.audioId)) return config;
    const audio = linked
      ? {
          ...linked,
          from: linked.from + origin - master.from,
          linkedVideoId: undefined,
        }
      : AudioTrackSchema.parse({
          ...master,
          id: action.audioId,
          name: master.name,
          from: origin,
          linkedVideoId: undefined,
        });
    const placed = place({ ...config, tracks, audioTracks }, audio);
    tracks = placed.tracks;
    audioTracks = [...audioTracks, placed.audio];
  }
  const markers = config.markers?.map((m) => {
    if (m.kind !== "clip") return m;
    const angle = angles.find(
      (a) => a.clip.id === m.clipId || a.clip.linkedAudioId === m.clipId
    );
    if (!angle || m.clipId === master.id || m.clipId === linked?.id) return m;
    const original =
      angle.clip.id === m.clipId
        ? angle.clip
        : config.audioTracks?.find((a) => a.id === m.clipId);
    if (!original) return m;
    const frame =
      origin +
      Math.round(
        angle.offsetSeconds * config.fps +
          original.from -
          angle.clip.from +
          (m.sourceFrame - original.trimStart) / original.playbackRate
      );
    return {
      kind: "project" as const,
      id: m.id,
      name: m.name,
      frame: Math.max(0, frame),
    };
  });
  return {
    ...config,
    tracks,
    elements: [...other, ...pictures],
    audioTracks,
    multicamGroups: [...(config.multicamGroups ?? []), group],
    ...(markers && { markers }),
  };
}
export function switchMulticam(
  config: VideoStudioConfig,
  cut: SwitchMulticam
): VideoStudioConfig {
  const group = config.multicamGroups?.find((g) => g.id === cut.groupId);
  const clip = config.elements.find(
    (e): e is VideoElement =>
      video(e) &&
      e.camera?.groupId === cut.groupId &&
      e.from <= cut.atFrame &&
      cut.atFrame < e.from + e.duration
  );
  const old = group?.angles.find((a) => a.clip.id === clip?.camera?.angleId),
    next = group?.angles.find((a) => a.clip.id === cut.angleId);
  if (
    !group ||
    !clip ||
    !old ||
    !next ||
    !Number.isSafeInteger(cut.atFrame) ||
    old === next ||
    config.tracks?.some((t) => t.id === clip.trackId && t.locked)
  )
    return config;
  const fps = config.fps,
    local = cut.atFrame - clip.from;
  const currentSeconds = (clip.trimStart + local * clip.playbackRate) / fps;
  let angleSeconds = currentSeconds;
  if (normalizeMediaReference(clip.src) !== normalizeMediaReference(old.clip.src)) {
    const source = clip.retimeSource?.src ?? clip.src;
    if (
      normalizeMediaReference(source) !==
      normalizeMediaReference(old.clip.retimeSource?.src ?? old.clip.src)
    )
      return config;
    // Each encoded shot has its own clock. Sample inside the current frame,
    // so reversed frame zero matches the last visible frame of the original.
    const center = currentSeconds + clip.playbackRate / (2 * fps);
    const originalSeconds = clip.retimeSource
      ? sourceAtTime(clip.retimeSource, center)
      : center;
    const librarySeconds = old.clip.retimeSource
      ? timeAtSource(old.clip.retimeSource, originalSeconds)
      : originalSeconds;
    angleSeconds = Math.floor(librarySeconds * group.fps + 1e-7) / group.fps;
  }
  const master =
    old.offsetSeconds +
    (angleSeconds - old.clip.trimStart / group.fps) / old.clip.playbackRate;
  const relative = master - next.offsetSeconds,
    clockRate = clip.playbackRate / old.clip.playbackRate;
  if (relative < -1e-7 || relative >= next.clip.duration / group.fps)
    return config;
  const length = Math.min(
    clip.duration - local,
    Math.round(((next.clip.duration / group.fps - relative) * fps) / clockRate)
  );
  const rate = next.clip.playbackRate * clockRate;
  if (length < 1 || rate < 0.25 || rate > 4) return config;
  const selected = slice(clip, local, length, local ? cut.id : clip.id);
  const picture: VideoElement = {
    ...selected,
    src: next.clip.src,
    name: next.clip.name,
    trimStart: Math.max(
      0,
      (next.clip.trimStart / group.fps + relative * next.clip.playbackRate) *
        fps
    ),
    trimEnd: undefined,
    playbackRate: rate,
    volume: 0,
    linkedAudioId: undefined,
    audioLinked: undefined,
    coverSrc: next.clip.coverSrc,
    sourceCrop: next.clip.sourceCrop,
    objectFit: next.clip.objectFit,
    effects: next.clip.effects,
    colorGrade: next.clip.colorGrade,
    preservePitch: next.clip.preservePitch,
    loop: next.clip.loop,
    retimeSource: next.clip.retimeSource,
    stabilization: next.clip.stabilization,
    camera: { groupId: group.id, angleId: next.clip.id },
  };
  const parts = [...(local ? [slice(clip, 0, local, clip.id)] : []), picture];
  if (local + length < clip.duration)
    parts.push(
      slice(
        clip,
        local + length,
        clip.duration - local - length,
        cut.id + "-return"
      )
    );
  if (
    parts.some(
      (p) => p.id !== clip.id && config.elements.some((e) => e.id === p.id)
    )
  )
    return config;
  const markers = config.markers?.map((m) => {
    if (m.kind !== "clip" || m.clipId !== clip.id) return m;
    const at = clip.from + (m.sourceFrame - clip.trimStart) / clip.playbackRate;
    const p = parts.find((e) => e.from <= at && at < e.from + e.duration);
    return p
      ? {
          ...m,
          clipId: p.id,
          sourceFrame: p.trimStart + (at - p.from) * p.playbackRate,
        }
      : m;
  });
  return {
    ...config,
    elements: config.elements.flatMap((e) => (e.id === clip.id ? parts : [e])),
    ...(markers && { markers }),
  };
}
