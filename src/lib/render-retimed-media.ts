import type { RetimeSource } from "../types";
import {
  chooseSupportedVideoCodec,
  getVideoBitrate,
} from "./browser-webm-export";
import { openClipSource } from "./clip-media-source";
import { retimeAudioWindow } from "./retime-audio";
import { videoSampleTime } from "./speed-curve";
import {
  createVideoExportWritable,
  type VideoExportSink,
} from "./video-export-stream";

type ManagedOutput = VideoExportSink & { finish(): Promise<string> };
export type RetimeMediaHost = {
  upload: (file: File, signal?: AbortSignal) => Promise<string | null>;
  openStream?: (mime: string) => Promise<ManagedOutput>;
};
type RenderOptions = {
  audioOnly?: boolean;
  preservePitch?: boolean;
  signal: AbortSignal;
  onProgress?: (fraction: number) => void;
};

export async function renderRetimedMedia(
  recipe: RetimeSource,
  fps: number,
  host: RetimeMediaHost,
  options: RenderOptions
) {
  const { signal, onProgress } = options;
  const bunny = await import("mediabunny");
  const { input, close } = await openClipSource(recipe.src, signal);
  let stream: ManagedOutput | undefined,
    output: InstanceType<typeof bunny.Output> | undefined;
  let finalized = false,
    committed = false;
  try {
    const video = options.audioOnly ? null : await input.getPrimaryVideoTrack();
    if (!options.audioOnly && !video) throw new Error("VIDEO_NO_PICTURE");
    const audio = await input.getPrimaryAudioTrack();
    if (options.audioOnly && !audio) throw new Error("VIDEO_NO_AUDIO");
    const width = video
      ? Math.max(2, Math.round((await video.getDisplayWidth()) / 2) * 2)
      : 2;
    const height = video
      ? Math.max(2, Math.round((await video.getDisplayHeight()) / 2) * 2)
      : 2;
    const bitrate = getVideoBitrate({ width, height, fps });
    const codec = video
      ? await chooseSupportedVideoCodec((name) =>
          bunny.canEncodeVideo(name, { width, height, bitrate })
        )
      : null;
    if (video && !codec) throw new Error("VIDEO_ENCODER_UNAVAILABLE");
    const audioCodec = options.audioOnly ? "pcm-s16" : "opus";
    if (
      audio &&
      !(await bunny.canEncodeAudio(audioCodec, {
        sampleRate: 48000,
        numberOfChannels: 2,
      }))
    )
      throw new Error("AUDIO_ENCODER_UNAVAILABLE");
    signal.throwIfAborted();
    const mime = options.audioOnly ? "audio/wav" : "video/webm";
    if (!options.audioOnly && host.openStream)
      stream = await host.openStream(mime);
    signal.throwIfAborted();
    const target = stream
      ? new bunny.StreamTarget(createVideoExportWritable(stream), {
          chunked: true,
          chunkSize: 1024 * 1024,
        })
      : new bunny.BufferTarget();
    output = new bunny.Output({
      target,
      format: options.audioOnly
        ? new bunny.WavOutputFormat()
        : new bunny.WebMOutputFormat(),
    });
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("VIDEO_FRAME_UNAVAILABLE");
    const pictures = video
      ? new bunny.CanvasSink(video, { width, height, fit: "fill", poolSize: 1 })
      : null;
    const track = codec
      ? new bunny.CanvasSource(canvas, {
          codec,
          bitrate,
          keyFrameInterval: 1,
          latencyMode: "quality",
        })
      : null;
    if (track) output.addVideoTrack(track, { frameRate: fps });
    const sounds = audio ? new bunny.AudioBufferSink(audio) : null;
    const sound = audio
      ? new bunny.AudioBufferSource({
          codec: audioCodec,
          ...(!options.audioOnly && { bitrate: 192000 }),
        })
      : null;
    if (sound) output.addAudioTrack(sound);
    const loop = recipe.loop ? await input.computeDuration() : undefined;
    const first = video ? await video.getFirstTimestamp() : 0;
    const frames = Math.max(1, Math.round(fps * recipe.outputSeconds));
    const canvasBudget = Math.max(
      1,
      Math.min(48, Math.floor((48 * 1024 * 1024) / (width * height * 4)))
    );
    await output.start();
    for (let start = 0; start < frames; start += fps) {
      const end = Math.min(frames, start + fps);
      signal.throwIfAborted();
      if (sound && sounds)
        await sound.add(
          await retimeAudioWindow(
            sounds,
            recipe,
            Math.round((start * 48000) / fps),
            Math.round((end * 48000) / fps),
            options.preservePitch === true,
            loop,
            signal
          )
        );
      if (track && pictures)
        for (let index = start; index < end; index += canvasBudget) {
          const stop = Math.min(end, index + canvasBudget);
          const stamps = Array.from({ length: stop - index }, (_, i) => {
            const t = videoSampleTime(recipe, index + i, fps);
            return Math.max(first, loop ? t % loop : t);
          });
          const paint = async (image: CanvasImageSource, frame: number) => {
            signal.throwIfAborted();
            ctx.drawImage(image, 0, 0, width, height);
            await track.add(frame / fps, 1 / fps, {
              keyFrame: frame % fps === 0,
            });
          };
          const buffered: ImageBitmap[] = [];
          try {
            // Decode each reverse batch in presentation order; release all frame surfaces before the next one.
            const ordered = recipe.reverse ? stamps.slice().reverse() : stamps;
            let count = 0;
            for await (const sample of pictures.canvasesAtTimestamps(ordered)) {
              signal.throwIfAborted();
              if (!sample) throw new Error("VIDEO_FRAME_UNAVAILABLE");
              if (recipe.reverse)
                buffered.push(await createImageBitmap(sample.canvas));
              else await paint(sample.canvas, index + count);
              count++;
            }
            if (count !== stamps.length)
              throw new Error("VIDEO_FRAME_UNAVAILABLE");
            for (let i = buffered.length - 1; i >= 0; i--)
              await paint(buffered[i], index + buffered.length - 1 - i);
          } finally {
            for (const image of buffered) image.close();
          }
          onProgress?.(stop / frames);
        }
      if (!track) onProgress?.(end / frames);
    }
    signal.throwIfAborted();
    await output.finalize();
    finalized = true;
    signal.throwIfAborted();
    let path: string | null;
    if (stream) path = await stream.finish();
    else {
      if (!(target instanceof bunny.BufferTarget) || !target.buffer)
        throw new Error("VIDEO_OUTPUT_EMPTY");
      path = await host.upload(
        new File(
          [target.buffer],
          options.audioOnly ? "retimed.wav" : "retimed.webm",
          { type: mime }
        ),
        signal
      );
    }
    signal.throwIfAborted();
    if (!path) throw new Error("VIDEO_UPLOAD_FAILED");
    committed = true;
    return { src: path, duration: frames, trimStart: 0, retimeSource: recipe };
  } finally {
    if (output && !finalized && output.state === "started")
      await output.cancel().catch(() => undefined);
    if (stream && !committed) await stream.abort().catch(() => undefined);
    close();
  }
}
