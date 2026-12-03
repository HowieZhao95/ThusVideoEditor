import type { Element, KeyframeChannel, TransformKeyframes } from "../types";

export const motionPresets = [
  "kenBurns",
  "pullBack",
  "panAcross",
  "breathe",
  "floatUp",
] as const;
export type MotionPreset = (typeof motionPresets)[number];

/** Record ordinary editable keys. Clip cuts, retiming and undo use the same path as hand-authored motion. */
export function applyMotionPreset(
  clip: Element,
  preset: MotionPreset
): TransformKeyframes | undefined {
  if (clip.duration < 2) return clip.keyframes;
  const keyframes = { ...clip.keyframes };
  function curve(channel: KeyframeChannel, offsets: number[]) {
    const start = channel === "scale" ? 1 : clip[channel];
    const points = new Map<number, number>();
    for (const [i, offset] of offsets.entries()) {
      const frame = Math.round(
        (i * (clip.duration - 1)) / (offsets.length - 1)
      );
      points.set(frame, channel === "scale" ? start * offset : start + offset);
    }
    keyframes[channel] = [...points].map(([frame, value]) => ({
      frame,
      value,
    }));
  }
  switch (preset) {
    case "kenBurns":
      curve("scale", [1, 1.08, 1.2]);
      curve("x", [0, -clip.width * 0.045]);
      curve("y", [0, clip.height * 0.032]);
      break;
    case "pullBack":
      curve("scale", [1.22, 1.1, 1]);
      break;
    case "panAcross":
      curve("scale", [1.16, 1.16]);
      curve("x", [-clip.width * 0.065, clip.width * 0.065]);
      break;
    case "breathe":
      curve("scale", [1, 1.035, 1.09, 1.035, 1]);
      break;
    case "floatUp":
      curve("y", [0, -clip.height * 0.07, -clip.height * 0.12]);
      curve("scale", [1, 1.04, 1.055]);
      break;
  }
  return keyframes;
}
