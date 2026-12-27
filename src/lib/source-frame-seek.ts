/* biome-ignore-all lint/style/noMagicNumbers: HTTP status and bounded media cache sizes are protocol constants. */
import { corsMediaUrl } from "./cors-media-url";
import type {
  Input as InputType,
  InputVideoTrack,
  EncodedPacketSink as PacketSinkType,
} from "mediabunny";
import { sourceTimecode } from "./source-timecode";

/** Shared metadata readers are retained only while an attached media element uses them. */
type Reader = {
  sink: PacketSinkType;
  input: InputType;
  track: InputVideoTrack;
  ticksPerSecond: number;
};
type Entry = {
  refs: number;
  controller: AbortController;
  ready: Promise<Reader>;
  reader?: Reader;
  duration?: number;
};
const entries = new Map<string, Entry>();
const bindings = new WeakMap<HTMLVideoElement, { src: string; entry: Entry }>();
const MAX_FALLBACK_BYTES = 8 * 1024 * 1024;

async function openReader(src: string, entry: Entry): Promise<Reader> {
  const { Input, UrlSource, EncodedPacketSink, ALL_FORMATS } = await import(
    "mediabunny"
  );
  const url = new URL(corsMediaUrl(src), window.location.href);
  const response = await fetch(url, {
    headers: { Range: "bytes=0-" },
    signal: entry.controller.signal,
  });
  const size = Number(response.headers.get("content-length"));
  if (
    !response.ok ||
    (response.status !== 206 && (!size || size > MAX_FALLBACK_BYTES))
  ) {
    await response.body?.cancel();
    throw new Error("Source frame metadata requires range access");
  }
  let first: Response | undefined =
    response.status === 206
      ? response
      : new Response(response.body, {
          status: 206,
          headers: {
            "content-length": String(size),
            "content-range": `bytes 0-${size - 1}/${size}`,
          },
        });
  const input = new Input({
    source: new UrlSource(url, {
      maxCacheSize: MAX_FALLBACK_BYTES,
      parallelism: 1,
      getRetryDelay: () => null,
      fetchFn: (request, init) => {
        if (first) {
          const value = first;
          first = undefined;
          return Promise.resolve(value);
        }
        return fetch(request, {
          ...init,
          signal: init?.signal
            ? AbortSignal.any([entry.controller.signal, init.signal])
            : entry.controller.signal,
        });
      },
    }),
    formats: ALL_FORMATS,
  });
  // Dispose in 1.45 chains rejected demuxer promises without a rejection handler;
  // failed format probes are aborted and left to the input's finalizer.
  let formatReady = false;
  try {
    await input.getFormat();
    formatReady = true;
    const track = await input.getPrimaryVideoTrack();
    if (!track) {
      throw new Error("Video track unavailable");
    }
    const reader = { input, sink: new EncodedPacketSink(track), track, ticksPerSecond: await track.getTimeResolution() };
    if (entry.controller.signal.aborted) {
      input.dispose();
      throw new DOMException("Cancelled", "AbortError");
    }
    entry.reader = reader;
    return reader;
  } catch (error) {
    if (formatReady) {
      input.dispose();
    }
    throw error;
  }
}

function bind(video: HTMLVideoElement, src: string): Entry {
  const existing = bindings.get(video);
  if (existing?.src === src) {
    return existing.entry;
  }
  if (existing) {
    releaseSourceFrameReader(video);
  }
  let entry = entries.get(src);
  if (!entry) {
    const next: Entry = {
      refs: 0,
      controller: new AbortController(),
      ready: Promise.resolve(undefined as unknown as Reader),
    };
    next.ready = openReader(src, next);
    entry = next;
    entries.set(src, entry);
  }
  entry.refs++;
  bindings.set(video, { src, entry });
  return entry;
}

export function releaseSourceFrameReader(video: HTMLVideoElement) {
  const binding = bindings.get(video);
  if (!binding) {
    return;
  }
  bindings.delete(video);
  if (--binding.entry.refs === 0) {
    if (entries.get(binding.src) === binding.entry) {
      entries.delete(binding.src);
    }
    binding.entry.controller.abort();
    binding.entry.reader?.input.dispose();
  }
}

/** Select inside the actual source packet's presentation interval, not a project-frame offset. */
export async function sourceFrameSeekTime(
  video: HTMLVideoElement,
  src: string,
  seconds: number,
  generatedFrames = false
): Promise<number> {
  return (await sourceFrameTarget(video, src, seconds, generatedFrames)).seekTime;
}

/** The compositor and the playback fallback must select the same source packet. */
export async function sourceFrameTarget(
  video: HTMLVideoElement,
  src: string,
  seconds: number,
  generatedFrames = false
) {
  const entry = bind(video, src);
  const reader = await entry.ready;
  entry.controller.signal.throwIfAborted();
  // Our CFR encoder rounds frame boundaries to container ticks. Imported VFR
  // material keeps its exact presentation intervals, including near a boundary.
  const lookup = generatedFrames ? sourceTimecode(seconds, reader.ticksPerSecond) : seconds;
  const packet =
    (await reader.sink.getPacket(Math.max(0, lookup), {
      metadataOnly: true,
    })) ?? (await reader.sink.getFirstPacket({ metadataOnly: true }));
  if (!packet) {
    throw new Error("Source has no video frames");
  }
  entry.controller.signal.throwIfAborted();
  return {
    track: reader.track,
    timestamp: packet.timestamp,
    seekTime: Math.max(0, packet.timestamp + Math.max(0, packet.duration) / 2),
  };
}

/** Duration of the real source in seconds; the caller owns and releases the binding. */
export async function sourceVideoDuration(
  video: HTMLVideoElement,
  src: string
): Promise<number> {
  const entry = bind(video, src);
  const reader = await entry.ready;
  entry.controller.signal.throwIfAborted();
  const duration = entry.duration ?? (await reader.track.computeDuration());
  entry.controller.signal.throwIfAborted();
  if (!Number.isFinite(duration) || duration <= 0)
    throw new Error("Source duration unavailable");
  entry.duration = duration;
  return duration;
}

export function cachedSourceVideoDuration(src: string): number | undefined {
  return entries.get(src)?.duration;
}

/** Neighboring source packet start for frame-accurate cut adjustment. */
export async function stepSourceVideoFrame(video: HTMLVideoElement, src: string, seconds: number, direction: -1 | 1): Promise<number | null> {
  const entry = bind(video, src);
  const reader = await entry.ready;
  const current = await reader.sink.getPacket(Math.max(0, seconds), { metadataOnly: true });
  if (!current) return null;
  const probe = direction > 0 ? current.timestamp + current.duration + 1e-9 : current.timestamp - 1e-9;
  if (probe < 0) return null;
  const next = await reader.sink.getPacket(probe, { metadataOnly: true });
  entry.controller.signal.throwIfAborted();
  if (!next || (direction > 0 ? next.timestamp <= current.timestamp : next.timestamp >= current.timestamp)) return null;
  return next.timestamp;
}
