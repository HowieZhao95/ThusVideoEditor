import type { AudioTrack } from "../types";
import {
  audioOrigin,
  originalAudioTrack,
  type AudioTreatmentMode,
} from "./audio-treatment-edit";
import { isolatedClipMixer } from "./clip-loudness";
import { denoisePadding, denoiseWindow, measureNoise } from "./offline-denoise";
import type { RetimeMediaHost } from "./render-retimed-media";
import type { TimedMediaClip } from "./speed-curve";
import { outputAudio } from "./managed-audio-output";

type Separate = (
  pcm: string
) => Promise<{ vocals: string; background: string }>;
function encodePcm(buffer: AudioBuffer) {
  const bytes = new Uint8Array(buffer.length * 4),
    view = new DataView(bytes.buffer);
  for (let channel = 0; channel < 2; channel++) {
    const pcm = buffer.getChannelData(channel);
    for (let i = 0; i < pcm.length; i++)
      view.setInt16(
        (i * 2 + channel) * 2,
        Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767),
        true
      );
  }
  let raw = "";
  for (let i = 0; i < bytes.length; i += 16384)
    raw += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(raw);
}
function decodePcm(base64: string, expected: number) {
  const raw = atob(base64);
  if (raw.length !== expected * 4) throw new Error("AUDIO_WINDOW_INVALID");
  const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0)),
    view = new DataView(bytes.buffer),
    out = new AudioBuffer({
      length: expected,
      sampleRate: 44100,
      numberOfChannels: 2,
    });
  for (let channel = 0; channel < 2; channel++) {
    const data = out.getChannelData(channel);
    for (let i = 0; i < expected; i++)
      data[i] = view.getInt16((i * 2 + channel) * 2, true) / 32768;
  }
  return out;
}
export async function renderAudioTreatment(
  clip: TimedMediaClip,
  fps: number,
  mode: AudioTreatmentMode,
  amount: number,
  host: RetimeMediaHost,
  signal: AbortSignal,
  progress: (p: number) => void,
  separate?: Separate
) {
  const old = "audioTreatment" in clip ? clip.audioTreatment : undefined;
  const stems = mode !== "denoise";
  if (stems && old?.vocals && old.background)
    return {
      origin: old.origin,
      vocals: old.vocals,
      background: old.background,
      reuse: true,
    };
  if (stems && !separate) throw new Error("modelUnavailable");
  const original =
    old?.mode === "denoise" && !stems
      ? originalAudioTrack(clip as AudioTrack, fps)
      : clip;
  const origin = audioOrigin(original, fps),
    rate = stems ? 44100 : 48000,
    total = Math.max(1, Math.round((clip.duration * rate) / fps)),
    duration = total / rate;
  const cleanInput = {
    ...original,
    fadeIn: 0,
    fadeOut: 0,
    envelopeOffset: 0,
    envelopeDuration: original.duration,
  };
  const mixer = await isolatedClipMixer(cleanInput, fps, signal, rate);
  const outputs: Awaited<ReturnType<typeof outputAudio>>[] = [];
  try {
    const profile = stems
      ? undefined
      : await measureNoise(mixer, duration, signal);
    signal.throwIfAborted();
    progress(stems ? 0 : 0.25);
    outputs.push(
      await outputAudio(stems ? "vocals" : "denoised", total, host, signal)
    );
    if (stems)
      outputs.push(await outputAudio("background", total, host, signal));
    const stride = rate * (stems ? 4 : 1),
      overlap = Math.round(0.15 * rate);
    let tails: Float32Array[][] | undefined;
    for (let start = 0; start < total; start += stride) {
      signal.throwIfAborted();
      const end = Math.min(start + stride, total),
        n = end - start;
      if (profile) {
        const left = Math.max(
            0,
            Math.floor((start - denoisePadding) / 256) * 256
          ),
          right = Math.min(total, end + denoisePadding);
        const input = await mixer.render(left / rate, right / rate);
        const block = await denoiseWindow(
          input,
          start - left,
          n,
          profile,
          amount,
          signal
        );
        await outputs[0].add(block);
      } else {
        const left = Math.max(0, start - rate),
          right = Math.min(total, end + rate);
        const input = await mixer.render(left / rate, right / rate);
        const result = await separate!(encodePcm(input));
        signal.throwIfAborted();
        const next: Float32Array[][] = [];
        for (const [i, data] of [result.vocals, result.background].entries()) {
          const full = decodePcm(data, input.length),
            pcm = new AudioBuffer({
              length: n,
              sampleRate: rate,
              numberOfChannels: 2,
            });
          next[i] = [];
          for (let ch = 0; ch < 2; ch++) {
            const source = full.getChannelData(ch),
              dest = pcm.getChannelData(ch);
            dest.set(source.subarray(start - left, end - left));
            const prior = tails?.[i]?.[ch];
            if (prior)
              for (let s = 0; s < Math.min(n, prior.length); s++) {
                const mix = (1 - Math.cos((Math.PI * s) / overlap)) / 2;
                dest[s] = prior[s] * (1 - mix) + dest[s] * mix;
              }
            next[i][ch] = source.slice(
              end - left,
              Math.min(source.length, end - left + overlap)
            );
          }
          await outputs[i].add(pcm);
        }
        tails = next;
      }
      progress(stems ? end / total : 0.25 + (0.75 * end) / total);
    }
    const first = await outputs[0].finish();
    return stems
      ? {
          origin,
          vocals: first,
          background: await outputs[1].finish(),
          reuse: false,
        }
      : { origin, clean: first, reuse: false };
  } finally {
    mixer.dispose();
    await Promise.all(outputs.map((target) => target.dispose()));
  }
}
