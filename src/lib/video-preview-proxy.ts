import { corsMediaUrl } from "./cors-media-url";
import { createVideoExportWritable, type VideoExportSink } from "./video-export-stream";

/** The returned path is runtime-only; dispose deletes the temporary managed proxy. */
export async function generatePreviewProxy(source: string, sink: VideoExportSink & { finish(): Promise<string> }, signal?: AbortSignal): Promise<{ path: string; hasAudio: boolean; dispose(): Promise<void> }> {
  let library: typeof import("mediabunny");
  try { signal?.throwIfAborted(); library = await import("mediabunny"); signal?.throwIfAborted(); }
  catch (error) { await sink.abort(); throw error; }
  const { Input, UrlSource, ALL_FORMATS, Output, StreamTarget, Mp4OutputFormat, Conversion, canEncodeVideo } = library;
  const input = new Input({ source: new UrlSource(new URL(corsMediaUrl(source), window.location.href), { maxCacheSize: 8 * 1024 * 1024, getRetryDelay: () => null }), formats: ALL_FORMATS });
  let conversion: Awaited<ReturnType<typeof Conversion.init>> | undefined;
  const abort = () => { void conversion?.cancel(); input.dispose(); };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error("Preview source has no video");
    const hasAudio = Boolean(await input.getPrimaryAudioTrack());
    if (Math.max(track.displayWidth, track.displayHeight) < 1920) {
      await sink.abort();
      return { path: source, hasAudio, dispose: async () => {} };
    }
    const scale = Math.min(1, 1280 / Math.max(track.displayWidth, track.displayHeight), 720 / Math.min(track.displayWidth, track.displayHeight));
    const width = Math.max(2, Math.floor(track.displayWidth * scale / 2) * 2);
    const height = Math.max(2, Math.floor(track.displayHeight * scale / 2) * 2);
    if (!(await canEncodeVideo("avc", { width, height, bitrate: 3_000_000 }))) throw new Error("Preview encoder unavailable");
    signal?.throwIfAborted();
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: "fragmented" }), target: new StreamTarget(createVideoExportWritable(sink), { chunked: true, chunkSize: 1024 * 1024 }) });
    conversion = await Conversion.init({ input, output, tracks: "primary", video: { width, height, fit: "contain", codec: "avc", bitrate: 3_000_000, keyFrameInterval: 0.5, forceTranscode: true }, audio: { discard: true }, showWarnings: false });
    if (!conversion.isValid) throw new Error("Preview conversion unavailable");
    signal?.throwIfAborted();
    await conversion.execute();
    signal?.throwIfAborted();
    const path = await sink.finish();
    signal?.throwIfAborted();
    return { path, hasAudio, dispose: () => sink.abort() };
  } catch (error) {
    await sink.abort();
    throw error;
  } finally {
    signal?.removeEventListener("abort", abort);
    input.dispose();
  }
}
