import type { SpeechSegment } from "../speech-segment";
import { isolatedClipMixer } from "./clip-loudness";
import type { TimedMediaClip } from "./speed-curve";
import type { SpeechRange } from "./speech-timeline-edit";
import type { TextElement, VideoStudioConfig } from "../types";

export type SpeechCandidate = SpeechRange & {
  kind: "speechPause" | "speechFiller" | "speechRepeat";
  word?: string;
};
const lexical = (text: string) =>
  text.toLowerCase().replace(/[^\p{L}\p{N}']/gu, "");
const fillers = new Set([
  "um",
  "uh",
  "umm",
  "uhm",
  "erm",
  "hmm",
  "嗯",
  "呃",
  "额",
  "嗯嗯",
  "えー",
  "えっと",
  "euh",
  "äh",
  "ähm",
  "ehm",
]);
const timeToFrame = (ms: number, clip: TimedMediaClip, fps: number) =>
  clip.from + ((ms * fps) / 1000 - clip.trimStart) / clip.playbackRate;

const clauseComma = /[,，]/u;
function punctuatedMandarinHesitations(segments: SpeechSegment[]) {
  const matches = new Set<NonNullable<SpeechSegment["words"]>[number]>();
  for (const segment of segments) {
    if (!segment.text.includes("恩")) continue;
    let cursor = 0;
    for (const word of segment.words ?? []) {
      const text = word.text.trim();
      const offset = segment.text.indexOf(text, cursor);
      if (offset < 0) continue;
      cursor = offset + text.length;
      if (
        text === "恩" &&
        clauseComma.test(segment.text.slice(0, offset).trimEnd().slice(-1)) &&
        clauseComma.test(segment.text.slice(cursor).trimStart().slice(0, 1))
      ) {
        matches.add(word);
      }
    }
  }
  return matches;
}

export function spokenCutCandidates(
  segments: SpeechSegment[],
  clip: TimedMediaClip,
  fps: number
): SpeechCandidate[] {
  const mandarinHesitations = punctuatedMandarinHesitations(segments);
  const words = segments
    .flatMap((s) => s.words ?? [])
    .sort((a, b) => a.startMs - b.startMs);
  return words.flatMap((word, i) => {
    const normal = lexical(word.text),
      next = words[i + 1],
      previous = words[i - 1];
    // Whisper can spell a spoken 嗯 as 恩. Require commas and a pause
    // on each side because 恩 also occurs in ordinary words and names.
    const isolatedHesitation =
      mandarinHesitations.has(word) &&
      previous &&
      next &&
      word.startMs - previous.endMs >= 200 &&
      next.startMs - word.endMs >= 200;
    const minimumConfidence = isolatedHesitation ? 0.4 : 0.55;
    if (
      !normal ||
      (word.confidence ?? 0) < minimumConfidence ||
      word.endMs <= word.startMs
    )
      return [];
    const kind = isolatedHesitation || fillers.has(normal)
      ? "speechFiller"
      : next &&
          lexical(next.text) === normal &&
          next.startMs - word.endMs < 400 &&
          next.startMs >= word.endMs
        ? "speechRepeat"
        : null;
    if (!kind) return [];
    const a = Math.max(
      clip.from,
      Math.round(timeToFrame(word.startMs, clip, fps)),
      previous ? Math.ceil(timeToFrame(previous.endMs, clip, fps)) : clip.from
    );
    const b = Math.min(
      clip.from + clip.duration,
      Math.round(timeToFrame(word.endMs, clip, fps)),
      next ? Math.floor(timeToFrame(next.startMs, clip, fps)) : Infinity
    );
    return b > a ? [{ start: a, end: b, kind, word: word.text }] : [];
  });
}

/** Measure the actual trimmed and rate-adjusted soundtrack, in consecutive 20 ms windows. */
export async function speechPauses(
  clip: TimedMediaClip,
  fps: number,
  signal: AbortSignal
): Promise<SpeechCandidate[]> {
  const mixer = await isolatedClipMixer(clip, fps, signal),
    db: number[] = [],
    seconds = clip.duration / fps;
  try {
    let energy = 0,
      count = 0;
    for (let start = 0; start < seconds; start += 2) {
      signal.throwIfAborted();
      const pcm = await mixer.render(start, Math.min(start + 2, seconds));
      const left = pcm.getChannelData(0),
        right = pcm.getChannelData(1),
        block = Math.round(0.02 * pcm.sampleRate);
      for (let i = 0; i < left.length; i++) {
        energy += 0.5 * (left[i] * left[i] + right[i] * right[i]);
        if (++count === block) {
          db.push(10 * Math.log10(Math.max(1e-12, energy / count)));
          energy = 0;
          count = 0;
        }
      }
    }
    if (count) db.push(10 * Math.log10(Math.max(1e-12, energy / count)));
  } finally {
    mixer.dispose();
  }
  signal.throwIfAborted();
  const sorted = [...db].sort((a, b) => a - b),
    speech = sorted[Math.floor(sorted.length * 0.9)];
  if (!(speech > -52)) return [];
  const threshold = Math.min(
    -32,
    speech - 17,
    Math.max(-55, sorted[Math.floor(sorted.length * 0.15)] + 8)
  );
  const result: SpeechCandidate[] = [];
  for (let i = 0; i < db.length; ) {
    if (db[i] > threshold) {
      i++;
      continue;
    }
    const first = i;
    while (i < db.length && db[i] <= threshold) i++;
    if ((i - first) * 0.02 < 0.45) continue;
    const start =
      clip.from + Math.ceil((first * 0.02 + (first > 0 ? 0.1 : 0)) * fps);
    const end =
      clip.from +
      Math.floor(
        Math.min(seconds, i * 0.02 - (i < db.length ? 0.12 : 0)) * fps
      );
    if (end > start && end - start < clip.duration)
      result.push({ start, end, kind: "speechPause" });
  }
  return result;
}

/** A hand-edited line keeps its wording. Only update text that matches the timed words in full. */
export function roughCutCaptions(
  config: VideoStudioConfig,
  clip: TimedMediaClip,
  segments: SpeechSegment[],
  cuts: SpeechCandidate[]
) {
  const words = segments
    .flatMap((s) => s.words ?? [])
    .map((word) => ({
      ...word,
      frame: timeToFrame((word.startMs + word.endMs) / 2, clip, config.fps),
    }));
  const prefix = `caption-${encodeURIComponent(clip.id)}:`;
  return config.elements
    .filter(
      (e): e is TextElement =>
        e.type === "text" && e.role === "subtitle" && e.id.startsWith(prefix)
    )
    .flatMap((el) => {
      const line = words.filter(
        (w) => w.frame >= el.from && w.frame < el.from + el.duration
      );
      if (
        !line.length ||
        lexical(line.map((w) => w.text).join("")) !== lexical(el.content)
      )
        return [];
      let cursor = 0,
        text = "";
      const lower = el.content.toLowerCase();
      for (const w of line) {
        const index = lower.indexOf(w.text.toLowerCase(), cursor);
        if (index < 0) return [];
        text += el.content.slice(cursor, index);
        if (
          !cuts.some(
            (c) =>
              c.kind !== "speechPause" && w.frame >= c.start && w.frame < c.end
          )
        )
          text += el.content.slice(index, index + w.text.length);
        cursor = index + w.text.length;
      }
      text = (text + el.content.slice(cursor))
        .replace(/\s+([,.;:!?，。！？])/g, "$1")
        .replace(/([,，])\s*[,，]+/g, "$1")
        .replace(/\s{2,}/g, " ")
        .trim();
      return text === el.content
        ? []
        : [{ id: el.id, expected: el.content, text }];
    });
}
