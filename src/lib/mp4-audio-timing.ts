/** Find the actual AAC lead-in using a short known waveform, independently of the encoder's timestamps. */
export function findAacDelay(
  decoded: Float32Array,
  marker: Float32Array,
  position: number
) {
  const markerPower = marker.reduce((sum, value) => sum + value * value, 0);
  let best = 0;
  let delay = 0;
  const last = Math.min(8192, decoded.length - marker.length - position);
  for (let offset = 0; offset <= last; offset++) {
    let power = 0;
    let dot = 0;
    for (let i = 0; i < marker.length; i++) {
      const value = decoded[position + offset + i];
      power += value * value;
      dot += value * marker[i];
    }
    const correlation = power > 0 ? dot / Math.sqrt(power * markerPower) : 0;
    if (correlation > best) {
      best = correlation;
      delay = offset;
    }
  }
  return best > 0.75 ? delay : null;
}

/** Align the first authored sample to a packet boundary before dropping priming packets. */
export function aacPacketTimeline(
  delay: number,
  packetFrames: number,
  totalFrames: number
) {
  const padding = (packetFrames - (delay % packetFrames)) % packetFrames;
  let skip = delay + padding;
  let position = 0;
  return {
    padding,
    take(packetLength: number) {
      if (skip > 0) {
        if (packetLength > skip) throw new Error("AAC_PACKET_SIZE_CHANGED");
        skip -= packetLength;
        return null;
      }
      if (position >= totalFrames) return null;
      const frames = Math.min(packetLength, totalFrames - position);
      const start = position;
      position += frames;
      return { start, frames };
    },
    get complete() {
      return position === totalFrames;
    },
  };
}
