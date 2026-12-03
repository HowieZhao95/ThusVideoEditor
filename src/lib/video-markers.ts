import type { VideoMarker, VideoStudioConfig } from "../types";

export function markerClip(config: VideoStudioConfig, clipId: string) {
  return (
    config.elements.find((clip) => clip.id === clipId) ??
    config.audioTracks?.find((clip) => clip.id === clipId)
  );
}
export function markerSourceBounds(config: VideoStudioConfig, clipId: string) {
  const clip = markerClip(config, clipId);
  if (!clip) {
    return null;
  }
  const start = "trimStart" in clip ? (clip.trimStart ?? 0) : 0;
  const rate = "playbackRate" in clip ? (clip.playbackRate ?? 1) : 1;
  return { clip, start, rate, end: start + clip.duration * rate };
}
export function markerFrame(
  config: VideoStudioConfig,
  marker: VideoMarker
): number | null {
  if (marker.kind === "project") {
    return marker.frame;
  }
  const bounds = markerSourceBounds(config, marker.clipId);
  if (
    !bounds ||
    marker.sourceFrame < bounds.start ||
    marker.sourceFrame > bounds.end
  ) {
    return null;
  }
  return bounds.clip.from + (marker.sourceFrame - bounds.start) / bounds.rate;
}
export function validMarker(
  config: VideoStudioConfig,
  marker: VideoMarker
): boolean {
  return marker.kind === "project" || markerFrame(config, marker) !== null;
}
