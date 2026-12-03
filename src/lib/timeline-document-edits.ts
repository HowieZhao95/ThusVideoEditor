import type { Element, VideoStudioConfig } from "../types";

const laneId = (trackId: string | undefined) => trackId ?? "V1";

/** Until grouped clips have a shared ripple contract, reject instead of partially moving them. */
function editableTrack(config: VideoStudioConfig, item: Element): boolean {
  return !(
    config.tracks?.some(
      (track) => track.id === laneId(item.trackId) && track.locked
    ) ||
    (config.groups ?? []).some(
      (group) => laneId(group.trackId) === laneId(item.trackId)
    )
  );
}

function hasOverlaps(items: Element[]): boolean {
  const sorted = [...items].sort(
    (a, b) => a.from - b.from || a.id.localeCompare(b.id)
  );
  return sorted.some(
    (item, index) =>
      index > 0 &&
      sorted[index - 1].from + sorted[index - 1].duration > item.from
  );
}

export function rippleDeleteElement(
  config: VideoStudioConfig,
  elementId: string
): VideoStudioConfig | null {
  const target = config.elements.find((element) => element.id === elementId);
  if (!(target && editableTrack(config, target))) {
    return null;
  }
  const lane = config.elements.filter(
    (element) => laneId(element.trackId) === laneId(target.trackId)
  );
  if (hasOverlaps(lane)) {
    return null;
  }
  const linkedIds = new Map<string, number | null>();
  for (const element of lane) {
    if (element.type !== "video" || !element.linkedAudioId || element.audioLinked === false) continue;
    if (element.id === target.id) linkedIds.set(element.linkedAudioId, null);
    else if (element.from >= target.from + target.duration) linkedIds.set(element.linkedAudioId, -target.duration);
  }
  const audio = config.audioTracks ?? [];
  for (const clip of audio) {
    if (!linkedIds.has(clip.id)) continue;
    const delta = linkedIds.get(clip.id);
    if (config.tracks?.some((track) => track.id === clip.trackId && track.locked) || (delta !== null && delta !== undefined && clip.from + delta < 0)) return null;
  }
  const movedAudio = audio.filter((clip) => linkedIds.get(clip.id) !== null).map((clip) => ({ ...clip, from: clip.from + (linkedIds.get(clip.id) ?? 0) }));
  const overlaps = (a: typeof audio[number], b: typeof audio[number]) => a.trackId === b.trackId && a.from < b.from + b.duration && b.from < a.from + a.duration;
  for (let i = 0; i < movedAudio.length; i++) for (let j = i + 1; j < movedAudio.length; j++) {
    const a = audio.find((clip) => clip.id === movedAudio[i].id)!;
    const b = audio.find((clip) => clip.id === movedAudio[j].id)!;
    if (overlaps(movedAudio[i], movedAudio[j]) && !overlaps(a, b)) return null;
  }
  return {
    ...config,
    ...(config.audioTracks ? { audioTracks: movedAudio } : {}),
    ...(config.markers
      ? {
          markers: config.markers.filter(
            (marker) => marker.kind !== "clip" || (marker.clipId !== target.id && linkedIds.get(marker.clipId) !== null)
          ),
        }
      : {}),
    elements: config.elements
      .filter((element) => element.id !== target.id)
      .map((element) =>
        laneId(element.trackId) === laneId(target.trackId) &&
        element.from >= target.from + target.duration
          ? { ...element, from: element.from - target.duration }
          : element
      ),
  };
}

export function insertElementBefore(
  config: VideoStudioConfig,
  elementId: string,
  beforeId: string | null
): VideoStudioConfig | null {
  const target = config.elements.find((element) => element.id === elementId);
  const before =
    beforeId === null
      ? undefined
      : config.elements.find((element) => element.id === beforeId);
  if (
    !target ||
    (beforeId !== null && !before) ||
    before?.id === target.id ||
    (before && laneId(target.trackId) !== laneId(before.trackId)) ||
    !editableTrack(config, target)
  ) {
    return null;
  }
  const lane = config.elements.filter(
    (element) => laneId(element.trackId) === laneId(target.trackId)
  );
  if (hasOverlaps(lane)) {
    return null;
  }
  const others = lane.filter((element) => element.id !== target.id);
  if (!others.length) {
    return null;
  }
  const destination = before
    ? before.from
    : Math.max(...others.map((element) => element.from + element.duration));
  const movingEarlier = target.from > destination;
  const targetFrom = movingEarlier
    ? destination
    : destination - target.duration;
  if (targetFrom === target.from) {
    return null;
  }
  return {
    ...config,
    elements: config.elements.map((element) => {
      if (element.id === target.id) {
        return {
          ...element,
          from: targetFrom,
        };
      }
      if (laneId(element.trackId) !== laneId(target.trackId)) {
        return element;
      }
      if (
        movingEarlier &&
        element.from >= destination &&
        element.from < target.from
      ) {
        return { ...element, from: element.from + target.duration };
      }
      if (
        !movingEarlier &&
        element.from >= target.from + target.duration &&
        element.from < destination
      ) {
        return { ...element, from: element.from - target.duration };
      }
      return element;
    }),
  };
}
