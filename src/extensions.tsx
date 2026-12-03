"use client";

import { createContext, useContext, type ComponentType } from "react";
import type { TextElement } from "./types";
import type { TimedMediaClip } from "./lib/speed-curve";

type ClipControl = ComponentType<{ clip: TimedMediaClip }>;
export interface EditorExtensions {
  backgrounds?: readonly { slug: string; label: string; url: string }[];
  narrationTasks?: ComponentType;
  narration?: ComponentType<{ line: TextElement }>;
  audioTreatment?: ClipControl;
  speechCuts?: ClipControl;
  captions?: ClipControl;
}

export const EditorExtensionsContext = createContext<EditorExtensions>({});
export const useEditorExtensions = () => useContext(EditorExtensionsContext);

export function NarrationTasks() {
  const View = useEditorExtensions().narrationTasks;
  return View ? <View /> : null;
}
export function NarrationControls(props: { line: TextElement }) {
  const View = useEditorExtensions().narration;
  return View ? <View {...props} /> : null;
}
export function AudioTreatmentControls(props: { clip: TimedMediaClip }) {
  const View = useEditorExtensions().audioTreatment;
  return View ? <View {...props} /> : null;
}
export function SpeechCutControls(props: { clip: TimedMediaClip }) {
  const View = useEditorExtensions().speechCuts;
  return View ? <View {...props} /> : null;
}
export function RecognizedCaptionsControl(props: { clip: TimedMediaClip }) {
  const View = useEditorExtensions().captions;
  return View ? <View {...props} /> : null;
}
