import { describe, expect, it } from "vitest";
import { createInitialState, editorReducer } from "../src/hooks/useEditorState";
import { VideoStudioConfigSchema } from "../src/types";

const video = { type: "video", id: "v", src: "clip.mp4", from: 0, duration: 120, name: "Lake", opacity: 0.8 };
const audio = { id: "a", name: "Voice", src: "speech.wav", duration: 120 };

describe("split names", () => {
  it("keeps numbering a split video after deleting the source and reopening the project", () => {
    const initial = createInitialState(VideoStudioConfigSchema.parse({ elements: [video] }));
    const cut = editorReducer(initial, { type: "SPLIT_ELEMENT", elementId: "v", atFrame: 30 });
    const trimmed = editorReducer(cut, { type: "DELETE_ELEMENT", elementId: "v" });
    const reopened = createInitialState(VideoStudioConfigSchema.parse(trimmed.config));
    const next = editorReducer(reopened, {
      type: "SPLIT_ELEMENT", elementId: reopened.config.elements[0].id, atFrame: 60,
    });
    expect(next.config.elements.map((e) => e.name)).toEqual(["Lake (2)", "Lake (3)"]);
    expect(next.config.elements[1]).toMatchObject({ opacity: 0.8, trimStart: 60 });
  });

  it("preserves an intentional numeric suffix on a manually renamed copy", () => {
    const initial = createInitialState(VideoStudioConfigSchema.parse({ elements: [video] }));
    const cut = editorReducer(initial, { type: "SPLIT_ELEMENT", elementId: "v", atFrame: 30 });
    const id = cut.config.elements[1].id;
    const renamed = editorReducer(cut, {
      type: "UPDATE_ELEMENT", elementId: id, patch: { name: "Episode (2)", autoName: false },
    });
    const next = editorReducer(renamed, { type: "SPLIT_ELEMENT", elementId: id, atFrame: 60 });
    expect(next.config.elements.map((e) => e.name)).toEqual(["Lake", "Episode (2)", "Episode (2) · 02"]);
    expect(next.config.elements[1]).toMatchObject({ autoName: false, opacity: 0.8, trimStart: 30 });
    expect(editorReducer(next, { type: "UNDO" }).config).toEqual(renamed.config);
  });

  it("avoids occupied names when splitting audio repeatedly", () => {
    const initial = createInitialState(VideoStudioConfigSchema.parse({
      elements: [{ ...video, name: "Voice (2)" }], audioTracks: [audio],
    }));
    const cut = editorReducer(initial, { type: "SPLIT_AUDIO_TRACK", trackId: "a", atFrame: 30 });
    const next = editorReducer(cut, {
      type: "SPLIT_AUDIO_TRACK", trackId: cut.config.audioTracks![1].id, atFrame: 60,
    });
    expect(next.config.audioTracks?.map((a) => a.name)).toEqual(["Voice", "Voice (3)", "Voice (4)"]);
  });

  it("allocates unique labels to linked clips and undoes the cut in one step", () => {
    const initial = createInitialState(VideoStudioConfigSchema.parse({
      elements: [{ ...video, linkedAudioId: audio.id, audioLinked: true }],
      audioTracks: [{ ...audio, name: video.name, linkedVideoId: video.id }],
    }));
    const cut = editorReducer(initial, { type: "SPLIT_AUDIO_TRACK", trackId: audio.id, atFrame: 30 });
    const second = cut.config.elements[1];
    const sound = cut.config.audioTracks![1];
    expect(second).toMatchObject({ name: "Lake (2)", linkedAudioId: sound.id, opacity: 0.8 });
    expect(sound).toMatchObject({ name: "Lake (3)", linkedVideoId: second.id, trimStart: 30 });
    expect(editorReducer(cut, { type: "UNDO" }).config).toEqual(initial.config);
  });

  it("reserves group and child names together, including same-name children", () => {
    const initial = createInitialState(VideoStudioConfigSchema.parse({
      elements: [video, { ...video, id: "v2" }],
      groups: [{ id: "g", name: "Sequence", from: 0, duration: 120, childIds: ["v", "v2"] }],
    }));
    const cut = editorReducer(initial, { type: "SPLIT_GROUP", groupId: "g", atFrame: 30 });
    const next = editorReducer(cut, { type: "SPLIT_GROUP", groupId: cut.config.groups![1].id, atFrame: 60 });
    expect(next.config.groups?.map((g) => g.name)).toEqual(["Sequence", "Sequence (2)", "Sequence (3)"]);
    expect(next.config.elements.slice(2).map((e) => e.name)).toEqual(["Lake (2)", "Lake (3)", "Lake (4)", "Lake (5)"]);
  });

  it("understands verified legacy suffixes without renaming existing clips", () => {
    const elements = [
      { ...video, duration: 30 },
      { ...video, id: "v-split-1", name: "Lake (2)", from: 30, duration: 30 },
      { ...video, id: "v-split-1-split-2", name: "Lake (2) (2)", from: 60, duration: 60 },
    ];
    const initial = createInitialState(VideoStudioConfigSchema.parse({ elements }));
    const next = editorReducer(initial, { type: "SPLIT_ELEMENT", elementId: elements[2].id, atFrame: 90 });
    expect(next.config.elements.map((e) => e.name)).toEqual([...elements.map((e) => e.name), "Lake (3)"]);
  });
});
