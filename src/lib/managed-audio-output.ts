import type { RetimeMediaHost } from "./render-retimed-media";
import { createVideoExportWritable } from "./video-export-stream";

export async function outputAudio(
  name: string,
  total: number,
  host: RetimeMediaHost,
  signal: AbortSignal
) {
  const bunny = await import("mediabunny");
  const compressed = !host.openStream && total * 4 > 45 * 1024 * 1024;
  const mime = compressed ? "audio/ogg" : "audio/wav",
    codec = compressed ? "opus" : "pcm-s16";
  const stream = await host.openStream?.(mime);
  const target = stream
    ? new bunny.StreamTarget(createVideoExportWritable(stream), {
        chunked: true,
        chunkSize: 1024 * 1024,
      })
    : new bunny.BufferTarget();
  const output = new bunny.Output({
    target,
    format: compressed
      ? new bunny.OggOutputFormat()
      : new bunny.WavOutputFormat(),
  });
  const source = new bunny.AudioBufferSource({
    codec,
    ...(compressed && { bitrate: 192000 }),
  });
  let committed = false;
  const dispose = async () => {
    if (output.state === "started")
      await output.cancel().catch(() => undefined);
    if (stream && !committed) await stream.abort().catch(() => undefined);
  };
  try {
    signal.throwIfAborted();
    output.addAudioTrack(source);
    await output.start();
  } catch (error) {
    await dispose();
    throw error;
  }
  return {
    add: (pcm: AudioBuffer) => source.add(pcm),
    dispose,
    async finish() {
      signal.throwIfAborted();
      await output.finalize();
      signal.throwIfAborted();
      const path = stream
        ? await stream.finish()
        : target instanceof bunny.BufferTarget && target.buffer
          ? await host.upload(
              new File([target.buffer], name + (compressed ? ".ogg" : ".wav"), {
                type: mime,
              }),
              signal
            )
          : null;
      signal.throwIfAborted();
      if (!path) throw new Error("AUDIO_UPLOAD_FAILED");
      committed = true;
      return path;
    },
  };
}
