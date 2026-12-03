import type { Element, Track } from "../types";

const MIN_VIDEO_TRACK_Z_STRIDE = 100;

/** The first video lane is on top; element order breaks ties within a lane. */
export function createVideoLayerZIndexMap(
  tracks: readonly Track[] | undefined,
  elementCount: number
): Map<string, number> {
  const videoTracks = tracks?.filter((track) => track.type === "video") ?? [];
  // A cut can raise one clip over its neighbor and draw transition artwork above both.
  const stride = Math.max(MIN_VIDEO_TRACK_Z_STRIDE, elementCount + 2);
  return new Map(
    videoTracks.map((track, index) => [
      track.id,
      (videoTracks.length - index) * stride,
    ])
  );
}

export function getVideoElementZIndex(
  element: Element,
  index: number,
  trackZIndices: ReadonlyMap<string, number>
): number {
  return (trackZIndices.get(element.trackId ?? "") ?? 0) + index;
}

/** Place an outgoing iris-close above its incoming neighbor during that seam. */
export function getPresentationZIndex(element: Element, index: number, trackZ: ReadonlyMap<string, number>, elements: readonly Element[], aboveId?: string): number {
  const current = getVideoElementZIndex(element, index, trackZ);
  if (!aboveId) return current;
  const nextIndex = elements.findIndex((item) => item.id === aboveId);
  if (nextIndex < 0) return current;
  return Math.max(current, getVideoElementZIndex(elements[nextIndex], nextIndex, trackZ) + 1);
}
