import { afterEach, describe, expect, it } from "vitest";
import { getSplitFrame, setPlaybackClockFrame } from "../src/hooks/usePlaybackClock";
import { createInitialState, editorReducer } from "../src/hooks/useEditorState";
import { VideoStudioConfigSchema } from "../src/types";

describe("split at the playhead", () => {
  afterEach(() => setPlaybackClockFrame(0));

  it("cuts on the live frame after resuming instead of the previous pause position", () => {
    const config = VideoStudioConfigSchema.parse({
      fps: 30,
      elements: [{ id: "shot", name: "Shot", type: "video", src: "shot.mp4", from: 0, duration: 240 }],
    });
    const state = { ...createInitialState(config), currentFrame: 67, isPlaying: true };
    const clip = config.elements[0];
    setPlaybackClockFrame(68);
    expect(getSplitFrame(state, clip)).toBe(68);
    setPlaybackClockFrame(100);
    const atFrame = getSplitFrame(state, clip);
    expect(atFrame).toBe(100);
    const next = editorReducer(state, { type: "SPLIT_ELEMENT", elementId: clip.id, atFrame: atFrame! });
    expect(next.config.elements.map((e) => [e.from, e.duration])).toEqual([[0, 100], [100, 140]]);
    expect(getSplitFrame({ ...state, isPlaying: false }, clip)).toBe(67);
  });

  it("rejects either edge and frames outside the selected clip, even when playback began inside", () => {
    const state = { currentFrame: 34, isPlaying: true };
    const clip = { from: 30, duration: 10 };
    for (const frame of [0, 30, 40, 41]) {
      setPlaybackClockFrame(frame);
      expect(getSplitFrame(state, clip)).toBeNull();
    }
    setPlaybackClockFrame(31);
    expect(getSplitFrame({ currentFrame: 30, isPlaying: true }, clip)).toBe(31);
    expect(getSplitFrame(state, undefined)).toBeNull();
  });
});
