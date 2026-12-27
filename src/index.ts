export { VideoEditor } from "./VideoEditor";
export type { VideoEditorProps, PreviewPlaybackState } from "./VideoEditor";
export { VideoEditorLite } from "./VideoEditorLite";
export type { VideoEditorLiteProps } from "./VideoEditorLite";
export { VideoPreviewRenderer } from "./VideoPreviewRenderer";
export type { OverlayRenderParams } from "./VideoPreviewRenderer";
export { CanvasInteractionOverlay } from "./CanvasInteractionOverlay";
export { componentRegistry } from "./componentRegistry";
export type { ComponentProps } from "./componentRegistry";
export {
  EditorProvider,
  useEditorState,
  useEditorDispatch,
  useSelectedElement,
} from "./hooks/useEditorState";
export { useTimeline } from "./hooks/useTimeline";
export {
  VideoStudioConfigSchema,
  AnimationSchema,
  TransitionSchema,
  TransitionTypeSchema,
  TransitionDirectionSchema,
  TransitionTimingSchema,
  AudioTrackSchema,
  TrackSchema,
  ElementSchema,
  TextElementSchema,
  ImageElementSchema,
  VideoElementSchema,
  ColorGradeSchema,
  DEFAULT_COLOR_GRADE,
  ShapeElementSchema,
  calculateTotalFrames,
  hasOverlap,
  getSnapPoints,
  snapToPoint,
  DEFAULT_TRACKS,
  ELEMENT_TYPE_COLORS,
  AUDIO_TRACK_COLOR,
  TRACK_HEIGHT,
  RULER_HEIGHT,
} from "./types";
export type {
  VideoStudioConfig,
  Animation,
  Transition,
  TransitionType,
  AudioTrack,
  Track,
  ClipLike,
  Element,
  TextElement,
  ImageElement,
  VideoElement,
  ColorGrade,
  ShapeElement,
  ComponentElement,
} from "./types";

export { EditorExtensionsContext, type EditorExtensions } from "./extensions";
export { SoundAssetReaderContext, type SoundAssetReader, type SoundItem } from "./sound-assets";
export { EditorTranslationContext, createTranslator } from "./i18n";
export { configureMediaEnvironment, type MediaEnvironment } from "./media-environment";
export { createSavedConfigVideoCommands } from "./lib/saved-config-video-commands";
export { Parameter, type ParameterProps } from "./ui/parameter";
export type { ProjectFile } from "./MediaBin";
