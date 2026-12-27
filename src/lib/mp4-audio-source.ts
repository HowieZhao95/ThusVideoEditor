import type { EncodedPacket } from "mediabunny";
import { aacPacketTimeline, findAacDelay } from "./mp4-audio-timing";

type Settings = {
  sampleRate: number;
  numberOfChannels: number;
  bitrate: number;
};
type Bunny = typeof import("mediabunny");
type Calibration = { delay: number; packetFrames: number };
const clocks = new Map<string, Promise<Calibration>>();

async function measure(bunny: Bunny, settings: Settings): Promise<Calibration> {
  const { sampleRate, numberOfChannels, bitrate } = settings;
  const position = 2048;
  const marker = Float32Array.from(
    { length: 384 },
    (_, i) =>
      0.7 *
      Math.sin((Math.PI * i) / 384) ** 2 *
      Math.sin(0.03 * i + 0.0015 * i * i)
  );
  const tone = new AudioBuffer({ numberOfChannels, sampleRate, length: 12288 });
  for (let ch = 0; ch < numberOfChannels; ch++)
    tone.copyToChannel(marker, ch, position);
  const target = new bunny.BufferTarget();
  const probe = new bunny.Output({
    format: new bunny.Mp4OutputFormat({ fastStart: "fragmented" }),
    target,
  });
  const packets: EncodedPacket[] = [];
  let config: AudioDecoderConfig | undefined;
  const source = new bunny.AudioBufferSource({
    codec: "aac",
    bitrate,
    onEncodedPacket(packet, meta) {
      packets.push(packet);
      config ??= meta?.decoderConfig;
    },
  });
  probe.addAudioTrack(source);
  try {
    await probe.start();
    await source.add(tone);
    await probe.finalize();
  } finally {
    if (probe.state === "started") await probe.cancel();
  }
  const packetFrames = Math.round((packets[0]?.duration ?? 0) * sampleRate);
  if (packetFrames < 1 || !target.buffer)
    throw new Error("AAC_CLOCK_UNAVAILABLE");
  let decoded: Float32Array | undefined;
  if (
    typeof AudioDecoder !== "undefined" &&
    config &&
    (await AudioDecoder.isConfigSupported(config)).supported
  ) {
    const pieces: Float32Array[] = [];
    let error: DOMException | undefined;
    const decoder = new AudioDecoder({
      output(sample) {
        try {
          const values = new Float32Array(sample.numberOfFrames);
          sample.copyTo(values, { planeIndex: 0, format: "f32-planar" });
          pieces.push(values);
        } finally {
          sample.close();
        }
      },
      error(reason) {
        error = reason;
      },
    });
    try {
      decoder.configure(config);
      for (const packet of packets)
        decoder.decode(packet.toEncodedAudioChunk());
      await decoder.flush();
      if (error) throw error;
      decoded = new Float32Array(
        pieces.reduce((sum, chunk) => sum + chunk.length, 0)
      );
      let at = 0;
      for (const chunk of pieces) {
        decoded.set(chunk, at);
        at += chunk.length;
      }
    } finally {
      if (decoder.state !== "closed") decoder.close();
    }
  } else {
    const context = new OfflineAudioContext(numberOfChannels, 1, sampleRate);
    decoded = (await context.decodeAudioData(target.buffer)).getChannelData(0);
  }
  const delay = findAacDelay(decoded, marker, position);
  if (delay === null) throw new Error("AAC_CLOCK_UNAVAILABLE");
  return { delay, packetFrames };
}

export async function createMp4AudioSource(
  bunny: Bunny,
  settings: Settings,
  totalFrames: number,
  signal?: AbortSignal,
  encoderType: "native" | "wasm" = "native"
) {
  const { sampleRate, numberOfChannels, bitrate } = settings;
  // The bundled FFmpeg AAC-LC encoder has exactly one 1024-sample priming
  // frame. Its packet timestamps start at zero, so trim this frame ourselves.
  // No AAC decoder (including decodeAudioData) is required on this path.
  let calibration: Calibration = { delay: 1024, packetFrames: 1024 };
  if (encoderType === "native") {
    const key = [sampleRate, numberOfChannels, bitrate].join("/");
    let clock = clocks.get(key);
    if (!clock) {
      clock = measure(bunny, settings).catch((error) => {
        clocks.delete(key);
        throw error;
      });
      clocks.set(key, clock);
    }
    calibration = await clock;
  }
  const { delay, packetFrames } = calibration;
  signal?.throwIfAborted();
  const timeline = aacPacketTimeline(delay, packetFrames, totalFrames);
  const source = new bunny.EncodedAudioPacketSource("aac");
  // The encoder runs once for the program. The second Output only exposes the
  // public packet callback. NullTarget retains no encoded program data.
  const encoder = new bunny.Output({
    format: new bunny.AdtsOutputFormat(),
    target: new bunny.NullTarget(),
  });
  let decoderMeta: EncodedAudioChunkMetadata | undefined;
  let writes: Promise<void> = Promise.resolve();
  let disposed = false;
  const input = new bunny.AudioBufferSource({
    codec: "aac",
    bitrate,
    onEncodedPacket(packet, meta) {
      if (disposed) return;
      decoderMeta ??= meta?.decoderConfig ? meta : undefined;
      const next = timeline.take(
        Math.round(packet.duration * sampleRate) || packetFrames
      );
      if (!next) return;
      const aligned = packet.clone({
        timestamp: next.start / sampleRate,
        duration: next.frames / sampleRate,
      });
      const config = decoderMeta ?? meta;
      decoderMeta = undefined;
      // Native callbacks can arrive after input.add() resolves. Forward each
      // packet immediately, since the video muxer may be waiting for this track.
      writes = writes.then(async () => {
        if (disposed) return;
        signal?.throwIfAborted();
        await source.add(aligned, config);
      });
      // The next add or finish propagates write failures to the export owner.
      void writes.catch(() => {});
    },
  });
  encoder.addAudioTrack(input);
  let started = false;
  return {
    source,
    async add(buffer: AudioBuffer) {
      signal?.throwIfAborted();
      if (!started) {
        await encoder.start();
        started = true;
        if (timeline.padding)
          await input.add(
            new AudioBuffer({
              numberOfChannels,
              sampleRate,
              length: timeline.padding,
            })
          );
      }
      const windowFrames = Math.ceil(sampleRate / 2);
      for (let i = 0; i < buffer.length; i += windowFrames) {
        signal?.throwIfAborted();
        let piece = buffer;
        if (buffer.length > windowFrames) {
          const length = Math.min(windowFrames, buffer.length - i);
          piece = new AudioBuffer({ numberOfChannels, sampleRate, length });
          for (let ch = 0; ch < numberOfChannels; ch++)
            piece.copyToChannel(
              buffer.getChannelData(ch).subarray(i, i + length),
              ch
            );
        }
        await input.add(piece);
        await writes;
      }
    },
    async finish() {
      await encoder.finalize();
      await writes;
      if (!timeline.complete) throw new Error("AAC_OUTPUT_INCOMPLETE");
      source.close();
    },
    async dispose() {
      disposed = true;
      if (encoder.state === "started") await encoder.cancel();
    },
  };
}
