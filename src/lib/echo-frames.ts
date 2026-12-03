import type { CanvasSink } from "mediabunny";
import type { VideoElement } from "../types";
import { openClipSource } from "./clip-media-source";

export type EchoImage = {
  image: CanvasImageSource;
  width: number;
  height: number;
  weight: number;
};
export const echoTaps = [
  { delay: 0.24, weight: 0.22 },
  { delay: 0.12, weight: 0.36 },
] as const;
const MEMORY = 48 * 1024 * 1024;

/** At most one decode batch at a time. A cold seek reads real earlier frames even without a prior playback pass. */
export class EchoFrameReader {
  private controller = new AbortController();
  private ready?: Promise<CanvasSink>;
  private release?: () => void;
  private cached = new Map<number, ImageBitmap>();
  private busy?: Promise<void>;
  private duration = 0;
  private limit = 12;
  constructor(
    private src: string,
    private width: number,
    private height: number
  ) {}
  private open() {
    return (this.ready ??= (async () => {
      const { signal } = this.controller;
      const { CanvasSink } = await import("mediabunny");
      const source = await openClipSource(this.src, signal);
      this.release = source.close;
      signal.throwIfAborted();
      const video = await source.input.getPrimaryVideoTrack();
      if (!video) throw new Error("VIDEO_NO_PICTURE");
      this.duration =
        (await video.getDurationFromMetadata()) ??
        (await video.computeDuration());
      const w = await video.getDisplayWidth(),
        h = await video.getDisplayHeight();
      const scale = Math.min(
        1,
        Math.max(this.width / w, this.height / h),
        Math.sqrt(MEMORY / (8 * w * h * 4))
      );
      const width = Math.max(1, Math.round(w * scale)),
        height = Math.max(1, Math.round(h * scale));
      this.limit = Math.max(
        8,
        Math.min(36, Math.floor(MEMORY / (width * height * 4)))
      );
      return new CanvasSink(video, {
        width,
        height,
        fit: "fill",
        poolSize: 1,
        alpha: true,
      });
    })());
  }
  private samples(el: VideoElement, localSeconds: number, fps: number) {
    return echoTaps.flatMap(({ delay, weight }) => {
      const previous =
        localSeconds - Math.max(1, Math.round(delay * fps)) / fps;
      if (previous < -1e-8) return [];
      const time = el.trimStart / fps + Math.max(0, previous) * el.playbackRate;
      const seconds =
        el.loop && this.duration > 0 ? time % this.duration : time;
      return [{ seconds, key: Math.round(seconds * 1e6), weight }];
    });
  }
  peek(el: VideoElement, time: number, fps: number): EchoImage[] | null {
    const images: EchoImage[] = [];
    for (const s of this.samples(el, time, fps)) {
      const image = this.cached.get(s.key);
      if (!image) return null;
      images.push({
        image,
        width: image.width,
        height: image.height,
        weight: s.weight,
      });
    }
    return images;
  }
  async read(
    el: VideoElement,
    time: number,
    fps: number
  ): Promise<EchoImage[]> {
    const cached = this.peek(el, time, fps);
    if (cached) return cached;
    const sink = await this.open();
    this.controller.signal.throwIfAborted();
    if (this.busy) {
      await this.busy;
      return this.read(el, time, fps);
    }
    const batch = async () => {
      const needed = new Map<number, number>();
      for (
        let frame = 0;
        frame < Math.min(7, Math.floor(this.limit / 2));
        frame++
      ) {
        for (const s of this.samples(el, time + frame / fps, fps))
          if (!this.cached.has(s.key)) needed.set(s.key, s.seconds);
      }
      const requests = [...needed.entries()].sort((a, b) => a[1] - b[1]);
      const keep = new Set(this.samples(el, time, fps).map((s) => s.key));
      let index = 0;
      for await (const frame of sink.canvasesAtTimestamps(
        requests.map(([, sec]) => sec + 1e-8)
      )) {
        this.controller.signal.throwIfAborted();
        if (!frame) throw new Error("VIDEO_ECHO_SOURCE_UNAVAILABLE");
        const bitmap = await createImageBitmap(frame.canvas);
        if (this.controller.signal.aborted) {
          bitmap.close();
          this.controller.signal.throwIfAborted();
        }
        this.cached.set(requests[index++][0], bitmap);
        while (this.cached.size > this.limit) {
          let oldest: number | undefined;
          for (const key of this.cached.keys())
            if (!keep.has(key)) {
              oldest = key;
              break;
            }
          if (oldest === undefined) break;
          this.cached.get(oldest)?.close();
          this.cached.delete(oldest);
        }
      }
    };
    this.busy = batch();
    try {
      await this.busy;
    } finally {
      this.busy = undefined;
    }
    const result = this.peek(el, time, fps);
    if (!result) throw new Error("VIDEO_ECHO_SOURCE_UNAVAILABLE");
    return result;
  }
  dispose() {
    this.controller.abort();
    this.release?.();
    for (const frame of this.cached.values()) frame.close();
    this.cached.clear();
  }
}

export function* gifEchoFrames(
  gif: {
    width: number;
    height: number;
    frameAt(ms: number): HTMLCanvasElement;
  },
  timeMs: number
): Iterable<EchoImage> {
  for (const tap of echoTaps)
    if (timeMs >= tap.delay * 1000)
      yield {
        image: gif.frameAt(timeMs - tap.delay * 1000),
        width: gif.width,
        height: gif.height,
        weight: tap.weight,
      };
}
