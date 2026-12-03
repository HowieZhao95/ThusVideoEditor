import type { AudioTrack, VideoElement, VideoStudioConfig } from "../types";

type SoundClip = AudioTrack | VideoElement;
const sampleRate = 48_000;
const hopSamples = sampleRate / 10;
const offsetLU = -0.691;
const absoluteGate = 10 ** ((-70 - offsetLU) / 10);
const peakCeiling = 10 ** (-1 / 20);
const maxGain = 10 ** (12 / 20);

// ITU-R BS.1770 K-weighting coefficients for the export mixer's 48 kHz stereo output.
const shelf = [
  1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241,
  0.73248077421585,
] as const;
const highPass = [1, -2, 1, -1.99004745483398, 0.99007225036621] as const;
function biquad([b0, b1, b2, a1, a2]: readonly number[]) {
  let delay1 = 0,
    delay2 = 0;
  return (sample: number) => {
    const filtered = b0 * sample + delay1;
    delay1 = b1 * sample - a1 * filtered + delay2;
    delay2 = b2 * sample - a2 * filtered;
    return filtered;
  };
}
function kWeight() {
  const pre = biquad(shelf),
    rlb = biquad(highPass);
  return (sample: number) => rlb(pre(sample));
}
export function createClipLoudnessMeter() {
  const leftFilter = kWeight(),
    rightFilter = kWeight();
  const hops: number[] = [],
    gatedBlocks: number[] = [];
  let peak = 0,
    energy = 0,
    samples = 0;
  return {
    push(left: Float32Array, right: Float32Array) {
      for (let i = 0; i < left.length; i++) {
        peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
        const l = leftFilter(left[i]),
          r = rightFilter(right[i]);
        energy += l * l + r * r;
        if (++samples === hopSamples) {
          hops.push(energy / hopSamples);
          if (hops.length > 4) hops.shift();
          if (hops.length === 4) {
            const block = (hops[0] + hops[1] + hops[2] + hops[3]) / 4;
            if (block >= absoluteGate) gatedBlocks.push(block);
          }
          samples = 0;
          energy = 0;
        }
      }
    },
    finish(targetLUFS: number) {
      // For sub-400 ms clips, use their actual K-weighted energy for the short-sound estimate.
      const short = hops.length < 4;
      const frames = hops.length * hopSamples + samples;
      const shortEnergy = frames
        ? hops.reduce((sum, hop) => sum + hop * hopSamples, energy) / frames
        : 0;
      const blocks =
        short && shortEnergy >= absoluteGate ? [shortEnergy] : gatedBlocks;
      if (!blocks.length || peak === 0) return null;
      const relativeGate =
        blocks.reduce((sum, block) => sum + block, 0) / blocks.length / 10;
      let total = 0,
        count = 0;
      for (const block of blocks)
        if (block >= relativeGate) {
          total += block;
          count++;
        }
      const measured = offsetLU + 10 * Math.log10(total / count);
      const gain = Math.min(
        maxGain,
        peakCeiling / peak,
        10 ** ((targetLUFS - measured) / 20)
      );
      return {
        measured,
        gain,
        achieved: measured + 20 * Math.log10(gain),
        short,
      };
    },
  };
}

/** Reject results if the user trimmed, replaced or adjusted this soundtrack during analysis. */
export function loudnessSourceKey(clip: SoundClip, fps: number) {
  return JSON.stringify([
    clip.id,
    clip.src,
    clip.duration,
    clip.trimStart,
    clip.playbackRate,
    clip.preservePitch,
    clip.loop,
    clip.volume,
    fps,
    ...("fadeIn" in clip
      ? [clip.fadeIn, clip.fadeOut, clip.envelopeOffset, clip.envelopeDuration]
      : []),
  ]);
}

export async function isolatedClipMixer(
  clip: SoundClip,
  fps: number,
  signal: AbortSignal,
  sampleRate = 48000
) {
  const { createChunkedAudioMixer } = await import(
    "./video-export-audio-chunks"
  );
  signal.throwIfAborted();
  const track: AudioTrack = {
    ...clip,
    volume: 1,
    from: 0,
    fadeIn: "fadeIn" in clip ? clip.fadeIn : 0,
    fadeOut: "fadeOut" in clip ? clip.fadeOut : 0,
  };
  const config: VideoStudioConfig = {
    width: 1,
    height: 1,
    background: "#000",
    playbackRate: 1,
    fps,
    elements: [],
    audioTracks: [track],
  };
  return createChunkedAudioMixer(config, signal, sampleRate);
}

export async function measureClipLoudness(
  clip: SoundClip,
  fps: number,
  target: number,
  signal: AbortSignal
) {
  const mixer = await isolatedClipMixer(clip, fps, signal);
  try {
    const meter = createClipLoudnessMeter();
    const duration = clip.duration / fps;
    for (let start = 0; start < duration; start += 2) {
      signal.throwIfAborted();
      const pcm = await mixer.render(start, Math.min(start + 2, duration));
      signal.throwIfAborted();
      meter.push(pcm.getChannelData(0), pcm.getChannelData(1));
    }
    return meter.finish(target);
  } finally {
    mixer.dispose();
  }
}
