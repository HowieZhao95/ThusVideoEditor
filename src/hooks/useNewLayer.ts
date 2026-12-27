"use client";
import { useEditorState } from "./useEditorState";
import { getPlaybackClockFrame } from "./usePlaybackClock";
import { useVideoEditorI18n } from "../useVideoEditorI18n";
import { uniqueName } from "../lib/editor-names";
import { ElementSchema } from "../types";

export function useNewLayer() {
  const { state, dispatch } = useEditorState();
  const t = useVideoEditorI18n();
  return (kind: "heading" | "subheading" | "corner" | "caption" | "rectangle" | "circle" | "line") => {
    const { width, height, fps, elements } = state.config;
    const title = t(kind);
    const shape = kind === "rectangle" || kind === "circle" || kind === "line";
    const size = Math.round(height * (kind === "heading" ? 0.12 : kind === "subheading" ? 0.08 : 0.05));
    const w =
      kind === "circle"
        ? Math.round(height * 0.15)
        : Math.round(width * (shape ? 0.22 : kind === "corner" ? 0.28 : 0.8));
    const h = kind === "line" ? 6 : shape ? Math.round(height * 0.15) : Math.round(size * 1.65);
    const id = crypto.randomUUID();
    const element = ElementSchema.parse({
      id,
      name: uniqueName(
        title,
        elements.map((item) => item.name)
      ),
      autoName: true,
      from: state.isPlaying ? getPlaybackClockFrame() : state.currentFrame,
      duration: Math.round(fps * 3),
      width: w,
      height: h,
      x: kind === "corner" ? Math.round(width * 0.06) : Math.round((width - w) / 2),
      y: Math.round(kind === "caption" ? height * 0.83 : kind === "corner" ? height * 0.08 : (height - h) / 2),
      ...(shape
        ? { type: "shape", shape: kind, fill: "#b5a4ff", borderRadius: 8 }
        : {
            type: "text",
            content: title,
            fontSize: size,
            fontWeight: kind === "heading" ? 700 : 500,
            ...(kind === "caption" ? { role: "subtitle" } : {}),
          }),
    });
    if (state.isPlaying) dispatch({ type: "SET_PLAYING", playing: false });
    dispatch({ type: "ADD_ELEMENT", element, autoTrack: true });
    if (!shape) dispatch({ type: "REQUEST_TEXT_EDIT", elementId: id });
  };
}
