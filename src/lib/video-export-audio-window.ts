import { audioSourceTime, type TimelineAudioClip } from "./track-audio";

export function audioWindowForClip(clip: TimelineAudioClip, fps: number, start: number, end: number): { timelineStart: number; sourceStart: number; sourceEnd: number } | null {
  const clipStart = clip.from / fps;
  const timelineStart = Math.max(start, clipStart);
  const timelineEnd = Math.min(end, (clip.from + clip.duration) / fps);
  if (timelineStart >= timelineEnd) return null;
  const sourceStart = clip.trimStart / fps + (timelineStart - clipStart) * clip.playbackRate;
  return { timelineStart, sourceStart, sourceEnd: sourceStart + (timelineEnd - timelineStart) * clip.playbackRate };
}

export function audioWindowsForClip(clip: TimelineAudioClip, fps: number, start: number, end: number, sourceDuration: number) {
  const window = audioWindowForClip(clip, fps, start, end);
  if (!window) return [];
  if (!clip.loop) return [window];
  if (!(sourceDuration > 0 && Number.isFinite(sourceDuration))) throw new Error("Loop source duration unavailable");
  const windows: typeof window[] = [];
  let timelineStart = window.timelineStart;
  let remaining = window.sourceEnd - window.sourceStart;
  let sourceStart = audioSourceTime(clip, timelineStart * fps, fps, sourceDuration);
  while (remaining > 1e-9) {
    const length = Math.min(remaining, sourceDuration - sourceStart);
    windows.push({ timelineStart, sourceStart, sourceEnd: sourceStart + length });
    remaining -= length;
    timelineStart += length / clip.playbackRate;
    sourceStart = 0;
  }
  return windows;
}
