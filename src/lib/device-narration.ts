import type { NarrationRequest } from "../types";
import { outputAudio } from "./managed-audio-output";
import type { RetimeMediaHost } from "./render-retimed-media";
type Speak = (
  text: string,
  voice: string,
  speed: number
) => Promise<{ pcm: string; sampleRate: 24000 }>;
export function narrationChunks(text: string) {
  const spans = text.match(/[^。！？.!?\n]+[。！？.!?]*|[。！？.!?]+/gu) ?? [];
  const out: string[] = [];
  let current = "";
  for (const span of spans) {
    if (current.length + span.length > 450 && current.trim()) {
      out.push(current.trim());
      current = "";
    }
    for (const char of span) {
      if (current.length + char.length > 450) {
        out.push(current.trim());
        current = "";
      }
      current += char;
    }
    current += " ";
  }
  if (current.trim()) out.push(current.trim());
  return out.filter(Boolean);
}
export async function renderDeviceNarration(
  request: NarrationRequest,
  host: RetimeMediaHost,
  speak: Speak,
  signal: AbortSignal
) {
  const target = await outputAudio(
    "narration",
    Math.ceil((request.text.length * 12000) / request.speed),
    host,
    signal
  );
  let frames = 0;
  try {
    for (const part of narrationChunks(request.text)) {
      signal.throwIfAborted();
      const result = await speak(part, request.voiceId, request.speed);
      signal.throwIfAborted();
      const bytes = Uint8Array.from(atob(result.pcm), (c) => c.charCodeAt(0));
      if (bytes.length < 2 || bytes.length % 2 || result.sampleRate !== 24000)
        throw new Error("NARRATION_AUDIO_MISSING");
      const pcm = new AudioBuffer({
          numberOfChannels: 1,
          sampleRate: 24000,
          length: bytes.length / 2,
        }),
        channel = pcm.getChannelData(0),
        data = new DataView(bytes.buffer);
      for (let i = 0; i < channel.length; i++)
        channel[i] = data.getInt16(i * 2, true) / 32768;
      await target.add(pcm);
      frames += pcm.length;
    }
    if (!frames) throw new Error("NARRATION_AUDIO_MISSING");
    return { src: await target.finish(), seconds: frames / 24000 };
  } finally {
    await target.dispose();
  }
}
