import type { Element, KeyframeChannel, TransformKeyframes } from "../types";

type Curve = NonNullable<TransformKeyframes["x"]>;
export const KEYFRAME_CHANNELS = [
  "x",
  "y",
  "scale",
  "opacity",
] as const satisfies readonly KeyframeChannel[];

/** Index of the first key at or after the local clip frame. */
function lowerBound(keys: Curve, frame: number) {
  let start = 0;
  let end = keys.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (keys[middle].frame < frame) start = middle + 1;
    else end = middle;
  }
  return start;
}

function sample(keys: Curve, frame: number) {
  const index = lowerBound(keys, frame);
  const next = keys[index];
  const previous = keys[index - 1];
  if (!previous) return next.value;
  if (!next) return previous.value;
  const fraction = (frame - previous.frame) / (next.frame - previous.frame);
  return previous.value + (next.value - previous.value) * fraction;
}

export function valueAtFrame(
  element: Element,
  channel: KeyframeChannel,
  frame: number
) {
  const keys = element.keyframes?.[channel];
  if (!keys?.length) return channel === "scale" ? 1 : element[channel];
  return sample(keys, frame);
}

/** Reuse this operation for stage gestures and diamond/numeric edits in the inspector. */
export function editTransformKey(
  keys: TransformKeyframes | undefined,
  channel: KeyframeChannel,
  frame: number,
  value?: number
): TransformKeyframes | undefined {
  const track = keys?.[channel] ?? [];
  const index = lowerBound(track, frame);
  const exists = track[index]?.frame === frame;
  if (value === undefined && !exists) return keys;
  if (exists && track[index].value === value) return keys;
  const next = track.slice();
  next.splice(
    index,
    exists ? 1 : 0,
    ...(value === undefined ? [] : [{ frame, value }])
  );
  const result = { ...keys, [channel]: next };
  if (!next.length) delete result[channel];
  return Object.keys(result).length ? result : undefined;
}

function mapCurves(
  keys: TransformKeyframes,
  map: (track: Curve, channel: KeyframeChannel) => Curve
) {
  const result: TransformKeyframes = {};
  for (const channel of KEYFRAME_CHANNELS) {
    const track = keys[channel];
    if (track?.length) result[channel] = map(track, channel);
  }
  return result;
}

export function offsetKeyframes(keys: TransformKeyframes, frames: number) {
  return mapCurves(keys, (track) =>
    track.map((key) => ({ ...key, frame: key.frame + frames }))
  );
}

export function splitKeyframes(keys: TransformKeyframes, cut: number) {
  function split(track: Curve, right: boolean) {
    const boundary = { frame: cut, value: sample(track, cut) };
    if (!right) return [...track.filter((key) => key.frame < cut), boundary];
    return [boundary, ...track.filter((key) => key.frame > cut)].map((key) => ({
      ...key,
      frame: key.frame - cut,
    }));
  }
  return [
    mapCurves(keys, (track) => split(track, false)),
    mapCurves(keys, (track) => split(track, true)),
  ] as const;
}

export function retimeKeyframes(keys: TransformKeyframes, ratio: number) {
  return mapCurves(keys, (track) => {
    const result: Curve = [];
    for (const key of track) {
      const frame = Math.round(key.frame * ratio);
      if (result.at(-1)?.frame === frame) result.pop();
      result.push({ ...key, frame });
    }
    return result;
  });
}

export function resizeKeyframes(
  keys: TransformKeyframes,
  sx: number,
  sy: number
) {
  return mapCurves(keys, (track, channel) => {
    if (channel !== "x" && channel !== "y") return track;
    return track.map((key) => ({
      ...key,
      value: key.value * (channel === "x" ? sx : sy),
    }));
  });
}

export function animatedRect(element: Element, localFrame: number) {
  const scale = valueAtFrame(element, "scale", localFrame);
  const width = element.width * scale;
  const height = element.height * scale;
  return {
    x: valueAtFrame(element, "x", localFrame) + (element.width - width) / 2,
    y: valueAtFrame(element, "y", localFrame) + (element.height - height) / 2,
    width,
    height,
  };
}

/** Map the stage's visible rectangle back to base geometry or the animated parameter at this frame. */
export function stageTransformPatch(
  element: Element,
  patch: Partial<Element>,
  frame: number
): Partial<Element> {
  if (!element.keyframes) return patch;
  const next = { ...patch };
  const local = frame - element.from;
  let keys = element.keyframes;
  let scale = valueAtFrame(element, "scale", local);
  if (
    keys.scale?.length &&
    (patch.width !== undefined || patch.height !== undefined)
  ) {
    const nextScale =
      patch.width !== undefined && patch.width !== element.width * scale
        ? patch.width / element.width
        : (patch.height ?? element.height * scale) / element.height;
    scale = Math.max(0.001, nextScale);
    keys = editTransformKey(keys, "scale", local, scale) ?? {};
    delete next.width;
    delete next.height;
  }
  for (const channel of ["x", "y", "opacity"] as const) {
    if (patch[channel] === undefined) continue;
    const dimension = channel === "x" ? element.width : element.height;
    const value =
      patch[channel] +
      (channel === "opacity" ? 0 : (dimension * (scale - 1)) / 2);
    if (keys[channel]?.length) {
      if (value !== valueAtFrame(element, channel, local))
        keys = editTransformKey(keys, channel, local, value) ?? {};
      delete next[channel];
    } else {
      next[channel] = value;
    }
  }
  if (keys !== element.keyframes) next.keyframes = keys;
  return next;
}
