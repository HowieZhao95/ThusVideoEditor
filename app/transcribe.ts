import type { SpeechSegment } from "../src/speech-segment";
import type { TimedMediaClip } from "../src/lib/speed-curve";
import { isolatedClipMixer } from "../src/lib/clip-loudness";

type Chunk = { text: string; timestamp: [number, number | null] };
const RATE = 16000;

function recognize(worker: Worker, audio: Float32Array, language: string, signal: AbortSignal) {
  return new Promise<Chunk[]>((resolve, reject) => {
    signal.throwIfAborted();
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    worker.onerror = (event) => {
      signal.removeEventListener("abort", stop);
      reject(new Error(event.message));
    };
    worker.onmessage = ({ data }) => {
      signal.removeEventListener("abort", stop);
      if (data.error) reject(new Error(data.error));
      else resolve(data.chunks);
    };
    worker.postMessage({ language, audio, base: document.baseURI }, [audio.buffer]);
  });
}

// Only local PCM crosses the worker boundary. Never send a clip or its URL to a service.
export async function transcribeInBrowser(
  clip: TimedMediaClip, fps: number, language: string, signal: AbortSignal,
  progress: (percent: number) => void,
): Promise<SpeechSegment[]> {
  const mixer = await isolatedClipMixer(clip, fps, signal, RATE);
  let worker: Worker | undefined;
  const lines: SpeechSegment[] = [];
  const total = clip.duration / fps;
  const ms = (time: number) => Math.round(1000 * (clip.trimStart / fps + clip.playbackRate * time));
  try {
    // Bound the decoded audio even for long recordings.
    for (let start = 0; start < total; start += 120) {
      const end = Math.min(start + 120, total);
      const mono = new Float32Array(Math.round((end - start) * RATE));
      let peak = 0;
      for (let pos = start; pos < end; pos += 4) {
        signal.throwIfAborted();
        const pcm = await mixer.render(pos, Math.min(pos + 4, end));
        const left = pcm.getChannelData(0), right = pcm.getChannelData(1);
        const offset = Math.round((pos - start) * RATE);
        for (let i = 0; i < left.length; i++) {
          const v = (left[i] + right[i]) / 2;
          mono[offset + i] = v;
          peak = Math.max(peak, Math.abs(v));
        }
      }
      if (peak > 0.002) {
        worker ??= new Worker(new URL("./speech.worker.ts", import.meta.url), { type: "module" });
        const chunks = await recognize(worker, mono, language, signal);
        signal.throwIfAborted();
        for (const [i, chunk] of chunks.entries()) {
          const a = Math.max(0, chunk.timestamp[0]);
          const b = chunk.timestamp[1] ?? chunks[i + 1]?.timestamp[0] ?? end - start;
          const startMs = Math.max(ms(start + a), lines.at(-1)?.endMs ?? 0);
          const endMs = ms(Math.min(end, start + b));
          const text = chunk.text.trim();
          if (text && endMs > startMs) lines.push({ id: "local-" + startMs, startMs, endMs, text });
        }
      }
      progress(Math.round(100 * end / total));
    }
    return lines;
  } finally {
    worker?.terminate();
    mixer.dispose();
  }
}
