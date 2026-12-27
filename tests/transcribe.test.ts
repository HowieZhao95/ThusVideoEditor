import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { transcribeInBrowser } from "../app/transcribe";
import { AudioTrackSchema } from "../src/types";
import { captionFrameRange } from "../src/lib/captions";

const mixer = vi.hoisted(() => ({ render: vi.fn(), dispose: vi.fn() }));
vi.mock("../src/lib/clip-loudness", () => ({ isolatedClipMixer: async () => mixer }));

const clip = AudioTrackSchema.parse({
  id: "test", src: "local://private", from: 90, trimStart: 60, duration: 60, playbackRate: 1.5,
});
const post = vi.fn();
const terminate = vi.fn();
const progress = vi.fn();
const controller = () => new AbortController();
const pcm = (amplitude: number) => ({ getChannelData: () => new Float32Array([amplitude]) });

describe("on-device speech transcription", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("document", { baseURI: "https://example.test/editor/" });
    vi.stubGlobal("Worker", class {
      onmessage!: (event: { data: unknown }) => void;
      terminate = terminate;
      postMessage(message: unknown) {
        const data = post(message);
        if (data) this.onmessage({ data });
      }
    });
    mixer.render.mockResolvedValue(pcm(0.3));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("maps clipped, overlapping phrases back to trimmed source time at the current speed", async () => {
    post.mockReturnValue({ chunks: [
      { timestamp: [-0.1, 1], text: " 一 " },
      { timestamp: [0.8, null], text: "二" },
      { timestamp: [2.1, 3], text: "outside" },
    ] });
    const lines = await transcribeInBrowser(clip, 30, "zh", controller().signal, progress);
    expect(lines.map(l => [l.startMs, l.endMs, l.text])).toEqual([[2000, 3500, "一"], [3500, 5000, "二"]]);
    expect(lines.map(l => captionFrameRange(clip, l, 30))).toEqual([{ start: 0, end: 30 }, { start: 30, end: 60 }]);
    const [message] = post.mock.calls[0];
    expect(Object.keys(message).sort()).toEqual(["audio", "base", "language"]);
    expect(message.audio.length).toBe(32000);
    expect(progress).toHaveBeenCalledWith(100);
    expect(mixer.dispose).toHaveBeenCalledOnce();
    expect(terminate).toHaveBeenCalledOnce();
  });

  it("keeps absolute source time across a silent first window", async () => {
    mixer.render.mockImplementation(async (start: number) => pcm(start < 120 ? 0 : 0.3));
    post.mockReturnValue({ chunks: [{ timestamp: [0, null], text: "Hello" }] });
    const long = { ...clip, duration: 121 * 30, playbackRate: 1 };
    const lines = await transcribeInBrowser(long, 30, "en", controller().signal, progress);
    expect(lines[0]).toMatchObject({ startMs: 122000, endMs: 123000 });
    expect(post).toHaveBeenCalledOnce();
    expect(post.mock.calls[0][0].audio.length).toBe(16000);
    expect(progress).toHaveBeenLastCalledWith(100);
  });

  it("releases resources if a running recognition is cancelled", async () => {
    const job = controller();
    post.mockImplementation(() => { job.abort(); });
    await expect(transcribeInBrowser(clip, 30, "", job.signal, progress)).rejects.toMatchObject({ name: "AbortError" });
    expect(mixer.dispose).toHaveBeenCalledOnce();
    expect(terminate).toHaveBeenCalledOnce();
    expect(progress).not.toHaveBeenCalled();
  });

  it("propagates model errors without inserting an empty draft", async () => {
    post.mockReturnValue({ error: "Missing model" });
    await expect(transcribeInBrowser(clip, 30, "en", controller().signal, progress)).rejects.toThrow("Missing model");
    expect(mixer.dispose).toHaveBeenCalledOnce();
    expect(terminate).toHaveBeenCalledOnce();
  });
});
