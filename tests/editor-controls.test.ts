import { describe, expect, it } from "vitest";
import { createInitialState, editorReducer } from "../src/hooks/useEditorState";
import { parameterText, readParameter } from "../src/lib/parameters";
import { exportName, projectName, sourceName, uniqueName } from "../src/lib/editor-names";
import { dimensionsForAspect } from "../src/lib/video-resolution";
import { appendTimelineMedia } from "../src/lib/import-timeline-media";
import { createSavedConfigVideoCommands } from "../src/lib/saved-config-video-commands";
import { getVideoElementPresentation } from "../src/lib/video-element-presentation";
import { hasAudibleSources } from "../src/lib/track-audio";
import { visibleHtmlLayers } from "../src/lib/video-export-preflight";
import { ElementSchema, VideoStudioConfigSchema, isEmptyComposition } from "../src/types";

describe("shared numeric fields", () => {
  it("keeps frame positions when toggling the displayed unit", () => {
    for (const fps of [24, 25, 30, 50, 60, 120]) {
      const bounds = { min: 1, max: 1800, step: 1, fps };
      for (const frame of [1, 2, 3, 7, 29, 30, 31, 73, 119, 1799, 1800]) {
        expect(readParameter(parameterText(frame, fps), bounds)).toBe(frame);
      }
    }
  });
  it("parses signed and localized input, units and non-zero-based steps", () => {
    expect(readParameter("−１２ px", { min: -100, max: 100, step: 1 }, "px")).toBe(-12);
    expect(readParameter("1,27×", { min: 0.25, max: 4, step: 0.05 }, "×")).toBe(1.25);
    expect(readParameter("1.5 秒", { min: 1, max: 90, step: 1, fps: 30 }, "秒")).toBe(45);
    expect(readParameter("45", { min: 1, max: 90, step: 1 })).toBe(45);
    for (const v of ["", " ", "1e6", "NaN", "-1", "101", "Infinity", "1x", "-"]) {
      expect(readParameter(v, { min: 0, max: 100, step: 1 })).toBeNull();
    }
  });
  it("preserves a project's native short edge when changing the aspect", () => {
    expect(dimensionsForAspect(1280, 720, "9:16")).toEqual({ width: 720, height: 1280 });
    expect(dimensionsForAspect(1080, 1920, "16:9")).toEqual({ width: 1920, height: 1080 });
  });
});

function makeConfig() {
  return VideoStudioConfigSchema.parse({
    elements: [
      { id: "a", type: "video", name: "Forest.mp4", src: "media/forest.mp4", from: 0, duration: 75, trackId: "V1" },
      {
        id: "b",
        type: "text",
        name: "Caption",
        content: "Words",
        role: "subtitle",
        from: 0,
        duration: 75,
        trackId: "V2",
      },
    ],
  });
}

describe("automatic naming and lane placement", () => {
  it("prefers a title, excludes captions and respects manual names", () => {
    const config = makeConfig();
    expect(projectName(config, "Untitled")).toBe("Forest");
    config.elements.push(
      ElementSchema.parse({ id: "c", type: "text", name: "Title", content: "  山野\nTitle", from: 0, duration: 60 })
    );
    expect(projectName(config, "Untitled")).toBe("山野");
    expect(projectName({ ...config, name: "Manual" }, "Untitled")).toBe("Manual");
    expect(exportName("My/A:B.", "webm")).toBe("My_A_B.webm");
    expect(sourceName("blob:https://example.invalid/temporary#%E5%B1%B1.mp4")).toBe("山.mp4");
    expect(uniqueName("Test", ["Test", "Test 02"])).toBe("Test 03");
  });
  it("places a new title above an occupied lane and updates its name until it is renamed", () => {
    const element = ElementSchema.parse({
      id: "c",
      type: "text",
      name: "Title",
      autoName: true,
      content: "Title",
      from: 5,
      duration: 50,
    });
    const state = editorReducer(createInitialState(makeConfig()), { type: "ADD_ELEMENT", element, autoTrack: true });
    const title = state.config.elements.at(-1)!;
    expect(title.trackId).toBe(state.config.tracks![0].id);
    expect(title.trackId).not.toBe("V1");
    const edit = { type: "UPDATE_ELEMENT", elementId: "c", patch: { content: "Meadow" } } as const;
    const changed = editorReducer(state, edit);
    expect(changed.config.elements.at(-1)?.name).toBe("Meadow");
    const renamed = editorReducer(changed, { ...edit, patch: { name: "Cut", autoName: false } });
    expect(editorReducer(renamed, { ...edit, patch: { content: "Clouds" } }).config.elements.at(-1)?.name).toBe(
      "Cut"
    );
  });
  it("reuses the source without overwriting or duplicating its identity", () => {
    const config = makeConfig();
    const updated = appendTimelineMedia(
      config,
      [{ id: "new", name: "Forest.mp4", kind: "video", src: "media/forest.mp4", seconds: 3 }],
      0,
      null
    );
    expect(updated.elements.at(-1)).toMatchObject({ name: "Forest.mp4 02", from: 75, src: "media/forest.mp4" });
  });
});

describe("inspector transactions", () => {
  const batch = {
    type: "UPDATE_TRANSFORMS",
    atFrame: 10,
    changes: [
      { id: "a", patch: { x: 24 } },
      { id: "b", patch: { x: 24 } },
    ],
  } as const;
  const action = { ...batch, changes: [...batch.changes] };
  it("does not modify the document on selection, and undoes all selected edits once", () => {
    const initial = createInitialState(makeConfig());
    const first = editorReducer(initial, { type: "SELECT_ELEMENT", elementId: "a" });
    const selected = editorReducer(first, { type: "SELECT_ELEMENT", elementId: "b", additive: true });
    expect(selected.config).toBe(initial.config);
    expect(selected.selectedElementIds).toEqual(["a", "b"]);
    const draft = editorReducer({ ...selected, previewing: true }, action);
    expect(draft.history).toBe(initial.history);
    expect(initial.config.elements[0].x).toBe(0);
    const changed = editorReducer(selected, action);
    expect(changed.config.elements.map((e) => e.x)).toEqual([24, 24]);
    expect(changed.config.elements[1]).toMatchObject({ subtitleStyleOverride: { x: 24 } });
    const undo = editorReducer(changed, { type: "UNDO" });
    expect(undo.config).toEqual(initial.config);
    expect(editorReducer(undo, { type: "REDO" }).config).toEqual(changed.config);
    expect(editorReducer(selected, { type: "SELECT_AUDIO_TRACK", trackId: "s" }).selectedElementIds).toBeUndefined();
  });
  it("rejects stale and locked batch edits atomically", () => {
    const initial = createInitialState(makeConfig());
    const locked = editorReducer(initial, { type: "UPDATE_TRACK", trackId: "V1", patch: { locked: true } });
    expect(editorReducer(locked, action)).toBe(locked);
    expect(editorReducer(initial, { ...action, changes: [...action.changes, { id: "gone", patch: { x: 3 } }] })).toBe(
      initial
    );
  });
  it("applies an edit to the latest externally supplied document", () => {
    const old = createInitialState(makeConfig());
    const fresh = makeConfig();
    fresh.name = "External revision";
    fresh.elements[1].y = 70;
    let writes = 0;
    const commands = createSavedConfigVideoCommands({
      getConfig: () => fresh,
      onConfigChange: (next) => {
        writes++;
        expect(next.name).toBe("External revision");
        expect(next.elements[1]).toMatchObject({ x: 24, y: 70 });
      },
      undo: () => {},
      redo: () => {},
    });
    commands.apply(action, old);
    expect(writes).toBe(1);
  });
});

describe("duplicate from the timeline", () => {
  it("uses the next free interval and respects the lane lock", () => {
    const config = makeConfig();
    const original = config.elements[0];
    config.elements.push({ ...original, id: "c", from: 75, duration: 30 }, { ...original, id: "d", from: 180 });
    const initial = createInitialState(config);
    const action = { type: "DUPLICATE_ELEMENT", elementId: "a" } as const;
    const duplicated = editorReducer(initial, action);
    expect(duplicated.config.elements.at(-1)).toMatchObject({ from: 105, duration: 75, trackId: "V1" });
    expect(duplicated.config.elements[2].from).toBe(75);
    const locked = editorReducer(initial, { type: "UPDATE_TRACK", trackId: "V1", patch: { locked: true } });
    expect(editorReducer(locked, action)).toBe(locked);
  });

  it("gives linked audio its own copy and undoes both edits together", () => {
    const initial = editorReducer(createInitialState(makeConfig()), {
      type: "DETACH_VIDEO_AUDIO",
      elementId: "a",
      audioId: "original-audio",
    });
    const duplicate = editorReducer(initial, { type: "DUPLICATE_ELEMENT", elementId: "a" });
    const copy = duplicate.config.elements.at(-1)!;
    const tracks = duplicate.config.audioTracks!;
    expect(tracks).toHaveLength(2);
    expect(copy).toMatchObject({ from: 75, linkedAudioId: tracks[1].id });
    expect(tracks[1].id).not.toBe("original-audio");
    expect(tracks[1]).toMatchObject({ from: 75, linkedVideoId: copy.id });
    expect(editorReducer(duplicate, { type: "UNDO" }).config).toEqual(initial.config);
    const removed = editorReducer(duplicate, { type: "DELETE_ELEMENT", elementId: copy.id });
    expect(removed.config.audioTracks).toEqual(initial.config.audioTracks);
  });
});

describe("preview and export visibility", () => {
  it("does not treat a background-only export or a project with a duration as empty", () => {
    const empty = VideoStudioConfigSchema.parse({});
    expect(isEmptyComposition(empty)).toBe(true);
    expect(isEmptyComposition({ ...empty, duration: 60 })).toBe(false);
    expect(isEmptyComposition({ ...empty, backgroundImage: "media/still.png" })).toBe(false);
    expect(isEmptyComposition({ ...empty, background: "#343434" })).toBe(false);
  });
  it("hides the picture without disabling source audio or changing the original clip", () => {
    const state = createInitialState(makeConfig());
    const next = editorReducer(state, { type: "UPDATE_TRACK", trackId: "V1", patch: { hidden: true } });
    const clip = next.config.elements[0];
    const restored = VideoStudioConfigSchema.parse(next.config);
    expect(getVideoElementPresentation(clip, 15, 30, restored)).toMatchObject({
      visible: false,
      opacity: 0,
      overlay: null,
      audioOnly: true,
    });
    expect(hasAudibleSources(restored)).toBe(true);
    expect(getVideoElementPresentation(restored.elements[1], 15, 30, restored).visible).toBe(true);
    const mute = editorReducer(next, { type: "UPDATE_TRACK", trackId: "V1", patch: { muted: true } });
    expect(hasAudibleSources(mute.config)).toBe(false);
    expect(editorReducer(next, { type: "UNDO" }).config).toEqual(state.config);
    expect(getVideoElementPresentation(clip, 15, 30, state.config).visible).toBe(true);
  });
  it("excludes hidden visual layers from export preflight", () => {
    const state = createInitialState(
      VideoStudioConfigSchema.parse({
        elements: [
          {
            id: "html",
            name: "Only in preview",
            src: "media/title.html",
            type: "html",
            trackId: "V1",
            from: 0,
            duration: 50,
          },
        ],
      })
    );
    expect(visibleHtmlLayers(state.config)).toEqual(["Only in preview"]);
    const hidden = editorReducer(state, { type: "UPDATE_TRACK", trackId: "V1", patch: { hidden: true } });
    expect(visibleHtmlLayers(hidden.config)).toEqual([]);
  });
});
