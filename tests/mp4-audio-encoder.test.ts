import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const registerAacEncoder = vi.hoisted(() => vi.fn());
vi.mock("@mediabunny/aac-encoder", () => ({ registerAacEncoder }));

describe("MP4 audio encoder selection", () => {
  beforeEach(() => {
    vi.resetModules();
    registerAacEncoder.mockReset();
    vi.stubGlobal("Worker", class Worker {});
  });
  afterEach(() => vi.unstubAllGlobals());

  it("uses supported native AAC without loading a software encoder", async () => {
    const { prepareMp4AudioEncoder } = await import("../src/lib/mp4-audio-encoder");
    const canEncodeAudio = vi.fn(async () => true);
    expect(await prepareMp4AudioEncoder({ canEncodeAudio })).toBe("native");
    expect(canEncodeAudio).toHaveBeenCalledWith("aac", {
      numberOfChannels: 2, sampleRate: 48000, bitrate: 128000,
    });
    expect(registerAacEncoder).not.toHaveBeenCalled();
  });

  it("registers once across preflight, concurrent exports and subsequent exports", async () => {
    const { prepareMp4AudioEncoder } = await import("../src/lib/mp4-audio-encoder");
    const bunny = { canEncodeAudio: async () => registerAacEncoder.mock.calls.length > 0 };
    const checks = Array.from({ length: 4 }, () => prepareMp4AudioEncoder(bunny));
    expect(await Promise.all(checks)).toEqual(["wasm", "wasm", "wasm", "wasm"]);
    expect(await prepareMp4AudioEncoder(bunny)).toBe("wasm");
    expect(registerAacEncoder).toHaveBeenCalledOnce();
  });

  it("does not claim audio support when the fallback cannot run", async () => {
    const { prepareMp4AudioEncoder } = await import("../src/lib/mp4-audio-encoder");
    const bunny = { canEncodeAudio: async () => false };
    vi.stubGlobal("Worker", undefined);
    expect(await prepareMp4AudioEncoder(bunny)).toBeNull();
    expect(registerAacEncoder).not.toHaveBeenCalled();
    vi.stubGlobal("Worker", class Worker {});
    expect(await prepareMp4AudioEncoder(bunny)).toBeNull();
    expect(registerAacEncoder).toHaveBeenCalledOnce();
  });

  it("can retry if registration fails instead of caching the rejection", async () => {
    const { prepareMp4AudioEncoder } = await import("../src/lib/mp4-audio-encoder");
    registerAacEncoder.mockImplementationOnce(() => { throw new Error("setup failed"); });
    const bunny = { canEncodeAudio: async () => registerAacEncoder.mock.calls.length > 1 };
    expect(await prepareMp4AudioEncoder(bunny)).toBeNull();
    expect(await prepareMp4AudioEncoder(bunny)).toBe("wasm");
    expect(registerAacEncoder).toHaveBeenCalledTimes(2);
  });
});
