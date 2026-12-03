import { expect, it, vi } from "vitest";
import { EncodedPacket } from "mediabunny";
import { createMp4AudioSource } from "../src/lib/mp4-audio-source";
import { aacPacketTimeline, findAacDelay } from "../src/lib/mp4-audio-timing";

it("forwards late native AAC packets without waiting for the next mixed audio window", async () => {
  class Pcm {
    readonly length: number;
    readonly planes: Float32Array[];
    constructor(options: { length: number; numberOfChannels: number }) {
      this.length = options.length;
      this.planes = Array.from({ length: options.numberOfChannels }, () => new Float32Array(options.length));
    }
    copyToChannel(data: Float32Array, channel: number, at = 0) { this.planes[channel].set(data, at); }
    getChannelData(channel: number) { return this.planes[channel]; }
  }
  let probe: Pcm;
  const packet = new EncodedPacket(new Uint8Array([0]), "key", 0, 1024 / 48000);
  let deliver: ((p: EncodedPacket) => void) | undefined;
  const addPacket = vi.fn(async () => {});
  const boundary = {
    BufferTarget: class { buffer = new ArrayBuffer(16); }, Mp4OutputFormat: class {},
    AdtsOutputFormat: class {}, NullTarget: class {},
    Output: class { state = "pending"; addAudioTrack() {} async start() { this.state = "started"; } async finalize() { this.state = "finalized"; } async cancel() { this.state = "canceled"; } },
    EncodedAudioPacketSource: class { add = addPacket; close() {} },
    AudioBufferSource: class {
      constructor(private readonly options: {onEncodedPacket: (p: EncodedPacket) => void}) {}
      async add(pcm: Pcm) {
        if (!probe) { probe = pcm; this.options.onEncodedPacket(packet); }
        else deliver = this.options.onEncodedPacket;
      }
    },
  };
  vi.stubGlobal("AudioBuffer", Pcm);
  vi.stubGlobal("AudioDecoder", undefined);
  vi.stubGlobal("OfflineAudioContext", class { async decodeAudioData() { return probe; } });
  try {
    const writer = await createMp4AudioSource(boundary as unknown as typeof import("mediabunny"), {
      sampleRate: 48000, numberOfChannels: 2, bitrate: 124000,
    }, 1024);
    await writer.add(new Pcm({numberOfChannels: 2, length: 1024}) as unknown as AudioBuffer);
    if (!deliver) throw new Error("Native encoder missing");
    deliver(packet);
    await vi.waitFor(() => expect(addPacket).toHaveBeenCalledOnce());
    await writer.finish();
    expect(addPacket).toHaveBeenCalledOnce();
    await writer.dispose();
  } finally { vi.unstubAllGlobals(); }
});

it.each([0, 1024, 2112])(
  "keeps the first audible sample and ends at the requested sample for %i priming samples",
  (delay) => {
    const wanted = 48000 + 37;
    const clock = aacPacketTimeline(delay, 1024, wanted);
    const decodedStart = delay + clock.padding;
    let encoded = 0;
    let written = 0;
    const signal: number[] = [];
    while (encoded < decodedStart + wanted + 3072) {
      const interval = clock.take(1024);
      if (interval) {
        expect(interval.start).toBe(written);
        signal.push(encoded - decodedStart);
        written += interval.frames;
      }
      encoded += 1024;
    }
    expect(signal[0]).toBe(0);
    expect(written).toBe(wanted);
  }
);

it("measures the encoder lead-in despite lossy amplitude changes", () => {
  const marker = Float32Array.from(
    { length: 200 },
    (_, i) => Math.sin(i * i * 0.007) * Math.sin((Math.PI * i) / 200)
  );
  const decoded = new Float32Array(8500);
  decoded.set(
    marker.map((x) => x * 0.83),
    2048 + 2112
  );
  expect(findAacDelay(decoded, marker, 2048)).toBe(2112);
  expect(findAacDelay(new Float32Array(6000), marker, 2048)).toBeNull();
});
