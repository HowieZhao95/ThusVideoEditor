import {
  AudioTrackSchema,
  type AudioOrigin,
  type AudioTrack,
  type Track,
  type VideoStudioConfig,
} from "../types";
import { sameTiming } from "./clip-time-edits";
import type { TimedMediaClip } from "./speed-curve";

export type AudioTreatmentMode = "denoise" | "vocals" | "background" | "both";
type Identity = { clipId: string; fps: number; expected: TimedMediaClip };
export type AudioTreatmentAction = Identity &
  (
    | { type: "RESTORE_AUDIO_TREATMENT" }
    | {
        type: "APPLY_AUDIO_TREATMENT";
        mode: AudioTreatmentMode;
        id: string;
        name: string;
        backgroundName: string;
        siblingId: string;
        origin: AudioOrigin;
        clean?: string;
        vocals?: string;
        background?: string;
        amount?: number;
        reuse?: boolean;
      }
  );
export function audioOrigin(clip: TimedMediaClip, fps: number): AudioOrigin {
  return {
    src: clip.src,
    trimStartSeconds: clip.trimStart / fps,
    rate: clip.playbackRate,
    loop: clip.loop ?? false,
    preservePitch: clip.preservePitch ?? false,
    ...(clip.retimeSource && { retimeSource: clip.retimeSource }),
  };
}
export function originalAudioTrack(clip: AudioTrack, fps: number): AudioTrack {
  const effect = clip.audioTreatment;
  if (!effect) return clip;
  const original = effect.origin;
  return {
    ...clip,
    src: original.src,
    trimStart: original.trimStartSeconds * fps + clip.trimStart * original.rate,
    playbackRate: clip.playbackRate * original.rate,
    preservePitch: original.preservePitch,
    loop: original.loop,
    retimeSource: original.retimeSource,
    audioTreatment: undefined,
    trimEnd: undefined,
  };
}
export function applyAudioTreatment(
  config: VideoStudioConfig,
  action: AudioTreatmentAction,
  place: (
    c: VideoStudioConfig,
    a: AudioTrack
  ) => { tracks: Track[]; audio: AudioTrack }
): VideoStudioConfig {
  const audio = config.audioTracks?.find((a) => a.id === action.clipId),
    picture = config.elements.find((e) => e.id === action.clipId);
  const clip = audio ?? (picture?.type === "video" ? picture : undefined);
  if (
    !clip ||
    config.fps !== action.fps ||
    !sameTiming(clip, action.expected) ||
    config.tracks?.some((t) => t.id === clip.trackId && t.locked)
  )
    return config;
  if (!audio && picture?.type === "video" && picture.linkedAudioId)
    return config;
  const sibling = audio?.audioTreatment?.siblingId
    ? config.audioTracks?.find((a) => a.id === audio.audioTreatment?.siblingId)
    : undefined;
  if (
    sibling &&
    (sibling.from !== clip.from ||
      sibling.duration !== clip.duration ||
      config.tracks?.some((t) => t.id === sibling.trackId && t.locked))
  )
    return config;
  if (
    audio &&
    sibling?.audioTreatment?.mode === "both" &&
    sibling.audioTreatment.siblingId === audio.id &&
    audio.audioTreatment?.mode !== "both"
  ) {
    return applyAudioTreatment(
      config,
      {
        ...action,
        clipId: sibling.id,
        expected: sibling,
        ...(action.type === "APPLY_AUDIO_TREATMENT" && { siblingId: audio.id }),
      },
      place
    );
  }
  const others = (config.audioTracks ?? []).filter(
    (a) => a.id !== audio?.id && a.id !== sibling?.id
  );
  if (action.type === "RESTORE_AUDIO_TREATMENT") {
    if (!audio?.audioTreatment) return config;
    const restored = originalAudioTrack(audio, config.fps);
    if (restored.playbackRate < 0.25 || restored.playbackRate > 4)
      return config;
    return { ...config, audioTracks: [...others, restored] };
  }
  const src =
    action.mode === "denoise"
      ? action.clean
      : action.mode === "background"
        ? action.background
        : action.vocals;
  if (!src || (action.mode === "both" && !action.background)) return config;
  const id = audio?.id ?? action.id;
  if (
    others.some((a) => a.id === id || a.id === action.siblingId) ||
    action.siblingId === id
  )
    return config;
  const treatment = {
    mode: action.mode,
    origin: action.origin,
    amount: action.amount,
    vocals: action.vocals,
    background: action.background,
    ...(action.mode === "both" && { siblingId: action.siblingId }),
  };
  const replacement = AudioTrackSchema.parse({
    ...clip,
    id,
    src,
    name: action.name,
    from: clip.from,
    duration: clip.duration,
    volume: clip.volume,
    linkedVideoId: audio ? audio.linkedVideoId : clip.id,
    ...(!action.reuse && {
      trimStart: 0,
      trimEnd: undefined,
      playbackRate: 1,
      preservePitch: false,
      loop: false,
    }),
    retimeSource: undefined,
    audioTreatment: treatment,
  });
  const placed = place({ ...config, audioTracks: others }, replacement);
  let tracks = placed.tracks;
  const audioTracks = [...others, placed.audio];
  if (action.mode === "both") {
    const background = {
      ...replacement,
      id: action.siblingId,
      src: action.background!,
      name: action.backgroundName,
      linkedVideoId: undefined,
      trackId: sibling?.trackId,
      audioTreatment: {
        ...treatment,
        mode: "background" as const,
        siblingId: id,
      },
    };
    const second = place({ ...config, tracks, audioTracks }, background);
    tracks = second.tracks;
    audioTracks.push(second.audio);
  }
  const elements = audio
    ? config.elements
    : config.elements.map((e) =>
        e.id === clip.id && e.type === "video"
          ? { ...e, volume: 0, linkedAudioId: id, audioLinked: true }
          : e
      );
  return { ...config, elements, audioTracks, tracks };
}
