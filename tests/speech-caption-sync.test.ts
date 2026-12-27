import { describe, expect, it } from "vitest";
import { addClipCaptions } from "../src/lib/captions";
import { applySpeechCuts, type ApplySpeechCuts } from "../src/lib/speech-timeline-edit";
import {
  AudioTrackSchema,
  VideoElementSchema,
  VideoStudioConfigSchema,
  type VideoStudioConfig,
} from "../src/types";

const take = VideoElementSchema.parse({
  type: "video", id: "take", src: "take.webm", name: "Take", trackId: "V1", from: 0, duration: 90,
});
const next = { ...take, id: "take:two", from: 90 };
const original = "今天，嗯，我们开始。";
const shortened = "今天，我们开始。";
const edit: ApplySpeechCuts = {
  type: "APPLY_SPEECH_CUTS", clipId: take.id, expected: take, fps: 30, id: "cut",
  cuts: [{ start: 30, end: 45 }],
  captions: [{ id: "caption-take:line", expected: original, text: shortened }],
};
const base = VideoStudioConfigSchema.parse({ elements: [take, next], fps: 30 });

function caption(config: VideoStudioConfig, source = take, startMs = 500, endMs = 2000) {
  return addClipCaptions(config, source.id, source.src, [
    { id: "line", text: original, startMs, endMs },
  ], "字幕");
}

function lockSubtitles(config: VideoStudioConfig) {
  return {
    ...config,
    tracks: config.tracks?.map((track) =>
      track.id.startsWith("captions-") ? { ...track, locked: true } : track
    ),
  };
}

describe("speech cuts and recognized subtitles", () => {
  it.each([
    ["trimmed", caption(base)],
    ["removed", caption(base, take, 1000, 1500)],
    ["rewritten", caption(base, take, 0, 500)],
    ["shifted with the next take", caption(base, next)],
  ] as const)("rejects the entire edit if a locked subtitle would be %s", (_, draft) => {
    const locked = lockSubtitles(draft);
    expect(applySpeechCuts(locked, edit)).toBe(locked);
  });

  it("allows a cut after an unchanged locked subtitle", () => {
    const locked = lockSubtitles(caption(base, take, 0, 500));
    const after = applySpeechCuts(locked, { ...edit, captions: [] });
    expect(after.elements.find(e => e.id === next.id)?.from).toBe(75);
    expect(after.elements.find(e => e.id === "caption-take:line")).toEqual(locked.elements.at(-1));
  });

  it("keeps the next picture and linked sound captions aligned, ignoring other lanes", () => {
    const audio = AudioTrackSchema.parse({
      id: "voice", src: "voice.wav", trackId: "A1", from: 90, duration: 90, linkedVideoId: next.id,
    });
    const other = { ...next, id: "other", trackId: "V2" };
    const project = {
      ...base, elements: [take, { ...next, linkedAudioId: audio.id }, other], audioTracks: [audio],
    };
    const lines = addClipCaptions(caption(caption(project, next), other), audio.id, audio.src, [
      { id: "line", text: original, startMs: 500, endMs: 2000 },
    ], "字幕");
    const after = applySpeechCuts(lines, edit);
    const line = (id: string) => after.elements.find(e => e.id === id);
    expect(line("caption-take%3Atwo:line")).toMatchObject({ from: 90, duration: 45, content: original });
    expect(line("caption-voice:line")).toMatchObject({ from: 90, duration: 45 });
    expect(line("caption-other:line")).toMatchObject({ from: 105, duration: 45 });
  });

  it("moves captions with a following standalone audio clip", () => {
    const audio = AudioTrackSchema.parse({ id: "a", src: "a.wav", trackId: "A1", duration: 90 });
    const later = { ...audio, id: "b", from: 90 };
    const project = { ...base, elements: [], audioTracks: [audio, later] };
    const lines = addClipCaptions(project, later.id, later.src, [
      { id: "line", text: original, startMs: 500, endMs: 2000 },
    ], "字幕");
    const after = applySpeechCuts(lines, { ...edit, clipId: audio.id, expected: audio });
    expect(after.elements[0]).toMatchObject({ from: 90, duration: 45 });
  });

  it.each([
    ["automatic", true, original, shortened],
    ["manually set", false, original, original],
    ["custom", false, "Introduction", "Introduction"],
    ["legacy automatic", undefined, original, shortened],
    ["legacy custom", undefined, "Introduction", "Introduction"],
  ] as const)("respects %s layer names while rewriting subtitles", (_, autoName, name, expectedName) => {
    const project = caption(base);
    const elements = project.elements.map(e => e.type === "text" ? { ...e, name, autoName } : e);
    const after = applySpeechCuts({ ...project, elements }, edit);
    expect(after.elements.find(e => e.id === "caption-take:line")).toMatchObject({
      name: expectedName, content: shortened, from: 15, duration: 30,
    });
  });
});
