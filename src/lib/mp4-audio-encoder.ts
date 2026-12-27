/** MP4 preflight and the frame compositor share this profile and encoder selection. */
export const MP4_AUDIO = { numberOfChannels: 2, sampleRate: 48_000, bitrate: 128_000 } as const;

type Encoder = "native" | "wasm";
type Bunny = Pick<typeof import("mediabunny"), "canEncodeAudio">;
let registration: Promise<void> | undefined;

export async function prepareMp4AudioEncoder(bunny: Bunny): Promise<Encoder | null> {
  // Mediabunny prefers registered extensions over WebCodecs. Only register one if
  // the actual output profile fails its native probe. Registration clears that
  // probe's cached negative answer and is shared by previews and direct exports.
  if (!registration && await bunny.canEncodeAudio("aac", MP4_AUDIO).catch(() => false)) {
    return registration ? "wasm" : "native";
  }
  if (typeof Worker !== "function" || typeof WebAssembly === "undefined") return null;
  try {
    registration ??= import("@mediabunny/aac-encoder")
      .then(({ registerAacEncoder }) => registerAacEncoder())
      .catch((error) => {
        registration = undefined;
        throw error;
      });
    await registration;
    return await bunny.canEncodeAudio("aac", MP4_AUDIO) ? "wasm" : null;
  } catch {
    // The caller may offer WebM instead. Never strip audio to bypass a failure.
    return null;
  }
}
