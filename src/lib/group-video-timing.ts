import type { Element, GroupInfo, VideoStudioConfig } from "../types";
import { offsetKeyframes } from "./transform-keyframes";

/** A grouped left trim cannot reveal source media before any child's first frame. */
function groupSourceStart(config: VideoStudioConfig, group: GroupInfo): number {
  const children = new Set(group.childIds);
  return Math.max(
    0,
    ...config.elements
      .filter((element) => children.has(element.id) && element.type === "video")
      .map((element) =>
        element.type === "video"
          ? Math.ceil(
              group.from -
                (element.trimStart ?? 0) / (element.playbackRate ?? 1)
            )
          : 0
      )
  );
}

/** Keeps existing group timing projection and advances media only for a left-edge trim. */
export function updateVideoGroup(
  config: VideoStudioConfig,
  groupId: string,
  requestedPatch: Partial<GroupInfo>
): VideoStudioConfig {
  const group = config.groups?.find((candidate) => candidate.id === groupId);
  if (!group) {
    return config;
  }
  let patch = requestedPatch;
  const end = group.from + group.duration;
  const leftTrim =
    patch.from != null &&
    patch.duration != null &&
    patch.from + patch.duration === end;
  if (leftTrim && patch.from != null) {
    const from = Math.min(
      end - 1,
      Math.max(groupSourceStart(config, group), patch.from)
    );
    patch = { ...patch, from, duration: end - from };
  }
  const childIds = new Set(group.childIds);
  return {
    ...config,
    groups: config.groups?.map((candidate) =>
      candidate.id === groupId ? { ...candidate, ...patch } : candidate
    ),
    elements: config.elements.map((element) => {
      if (!childIds.has(element.id)) {
        return element;
      }
      const childPatch: Partial<Element> & { trimStart?: number } = {};
      if (patch.from != null) {
        childPatch.from = patch.from;
      }
      if (patch.duration != null) {
        childPatch.duration = patch.duration;
      }
      if (patch.trackId != null) {
        childPatch.trackId = patch.trackId;
      }
      if (leftTrim && patch.from != null && element.keyframes) {
        childPatch.keyframes = offsetKeyframes(element.keyframes, element.from - patch.from);
      }
      if (leftTrim && patch.from != null && element.type === "video") {
        childPatch.trimStart = Math.max(
          0,
          (element.trimStart ?? 0) +
            (patch.from - group.from) * (element.playbackRate ?? 1)
        );
      }
      return Object.keys(childPatch).length
        ? ({ ...element, ...childPatch } as Element)
        : element;
    }),
  };
}
