/* biome-ignore-all lint/style/noMagicNumbers: Explicit timeline and signal fixtures. */
import { describe, expect, it } from "vitest";
import {
  audioGainAtFrame,
  decibelsToGain,
  gainToDecibels,
} from "../src/lib/track-audio";

describe("timeline audio gain", () => {
  it("converts mute and positive gain without clipping", () => {
    expect(decibelsToGain(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(decibelsToGain(0)).toBe(1);
    expect(decibelsToGain(6)).toBeCloseTo(2, 1);
    expect(gainToDecibels(decibelsToGain(12))).toBeCloseTo(12);
  });

  it("combines overlapping fades and allows gain above unity", () => {
    const clip = { from: 0, duration: 10, volume: 2, fadeIn: 8, fadeOut: 8 };
    expect(audioGainAtFrame(clip, 0)).toBe(0);
    expect(audioGainAtFrame(clip, 5)).toBeCloseTo(2 * (5 / 8) ** 2);
    expect(audioGainAtFrame(clip, 10)).toBe(0);
    expect(audioGainAtFrame({ ...clip, fadeIn: 0, fadeOut: 0 }, 5)).toBe(2);
  });
});

it("enumerates only audible timeline clips at their authored frame ranges", async () => {
  const { listTimelineAudio } = await import("../src/lib/track-audio");
  const { VideoStudioConfigSchema } = await import("../src/types");
  const config = VideoStudioConfigSchema.parse({
    tracks: [{ id: "muted", name: "Muted", type: "audio", muted: true }],
    elements: [
      {
        id: "picture",
        name: "Picture",
        type: "video",
        src: "a.mp4",
        from: 180,
        duration: 60,
        volume: 0,
      },
      {
        id: "video",
        name: "Video",
        type: "video",
        src: "b.mp4",
        from: 240,
        duration: 30,
        volume: 1,
      },
    ],
    audioTracks: [
      { id: "voice", src: "a.mp4", from: 120, duration: 120 },
      {
        id: "silent",
        src: "silent.wav",
        from: 0,
        duration: 30,
        trackId: "muted",
      },
    ],
  });
  expect(listTimelineAudio(config)).toMatchObject([
    { src: "a.mp4", from: 120, duration: 120, volume: 1 },
    { src: "b.mp4", from: 240, duration: 30, volume: 1 },
  ]);
});

it("round-trips +12 dB in saved audio clip data", async () => {
  const { VideoStudioConfigSchema } = await import("../src/types");
  const volume = decibelsToGain(12);
  const config = VideoStudioConfigSchema.parse({
    audioTracks: [{ id: "a", src: "design/audio.wav", duration: 60, volume }],
  });
  expect(
    VideoStudioConfigSchema.parse(JSON.parse(JSON.stringify(config)))
      .audioTracks?.[0].volume
  ).toBeCloseTo(volume);
});

it("wraps looped source time while preserving trim and speed", async () => {
  const { audioSourceTime } = await import("../src/lib/track-audio");
  expect(
    audioSourceTime(
      { from: 0, trimStart: 0, playbackRate: 1, loop: true },
      180,
      30,
      4
    )
  ).toBeCloseTo(2);
  expect(
    audioSourceTime(
      { from: 0, trimStart: 30, playbackRate: 2, loop: false },
      60,
      30,
      4
    )
  ).toBeCloseTo(5);
});
