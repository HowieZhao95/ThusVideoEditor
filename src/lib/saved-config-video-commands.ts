import {
  createInitialState,
  type EditorAction,
  editorReducer,
} from "../hooks/useEditorState";
import type { VideoStudioConfig } from "../types";
import type { VideoEditorCommands } from "../commands";

/** Each action reduces the current document, including Agent writes since the last render. */
export function createSavedConfigVideoCommands({
  getConfig,
  onConfigChange,
  undo,
  redo,
  canUndo,
  canRedo,
}: {
  getConfig: () => VideoStudioConfig;
  onConfigChange: (next: VideoStudioConfig, action: EditorAction) => void;
  undo: () => void;
  redo: () => void;
  canUndo?: () => boolean;
  canRedo?: () => boolean;
}): VideoEditorCommands {
  return {
    presentation: "composition",
    canUndo: canUndo ?? (() => true),
    canRedo: canRedo ?? (() => true),
    apply(action, state) {
      if (action.type === "UNDO") {
        undo();
        return;
      }
      if (action.type === "REDO") {
        redo();
        return;
      }
      const config = getConfig();
      const current = { ...(state ?? createInitialState(config)), config };
      const next = editorReducer(current, action);
      if (next.config !== config) {
        onConfigChange(next.config, action);
      }
      return next;
    },
  };
}
