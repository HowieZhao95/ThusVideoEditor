import { normalizeMediaReference } from "../media-environment";
import {
  ImageElementSchema,
  RetimeSourceSchema,
  type AudioTrack,
  type RetimeSource,
  type VideoElement,
  type VideoStudioConfig,
} from "../types";
import { sourceAtTime, timeAtSource, type TimedMediaClip } from "./speed-curve";
import { stabilizedClip } from "./stabilized-crop";
import {
  animatedRect,
  retimeKeyframes,
  splitKeyframes,
  valueAtFrame,
} from "./transform-keyframes";

const laneOf = (element: { trackId?: string }) => element.trackId ?? "V1";

/** Ripple later pictures and their linked sounds. The caller replaces the selected picture in the same write. */
export function shiftFollowingPictures(
  config: VideoStudioConfig,
  target: VideoElement,
  boundary: number,
  delta: number
) {
  const lane = laneOf(target);
  const locked = new Set(
    config.tracks?.filter((track) => track.locked).map((track) => track.id)
  );
  if (locked.has(lane)) return null;
  const groups = config.groups ?? [];
  if (
    groups.some(
      (g) =>
        g.childIds.includes(target.id) ||
        (laneOf(g) === lane &&
          g.from < boundary &&
          g.from + g.duration > boundary)
    )
  )
    return null;
  const followingGroups = groups.filter(
    (g) => laneOf(g) === lane && g.from >= boundary
  );
  const members = new Set(followingGroups.flatMap((group) => group.childIds));
  const sounds = new Set<string>();
  const elements = config.elements.map((clip) => {
    if (
      clip.id === target.id ||
      !(
        members.has(clip.id) ||
        (laneOf(clip) === lane && clip.from >= boundary)
      )
    )
      return clip;
    if (
      clip.type === "video" &&
      clip.audioLinked !== false &&
      clip.linkedAudioId
    )
      sounds.add(clip.linkedAudioId);
    return { ...clip, from: clip.from + delta };
  });
  if (
    config.elements.some(
      (clip) =>
        clip.id !== target.id &&
        laneOf(clip) === lane &&
        clip.from < boundary &&
        clip.from + clip.duration > boundary
    )
  )
    return null;
  const audioTracks = config.audioTracks?.map((clip) =>
    sounds.has(clip.id) ? { ...clip, from: clip.from + delta } : clip
  );
  if (
    audioTracks?.some(
      (clip) =>
        sounds.has(clip.id) &&
        (clip.from < 0 || locked.has(clip.trackId ?? "A1"))
    )
  )
    return null;
  return {
    ...config,
    elements,
    ...(audioTracks && { audioTracks }),
    ...(followingGroups.length && {
      groups: groups.map((g) =>
        followingGroups.includes(g) ? { ...g, from: g.from + delta } : g
      ),
    }),
    ...(config.duration !== undefined &&
      config.duration >= boundary && {
        duration: Math.max(1, config.duration + delta),
      }),
  };
}

function intersects(a: AudioTrack, b: AudioTrack) {
  return (
    (a.trackId ?? "A1") === (b.trackId ?? "A1") &&
    a.from < b.from + b.duration &&
    b.from < a.from + a.duration
  );
}
export function newAudioOverlap(
  before: readonly AudioTrack[],
  after: readonly AudioTrack[]
) {
  const previous = new Map(before.map((clip) => [clip.id, clip]));
  return after.some((clip, index) => {
    const old = previous.get(clip.id);
    return after.slice(index + 1).some((other) => {
      const neighbor = previous.get(other.id);
      if (old === clip && neighbor === other) return false;
      return (
        intersects(clip, other) &&
        !(old && neighbor && intersects(old, neighbor))
      );
    });
  });
}

export type InsertFreezeFrame = {
  type: "INSERT_FREEZE_FRAME";
  elementId: string;
  atFrame: number;
  duration: number;
  sourceFrame: number;
  expectedSrc: string;
  image: string;
  name: string;
  id: string;
  bakedCrop?: boolean;
};

export function insertFreezeFrame(
  config: VideoStudioConfig,
  edit: InsertFreezeFrame
): VideoStudioConfig {
  const el = config.elements.find((e) => e.id === edit.elementId);
  if (
    el?.type !== "video" ||
    !edit.image ||
    !Number.isSafeInteger(edit.atFrame) ||
    !Number.isSafeInteger(edit.duration) ||
    edit.duration < 1 ||
    config.elements.some(
      (e) => e.id === edit.id || e.id === edit.id + "-right"
    ) ||
    normalizeMediaReference(el.src) !== normalizeMediaReference(edit.expectedSrc)
  )
    return config;
  const cut = edit.atFrame,
    local = cut - el.from,
    span = edit.duration;
  if (
    local < 0 ||
    local >= el.duration ||
    Math.abs(el.trimStart + local * el.playbackRate - edit.sourceFrame) > 1e-6
  )
    return config;
  const shifted = shiftFollowingPictures(config, el, cut, span);
  if (!shifted) return config;
  const paired =
    el.audioLinked !== false && el.linkedAudioId
      ? config.audioTracks?.find((clip) => clip.id === el.linkedAudioId)
      : undefined;
  if (
    paired &&
    config.tracks?.some(
      (track) => track.id === (paired.trackId ?? "A1") && track.locked
    )
  )
    return config;
  const curves =
    local && el.keyframes ? splitKeyframes(el.keyframes, local) : undefined;
  const left: VideoElement | undefined =
    local > 0
      ? {
          ...el,
          duration: local,
          exit: undefined,
          ...(curves && { keyframes: curves[0] }),
        }
      : undefined;
  const right: VideoElement = {
    ...el,
    id: left ? edit.id + "-right" : el.id,
    from: cut + span,
    duration: el.duration - local,
    trimStart: edit.sourceFrame,
    ...(left && { enter: undefined, transition: undefined }),
    ...(curves && { keyframes: curves[1] }),
  };
  const audioCut = paired
    ? Math.max(0, Math.min(paired.duration, cut - paired.from))
    : 0;
  const audioSourceCut = paired
    ? paired.trimStart + audioCut * paired.playbackRate
    : 0;
  let rightAudioId: string | undefined;
  let audioTracks = shifted.audioTracks;
  if (paired) {
    const parts: AudioTrack[] = [];
    if (audioCut > 0)
      parts.push({
        ...paired,
        duration: audioCut,
        linkedVideoId: left?.id,
        envelopeDuration: paired.envelopeDuration ?? paired.duration,
      });
    if (audioCut < paired.duration) {
      rightAudioId = audioCut > 0 ? edit.id + "-audio" : paired.id;
      if (
        rightAudioId !== paired.id &&
        audioTracks?.some((a) => a.id === rightAudioId)
      )
        return config;
      parts.push({
        ...paired,
        id: rightAudioId,
        linkedVideoId: right.id,
        from: Math.max(cut, paired.from) + span,
        duration: paired.duration - audioCut,
        trimStart: audioSourceCut,
        envelopeOffset: (paired.envelopeOffset ?? 0) + audioCut,
        envelopeDuration: paired.envelopeDuration ?? paired.duration,
      });
    }
    if (left && !audioCut) {
      delete left.linkedAudioId;
      delete left.audioLinked;
    }
    right.linkedAudioId = rightAudioId;
    if (!rightAudioId) delete right.audioLinked;
    audioTracks = audioTracks?.flatMap((clip) =>
      clip.id === paired.id ? parts : [clip]
    );
  } else if (left && el.audioLinked === false) {
    delete right.linkedAudioId;
    delete right.audioLinked;
  }
  if (newAudioOverlap(config.audioTracks ?? [], audioTracks ?? []))
    return config;
  const still = ImageElementSchema.parse({
    id: edit.id,
    type: "image",
    name: edit.name,
    src: edit.image,
    from: cut,
    duration: span,
    trackId: el.trackId,
    ...animatedRect(el, local),
    opacity: valueAtFrame(el, "opacity", local),
    sourceCrop: edit.bakedCrop
      ? undefined
      : stabilizedClip(el, cut, config.fps).sourceCrop,
    objectFit: edit.bakedCrop ? "fill" : el.objectFit,
  });
  const markers = shifted.markers?.map((m) => {
    if (m.kind !== "clip") return m;
    if (left && m.clipId === el.id && m.sourceFrame >= edit.sourceFrame)
      return { ...m, clipId: right.id };
    if (
      paired &&
      rightAudioId &&
      m.clipId === paired.id &&
      m.sourceFrame >= audioSourceCut
    )
      return { ...m, clipId: rightAudioId };
    return m;
  });
  return {
    ...shifted,
    elements: shifted.elements.flatMap((e) =>
      e.id === el.id ? [...(left ? [left] : []), still, right] : [e]
    ),
    ...(audioTracks && { audioTracks }),
    ...(markers && { markers }),
  };
}

export type RetimeOutput = {
  src: string;
  duration: number;
  trimStart: number;
  retimeSource?: RetimeSource;
  loop?: boolean;
};
export type ApplyClipRetime = {
  type: "APPLY_CLIP_RETIME";
  elementId: string;
  fps: number;
  expected: VideoElement;
  output: RetimeOutput;
  linked?: { expected: AudioTrack; output: RetimeOutput };
};
function normalizedRecipe(recipe?: RetimeSource) {
  return recipe && { ...recipe, src: normalizeMediaReference(recipe.src) };
}
export function sameTiming(a: TimedMediaClip, b: TimedMediaClip) {
  return (
    a.id === b.id &&
    normalizeMediaReference(a.src) === normalizeMediaReference(b.src) &&
    a.from === b.from &&
    a.trimStart === b.trimStart &&
    a.duration === b.duration &&
    a.playbackRate === b.playbackRate &&
    a.preservePitch === b.preservePitch &&
    a.loop === b.loop &&
    a.trackId === b.trackId &&
    JSON.stringify(normalizedRecipe(a.retimeSource)) ===
      JSON.stringify(normalizedRecipe(b.retimeSource))
  );
}
function validOutput(output: RetimeOutput) {
  return (
    !!output.src &&
    Number.isSafeInteger(output.duration) &&
    output.duration >= 1 &&
    Number.isFinite(output.trimStart) &&
    output.trimStart >= 0 &&
    (!output.retimeSource ||
      RetimeSourceSchema.safeParse(output.retimeSource).success)
  );
}
function remapMarker(
  old: TimedMediaClip,
  next: RetimeOutput,
  frame: number,
  fps: number
) {
  const original = old.retimeSource
    ? sourceAtTime(old.retimeSource, frame / fps)
    : frame / fps;
  return Math.max(
    0,
    (next.retimeSource ? timeAtSource(next.retimeSource, original) : original) *
      fps
  );
}
export function applyClipRetime(
  config: VideoStudioConfig,
  edit: ApplyClipRetime
): VideoStudioConfig {
  const target = config.elements.find((e) => e.id === edit.elementId);
  if (
    target?.type !== "video" ||
    config.fps !== edit.fps ||
    !sameTiming(target, edit.expected) ||
    !validOutput(edit.output)
  )
    return config;
  const pair =
    target.audioLinked !== false && target.linkedAudioId
      ? config.audioTracks?.find((a) => a.id === target.linkedAudioId)
      : undefined;
  if (
    pair
      ? !edit.linked ||
        !sameTiming(pair, edit.linked.expected) ||
        !validOutput(edit.linked.output) ||
        config.tracks?.some((t) => t.id === pair.trackId && t.locked)
      : !!edit.linked
  )
    return config;
  const delta = edit.output.duration - target.duration;
  const shifted = shiftFollowingPictures(
    config,
    target,
    target.from + target.duration,
    delta
  );
  if (!shifted) return config;
  const output = edit.output;
  const video: VideoElement = {
    ...target,
    ...output,
    playbackRate: 1,
    loop: output.loop ?? false,
    trimEnd: undefined,
    retimeSource: output.retimeSource,
    coverSrc: undefined,
    ...(target.keyframes &&
      delta && {
        keyframes: retimeKeyframes(
          target.keyframes,
          output.duration / target.duration
        ),
      }),
  };
  const linked = edit.linked?.output;
  const audioTracks = shifted.audioTracks?.map((a) => {
    if (a.id !== pair?.id || !linked) return a;
    const ratio = linked.duration / a.duration;
    return {
      ...a,
      ...linked,
      playbackRate: 1,
      loop: linked.loop ?? false,
      trimEnd: undefined,
      retimeSource: linked.retimeSource,
      fadeIn: Math.round(a.fadeIn * ratio),
      fadeOut: Math.round(a.fadeOut * ratio),
      ...(a.envelopeOffset !== undefined && {
        envelopeOffset: Math.round(a.envelopeOffset * ratio),
      }),
      ...(a.envelopeDuration !== undefined && {
        envelopeDuration: Math.max(1, Math.round(a.envelopeDuration * ratio)),
      }),
    };
  });
  if (newAudioOverlap(config.audioTracks ?? [], audioTracks ?? []))
    return config;
  const markers = config.markers?.map((m) => {
    if (m.kind !== "clip") return m;
    if (m.clipId === target.id)
      return {
        ...m,
        sourceFrame: remapMarker(target, output, m.sourceFrame, config.fps),
      };
    if (pair && linked && m.clipId === pair.id)
      return {
        ...m,
        sourceFrame: remapMarker(pair, linked, m.sourceFrame, config.fps),
      };
    return m;
  });
  return {
    ...shifted,
    elements: shifted.elements.map((e) => (e.id === target.id ? video : e)),
    ...(audioTracks && { audioTracks }),
    ...(markers && { markers }),
  };
}
