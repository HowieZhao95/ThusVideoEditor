import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InputVideoTrack, VideoSample, VideoSampleSink } from "mediabunny";
import { ExportVideoFrames } from "../src/lib/export-video-frames";

const video = { videoWidth: 720, videoHeight: 480 } as HTMLVideoElement;
const target = (timestamp: number) => ({
  track: {} as InputVideoTrack,
  timestamp,
  seekTime: timestamp + 0.01,
});
function sample(timestamp: number, rotation = 0, matrix = "bt709") {
  return {
    timestamp, rotation, colorSpace: { matrix }, displayWidth: 720, displayHeight: 480,
    close: vi.fn(),
  } as unknown as VideoSample;
}
function reader(...samples: VideoSample[]) {
  const release = vi.fn();
  const open = vi.fn();
  class Sink {
    async *samples(time: number) {
      open(time);
      try {
        yield* samples;
      } finally {
        release();
      }
    }
  }
  return { frames: new ExportVideoFrames(Sink as unknown as typeof VideoSampleSink), release, open };
}

describe("sequential video export", () => {
  beforeEach(() => {
    vi.stubGlobal("VideoFrame", class {
      colorSpace = { matrix: "bt709" };
      close = vi.fn();
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("selects exact variable-rate packets, repeats frames and releases skipped ones", async () => {
    const [first, skipped, last] = [sample(1), sample(1.04), sample(1.11)];
    const { frames, open, release } = reader(first, skipped, last);
    expect(await frames.read("a", video, target(1))).toBe(first);
    expect(await frames.read("a", video, target(1))).toBe(first);
    expect(first.close).not.toHaveBeenCalled();
    expect(await frames.read("a", video, target(1.1100003))).toBe(last);
    expect(open).toHaveBeenCalledExactlyOnceWith(1.01);
    expect(first.close).toHaveBeenCalledOnce();
    expect(skipped.close).toHaveBeenCalledOnce();
    frames.retain([]);
    frames.dispose();
    expect(last.close).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
  });

  it("falls back to seeking for gaps, rotation or different color matrices without repeated decoder setup", async () => {
    for (const bad of [sample(1.05), sample(1, 90), sample(1, 0, "smpte170m")]) {
      const { frames, open } = reader(bad);
      expect(await frames.read("a", video, target(1))).toBeUndefined();
      expect(await frames.read("a", video, target(1.05))).toBeUndefined();
      expect(open).toHaveBeenCalledOnce();
      expect(bad.close).toHaveBeenCalledOnce();
    }
  });

  it("limits overlapping decoders and frees capacity after a transition", async () => {
    const { frames, open } = reader(sample(0));
    await frames.read("a", video, target(0));
    await frames.read("b", video, target(0));
    expect(await frames.read("c", video, target(0))).toBeUndefined();
    expect(open).toHaveBeenCalledTimes(2);
    frames.retain([{ el: { id: "b" } }]);
    expect(await frames.read("c", video, target(0))).toBeDefined();
    frames.dispose();
    expect(await frames.read("d", video, target(0))).toBeUndefined();
    expect(open).toHaveBeenCalledTimes(3);
  });

  it("closes a frame delivered while an export is being cancelled", async () => {
    const pending = sample(0);
    const { frames } = reader(pending);
    const decoding = frames.read("a", video, target(0));
    frames.dispose();
    expect(await decoding).toBeUndefined();
    expect(pending.close).toHaveBeenCalledOnce();
  });

  it("keeps playback-only codecs on the seek path", async () => {
    const reject = vi.fn(() => { throw new Error("No decoder"); });
    class Sink { samples = reject; }
    const frames = new ExportVideoFrames(Sink as unknown as typeof VideoSampleSink);
    expect(await frames.read("a", video, target(0))).toBeUndefined();
    expect(await frames.read("a", video, target(1))).toBeUndefined();
    expect(reject).toHaveBeenCalledOnce();
  });
});
