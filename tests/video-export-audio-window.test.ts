import { expect, it } from "vitest";
import { audioWindowForClip, audioWindowsForClip } from "../src/lib/video-export-audio-window";

it("maps a split and sped-up clip into the requested bounded audio window", () => {
  expect(audioWindowForClip({ src: "source", from: 60, duration: 120, trimStart: 90, playbackRate: 2, volume: 1, fadeIn: 0, fadeOut: 0 }, 30, 3, 4)).toEqual({ timelineStart: 3, sourceStart: 5, sourceEnd: 7 });
});

it("splits a looped source at each wrap without a gap in timeline time", () => {
  expect(audioWindowsForClip({ src: "source", from: 0, duration: 90, trimStart: 0, playbackRate: 1, volume: 1, fadeIn: 0, fadeOut: 0, loop: true }, 30, 0, 3, 1.5)).toEqual([
    { timelineStart: 0, sourceStart: 0, sourceEnd: 1.5 },
    { timelineStart: 1.5, sourceStart: 0, sourceEnd: 1.5 },
  ]);
});

it("does not schedule an audio clip outside the output window", () => {
  expect(audioWindowForClip({ src: "source", from: 0, duration: 30, trimStart: 0, playbackRate: 1, volume: 1, fadeIn: 0, fadeOut: 0 }, 30, 2, 3)).toBeNull();
});
