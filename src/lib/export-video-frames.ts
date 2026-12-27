import type { InputVideoTrack, VideoSample, VideoSampleSink } from "mediabunny";

type Cursor = {
  samples: AsyncGenerator<VideoSample, void, unknown>;
  current?: VideoSample;
  color: VideoColorSpace;
};

// Samples can be rounded to WebCodecs microseconds. Always match the original
// packet, including the repeated last frame of an outgoing transition.
const EPSILON = 1e-6;

export class ExportVideoFrames {
  private cursors = new Map<string, Cursor>();
  private fallback = new Set<string>();
  private disposed = false;

  constructor(private Sink: typeof VideoSampleSink) {}

  private release(id: string) {
    const cursor = this.cursors.get(id);
    if (!cursor) return;
    this.cursors.delete(id);
    cursor.current?.close();
    void cursor.samples.return().catch(() => {});
  }

  retain(active: readonly { el: { id: string } }[]) {
    for (const id of this.cursors.keys()) {
      if (!active.some(({ el }) => el.id === id)) this.release(id);
    }
  }

  dispose() {
    this.disposed = true;
    for (const id of this.cursors.keys()) this.release(id);
  }

  /** Keep at most two decoder queues for cuts and dissolves. Unsupported
   * tracks, additional layers and mismatched timestamps keep the seek path. */
  async read(
    id: string, video: HTMLVideoElement,
    target: { track: InputVideoTrack; timestamp: number; seekTime: number }
  ): Promise<VideoSample | undefined> {
    if (this.disposed || this.fallback.has(id)) return;
    let cursor = this.cursors.get(id);
    if (!cursor && this.cursors.size >= 2) return;
    try {
      if (!cursor) {
        // Untagged SD material can default to BT.601 in <video> and BT.709
        // in WebCodecs. Check the actual playback interpretation once per clip.
        const reference = new VideoFrame(video);
        try {
          cursor = {
            color: reference.colorSpace,
            samples: new this.Sink(target.track).samples(target.seekTime),
          };
          this.cursors.set(id, cursor);
        } finally {
          reference.close();
        }
      }
      while (!cursor.current || cursor.current.timestamp < target.timestamp - EPSILON) {
        cursor.current?.close();
        cursor.current = undefined;
        const next = await cursor.samples.next();
        if (next.done) break;
        if (this.disposed) {
          next.value.close();
          return;
        }
        cursor.current = next.value;
      }
      const sample = cursor.current;
      const { color } = cursor;
      if (
        sample && Math.abs(sample.timestamp - target.timestamp) <= EPSILON &&
        sample.rotation === 0 && sample.displayWidth === video.videoWidth &&
        sample.displayHeight === video.videoHeight &&
        sample.colorSpace.matrix === color.matrix &&
        sample.colorSpace.fullRange === color.fullRange &&
        sample.colorSpace.primaries === color.primaries &&
        sample.colorSpace.transfer === color.transfer
      ) {
        return sample;
      }
    } catch {
      // A browser can support playback of a codec without exposing its decoder.
    }
    this.release(id);
    this.fallback.add(id);
  }
}
