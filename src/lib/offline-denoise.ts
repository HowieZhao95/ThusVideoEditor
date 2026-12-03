import { fft } from "./audio-fft";

const size = 1024,
  hop = size / 4,
  bins = size / 2 + 1,
  buckets = 80;
const window = Float64Array.from(
  { length: size },
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / size)
);
function transform(
  pcm: Float32Array,
  offset: number,
  real: Float64Array,
  imag: Float64Array
) {
  imag.fill(0);
  for (let i = 0; i < size; i++) real[i] = (pcm[offset + i] ?? 0) * window[i];
  fft(real, imag);
}
function yieldUi() {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}
export async function measureNoise(
  mixer: { render: (start: number, end: number) => Promise<AudioBuffer> },
  seconds: number,
  signal: AbortSignal
) {
  const energy = new Float64Array(buckets),
    counts = new Uint32Array(buckets);
  const spectra = Array.from({ length: buckets }, () => new Float64Array(bins));
  const real = new Float64Array(size),
    imag = new Float64Array(size);
  let frames = 0,
    last = performance.now();
  for (let start = 0; start < seconds; start += 2) {
    signal.throwIfAborted();
    const pcm = await mixer.render(start, Math.min(start + 2, seconds));
    const a = pcm.getChannelData(0),
      b = pcm.getChannelData(1);
    for (let offset = 0; offset < a.length; offset += size) {
      let e = 0;
      const n = Math.min(size, a.length - offset);
      for (let i = 0; i < n; i++)
        e += 0.5 * (a[offset + i] ** 2 + b[offset + i] ** 2);
      e /= n;
      if (e < 1e-12) continue;
      const bucket = Math.max(
        0,
        Math.min(buckets - 1, Math.floor(10 * Math.log10(e)) + buckets)
      );
      counts[bucket]++;
      frames++;
      energy[bucket] += e;
      for (const channel of [a, b]) {
        transform(channel, offset, real, imag);
        for (let k = 0; k < bins; k++)
          spectra[bucket][k] += 0.5 * (real[k] * real[k] + imag[k] * imag[k]);
      }
      if (performance.now() - last > 12) {
        await yieldUi();
        signal.throwIfAborted();
        last = performance.now();
      }
    }
  }
  const floor = new Float64Array(bins);
  let used = 0,
    noise = 0;
  const needed = Math.max(1, Math.ceil(frames * 0.18));
  for (let i = 0; i < buckets && used < needed; i++) {
    if (!counts[i]) continue;
    const take = Math.min(needed - used, counts[i]),
      weight = take / counts[i];
    used += take;
    noise += energy[i] * weight;
    for (let k = 0; k < bins; k++) floor[k] += weight * spectra[i][k];
  }
  if (used) {
    for (let k = 0; k < bins; k++) floor[k] /= used;
    noise /= used;
  }
  return { floor, noise };
}

/** Hann-window overlap/add and a frequency-dependent Wiener gain on the two original channels. */
export async function denoiseWindow(
  input: AudioBuffer,
  offset: number,
  length: number,
  profile: Awaited<ReturnType<typeof measureNoise>>,
  amount: number,
  signal: AbortSignal
) {
  const output = new AudioBuffer({
    numberOfChannels: 2,
    length,
    sampleRate: input.sampleRate,
  });
  let last = performance.now();
  for (let channel = 0; channel < 2; channel++) {
    const pcm = input.getChannelData(channel),
      dst = output.getChannelData(channel);
    const real = new Float64Array(size),
      imag = new Float64Array(size),
      gain = new Float64Array(bins),
      previous = new Float64Array(bins).fill(1);
    const weights = new Float32Array(length);
    for (
      let frame = Math.floor((offset - size + 1) / hop) * hop;
      frame < offset + length;
      frame += hop
    ) {
      transform(pcm, frame, real, imag);
      let frameEnergy = 0;
      for (let j = 0; j < size; j++) frameEnergy += (pcm[frame + j] ?? 0) ** 2;
      const quiet =
        profile.noise > 0 && frameEnergy / size < profile.noise * 1.9;
      for (let k = 0; k < bins; k++) {
        const power = real[k] ** 2 + imag[k] ** 2;
        gain[k] =
          Math.max(
            0.065,
            1 - (1.62 * profile.floor[k]) / Math.max(1e-12, power)
          ) * (quiet ? 0.52 : 1);
      }
      for (let k = 0; k < bins; k++) {
        const smooth =
          (gain[Math.max(0, k - 1)] +
            2 * gain[k] +
            gain[Math.min(bins - 1, k + 1)]) /
          4;
        const follow = smooth > previous[k] ? 0.86 : 0.65;
        previous[k] += follow * (smooth - previous[k]);
        const g = 1 - amount * (1 - previous[k]);
        real[k] *= g;
        imag[k] *= g;
        if (k > 0 && k < bins - 1) {
          real[size - k] *= g;
          imag[size - k] *= g;
        }
      }
      fft(real, imag, true);
      const start = Math.max(0, offset - frame),
        end = Math.min(size, offset + length - frame);
      for (let j = start; j < end; j++) {
        const i = frame + j - offset;
        dst[i] += real[j] * window[j];
        weights[i] += window[j] * window[j];
      }
      if (performance.now() - last > 12) {
        await yieldUi();
        signal.throwIfAborted();
        last = performance.now();
      }
    }
    for (let i = 0; i < length; i++) dst[i] /= Math.max(1e-9, weights[i]);
  }
  return output;
}
export const denoisePadding = size;
