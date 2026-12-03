import { describe, expect, it } from "vitest";
import { calculateTotalFrames, type VideoStudioConfig } from "../src/types";

const base: VideoStudioConfig = {
  width: 1920,
  height: 1080,
  fps: 24,
  background: "#000",
  playbackRate: 1,
  elements: [],
};

const el = (from: number, duration: number) => ({
  id: `el-${from}`,
  name: "t",
  type: "text" as const,
  content: "x",
  fontSize: 48,
  fontFamily: "Inter",
  fontWeight: 700,
  color: "#fff",
  textAlign: "center" as const,
  from,
  duration,
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  opacity: 1,
});

describe("calculateTotalFrames", () => {
  it("falls back to a 30-frame minimum for empty configs", () => {
    expect(calculateTotalFrames(base)).toBe(30);
    expect(calculateTotalFrames(base, 1)).toBe(1);
  });

  it("uses the content extent without artificial padding", () => {
    expect(calculateTotalFrames({ ...base, elements: [el(0, 100)] })).toBe(100);
  });

  it("respects a user-set duration longer than the content", () => {
    expect(
      calculateTotalFrames({ ...base, duration: 240, elements: [el(0, 100)] })
    ).toBe(240);
  });

  it("never cuts content off when the user duration is shorter", () => {
    expect(
      calculateTotalFrames({ ...base, duration: 50, elements: [el(0, 100)] })
    ).toBe(100);
  });

  it("includes audio clips in the content extent", () => {
    expect(
      calculateTotalFrames({
        ...base,
        elements: [el(0, 60)],
        audioTracks: [
          {
            id: "a1",
            name: "Audio",
            src: "x.mp3",
            from: 0,
            duration: 200,
            trimStart: 0,
            volume: 1,
            fadeIn: 0,
            fadeOut: 0,
            playbackRate: 1,
          },
        ],
      })
    ).toBe(200);
  });
});
