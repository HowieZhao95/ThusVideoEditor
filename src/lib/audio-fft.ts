/** In-place radix-2 complex FFT. The inverse returns original sample amplitudes. */
export function fft(real: Float64Array, imag: Float64Array, inverse = false) {
  const n = real.length;
  if (n !== imag.length || n < 2 || (n & (n - 1)) !== 0)
    throw new Error("Invalid FFT size");
  let reversed = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >>> 1;
    while (reversed & bit) {
      reversed ^= bit;
      bit >>>= 1;
    }
    reversed ^= bit;
    if (i < reversed) {
      [real[i], real[reversed]] = [real[reversed], real[i]];
      [imag[i], imag[reversed]] = [imag[reversed], imag[i]];
    }
  }
  for (let length = 2; length <= n; length *= 2) {
    const half = length / 2,
      angle = ((inverse ? 2 : -2) * Math.PI) / length,
      cr = Math.cos(angle),
      ci = Math.sin(angle);
    for (let start = 0; start < n; start += length) {
      let wr = 1,
        wi = 0;
      for (let j = 0; j < half; j++) {
        const a = start + j,
          b = a + half,
          br = real[b] * wr - imag[b] * wi,
          bi = real[b] * wi + imag[b] * wr;
        real[b] = real[a] - br;
        imag[b] = imag[a] - bi;
        real[a] += br;
        imag[a] += bi;
        const next = wr * cr - wi * ci;
        wi = wr * ci + wi * cr;
        wr = next;
      }
    }
  }
  if (inverse)
    for (let i = 0; i < n; i++) {
      real[i] /= n;
      imag[i] /= n;
    }
}
