import { calculateTotalFrames, type VideoStudioConfig } from "../types";
import { createChunkedAudioMixer } from "./video-export-audio-chunks";
import {
  createVideoExportWritable,
  type VideoExportSink,
} from "./video-export-stream";
export type AudioFileOptions = {
  sampleRate?: 32000 | 44100 | 48000;
  bitrate?: 128000 | 192000 | 256000 | 320000;
};
let mp3Ready: Promise<void> | undefined;
export async function encodeAudioFile(
  config: VideoStudioConfig,
  format: "wav" | "mp3",
  settings: {
    audio?: AudioFileOptions;
    signal?: AbortSignal;
    onProgress?: (p: number) => void;
  },
  sink?: VideoExportSink
) {
  const { signal } = settings;
  signal?.throwIfAborted();
  const bunny = await import("mediabunny");
  const sampleRate = settings.audio?.sampleRate ?? 48000,
    bitrate = settings.audio?.bitrate ?? 192000;
  if (
    ![32000, 44100, 48000].includes(sampleRate) ||
    ![128000, 192000, 256000, 320000].includes(bitrate)
  )
    throw new Error("Invalid audio export settings");
  if (
    format === "mp3" &&
    !(await bunny.canEncodeAudio("mp3", {
      numberOfChannels: 2,
      sampleRate,
      bitrate,
    }))
  ) {
    mp3Ready ??= import("@mediabunny/mp3-encoder")
      .then(({ registerMp3Encoder }) => {
        registerMp3Encoder();
      })
      .catch((error) => {
        mp3Ready = undefined;
        throw error;
      });
    await mp3Ready;
  }
  const codec = format === "mp3" ? "mp3" : "pcm-s16";
  if (
    !(await bunny.canEncodeAudio(codec, {
      numberOfChannels: 2,
      sampleRate,
      ...(format === "mp3" && { bitrate }),
    }))
  )
    throw new Error(`${format.toUpperCase()} encoding is unavailable`);
  const mime = format === "mp3" ? "audio/mpeg" : "audio/wav";
  const target = sink
    ? new bunny.StreamTarget(createVideoExportWritable(sink), {
        chunked: true,
        chunkSize: 1024 * 1024,
      })
    : new bunny.BufferTarget();
  const output = new bunny.Output({
    target,
    format:
      format === "wav"
        ? new bunny.WavOutputFormat()
        : new bunny.Mp3OutputFormat(),
  });
  const audio = new bunny.AudioBufferSource({
    codec,
    ...(format === "mp3" && { bitrate }),
  });
  output.addAudioTrack(audio);
  const mixer = await createChunkedAudioMixer(config, signal, sampleRate);
  const total = Math.max(
    1,
    Math.round((calculateTotalFrames(config) * sampleRate) / config.fps)
  );
  try {
    signal?.throwIfAborted();
    await output.start();
    for (let start = 0; start < total; start += sampleRate) {
      signal?.throwIfAborted();
      const end = Math.min(total, start + sampleRate);
      await audio.add(await mixer.render(start / sampleRate, end / sampleRate));
      settings.onProgress?.((end / total) * 0.95);
    }
    signal?.throwIfAborted();
    await output.finalize();
    signal?.throwIfAborted();
    settings.onProgress?.(1);
    if (sink) return new Blob([], { type: mime });
    if (!(target instanceof bunny.BufferTarget) || !target.buffer)
      throw new Error("Empty audio export");
    return new Blob([target.buffer], { type: mime });
  } finally {
    mixer.dispose();
    if (output.state === "started")
      await output.cancel().catch(() => undefined);
  }
}
