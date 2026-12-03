import type { EditorAction, EditorState } from "./hooks/useEditorState";

export interface VideoEditorCommands {
  apply: (action: EditorAction, state?: EditorState) => EditorState | void;
  /** Composition documents own appearance as well as timing. */
  presentation?: "composition";
  canUndo?: () => boolean;
  canRedo?: () => boolean;
}
