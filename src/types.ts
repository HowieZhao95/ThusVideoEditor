import { z } from "zod";

// ---------------------------------------------------------------------------
// Animation
// ---------------------------------------------------------------------------

export const AnimationTypeSchema = z.enum([
  "fadeIn",
  "fadeOut",
  "slideIn",
  "slideOut",
  "scale",
  "typewriter",
  "none",
]);

export const EasingSchema = z.enum([
  "linear",
  "easeIn",
  "easeOut",
  "easeInOut",
  "spring",
]);

export const AnimationSchema = z.object({
  type: AnimationTypeSchema,
  duration: z.number().min(0).default(30),
  delay: z.number().min(0).default(0),
  easing: EasingSchema.default("spring"),
  direction: z
    .enum(["left", "right", "up", "down"])
    .optional()
    .default("left"),
});

export type Animation = z.infer<typeof AnimationSchema>;

// ---------------------------------------------------------------------------
// Transition (between adjacent clips on the same track)
// ---------------------------------------------------------------------------

export const TransitionTypeSchema = z.enum([
  "none",
  "fade",
  "slide",
  "wipe",
  "flip",
  "clockWipe",
  "iris",
  "irisClose",
  "dipToBlack",
  "dipToWhite",
  "defocus",
  "zoomIn",
  "zoomOut",
  "spin",
  "whip",
  "waterRipple",
  "lightLeak",
  "rgbGlitch",
  "pageTurn",
  "paperTear",
  "inkSpread",
  "occlusion",
]);

export const TransitionDirectionSchema = z.enum([
  "from-left",
  "from-right",
  "from-top",
  "from-bottom",
]);

export const TransitionTimingSchema = z.enum(["spring", "linear"]);

export const TransitionSchema = z.object({
  type: TransitionTypeSchema,
  duration: z.number().min(1).default(15),
  holdDuration: z.number().min(0).optional(),
  direction: TransitionDirectionSchema.optional().default("from-left"),
  timing: TransitionTimingSchema.optional().default("spring"),
});

export type Transition = z.infer<typeof TransitionSchema>;
export type TransitionType = z.infer<typeof TransitionTypeSchema>;

// ---------------------------------------------------------------------------
// Base Element
// ---------------------------------------------------------------------------

function strictlyIncreasing<T>(entries: T[], position: (entry: T) => number) {
  let previous = Number.NEGATIVE_INFINITY;
  for (const entry of entries) {
    const current = position(entry);
    if (current <= previous) return false;
    previous = current;
  }
  return true;
}
const keyframeTrack = (value: z.ZodNumber) =>
  z.array(z.object({ frame: z.number().int(), value })).refine(
    (keys) => strictlyIncreasing(keys, (key) => key.frame),
    "Keyframes must be in strictly increasing frame order",
  );

// Frame zero is the clip's in-point. Trimming can leave authored keys outside the visible range.
export const TransformKeyframesSchema = z.object({
  x: keyframeTrack(z.number().finite()).optional(),
  y: keyframeTrack(z.number().finite()).optional(),
  scale: keyframeTrack(z.number().positive().finite()).optional(),
  opacity: keyframeTrack(z.number().min(0).max(1)).optional(),
});
export type TransformKeyframes = z.infer<typeof TransformKeyframesSchema>;
export type KeyframeChannel = keyof TransformKeyframes;

// Present only on split copies. A user-authored trailing number is part of the name.
const SplitLabelSchema = z.object({ base: z.string(), index: z.number().int().min(2) });

export const BaseElementSchema = z.object({
  autoName: z.boolean().optional(),
  splitLabel: SplitLabelSchema.optional(),
  id: z.string(),
  name: z.string(),
  from: z.number().min(0),
  duration: z.number().min(1),
  trackId: z.string().optional(),
  x: z.number().default(0),
  y: z.number().default(0),
  width: z.number().default(100),
  height: z.number().default(100),
  opacity: z.number().min(0).max(1).default(1),
  keyframes: TransformKeyframesSchema.optional(),
  enter: AnimationSchema.optional(),
  exit: AnimationSchema.optional(),
  transition: TransitionSchema.optional(),
});

// ---------------------------------------------------------------------------
// Element Types
// ---------------------------------------------------------------------------

export const SubtitleStyleSchema = z.object({
  fontFamily: z.string(), fontSize: z.number().positive(), color: z.string(), x: z.number(), y: z.number(),
  strokeColor: z.string(), strokeWidth: z.number().min(0), backgroundColor: z.string(),
});
export type SubtitleStyle = z.infer<typeof SubtitleStyleSchema>;

const NarrationRequestSchema=z.object({id:z.string(),audioId:z.string(),status:z.enum(["pending","ready","interrupted","failed","outdated"]),
  engine:z.enum(["device","cloud"]).optional(),
  text:z.string(),voiceId:z.string(),speed:z.number().min(.5).max(2),taskId:z.string().optional()});
export type NarrationRequest=z.infer<typeof NarrationRequestSchema>;
export const TextElementSchema = BaseElementSchema.extend({
  type: z.literal("text"),
  content: z.string(),
  fontSize: z.number().default(48),
  fontFamily: z.string().default("Inter"),
  fontWeight: z.number().default(700),
  color: z.string().default("#ffffff"),
  textAlign: z.enum(["left", "center", "right"]).default("center"),
  role: z.literal("subtitle").optional(),
  narration:NarrationRequestSchema.optional(),
  subtitleStyleOverride: SubtitleStyleSchema.partial().optional(),
  strokeColor: z.string().optional(),
  strokeWidth: z.number().min(0).optional(),
  backgroundColor: z.string().optional(),
});

export const SourceCropSchema = z.object({
  x: z.number().min(0).max(1), y: z.number().min(0).max(1),
  width: z.number().positive().max(1), height: z.number().positive().max(1),
}).refine((crop) => crop.x + crop.width <= 1 && crop.y + crop.height <= 1);
export type SourceCrop = z.infer<typeof SourceCropSchema>;

export const ClipEffectTypeSchema = z.enum(["blur", "shake", "motionBlur", "glow", "film", "crt", "echo", "chromatic", "rain", "snow", "smoke", "particles", "mosaic", "regionBlur"]);
export const ClipEffectSchema = z.object({
  type: ClipEffectTypeSchema,
  amount: z.number().min(0).max(1),
  region: SourceCropSchema.optional(),
});
export type ClipEffect = z.infer<typeof ClipEffectSchema>;
export const DEFAULT_EFFECT_REGION: SourceCrop = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };

const gradeAdjustment = z.number().min(-100).max(100).default(0);
export const ColorGradeSchema = z.object({
  exposure: z.number().min(-3).max(3).default(0),
  contrast: gradeAdjustment,
  saturation: gradeAdjustment,
  temperature: gradeAdjustment,
  tint: gradeAdjustment,
  highlights: gradeAdjustment,
  shadows: gradeAdjustment,
});
export type ColorGrade = z.infer<typeof ColorGradeSchema>;
export const DEFAULT_COLOR_GRADE: ColorGrade = Object.freeze(ColorGradeSchema.parse({}));

export const SpeedCurveSchema = z.array(z.object({position:z.number().min(0).max(1),rate:z.number().min(0.25).max(4)})).min(2).max(32)
  .refine(points=>points[0]?.position===0 && points.at(-1)?.position===1 && strictlyIncreasing(points, (point) => point.position));
export const RetimeSourceSchema = z.object({
  src:z.string().min(1), startSeconds:z.number().nonnegative(),endSeconds:z.number().positive(),
  outputSeconds:z.number().positive(),reverse:z.boolean(),points:SpeedCurveSchema,loop:z.boolean(),
}).refine(source=>source.endSeconds>source.startSeconds);
export type SpeedCurve = z.infer<typeof SpeedCurveSchema>;
export type RetimeSource = z.infer<typeof RetimeSourceSchema>;
export const StabilizationSchema=z.object({
  strength:z.number().min(0).max(1),margin:z.number().min(0).max(.22),
  periodSeconds:z.number().positive().optional(),
  path:z.array(z.tuple([z.number().nonnegative(),z.number().min(-.22).max(.22),z.number().min(-.22).max(.22)])).min(2)
    .refine(samples=>strictlyIncreasing(samples, (sample) => sample[0])),
});
export type Stabilization=z.infer<typeof StabilizationSchema>;

export const ImageElementSchema = BaseElementSchema.extend({
  type: z.literal("image"),
  src: z.string(),
  coverSrc: z.string().optional(),
  sourceCrop: SourceCropSchema.optional(),
  effects: z.array(ClipEffectSchema).optional(),
  colorGrade: ColorGradeSchema.optional(),
  objectFit: z.enum(["cover", "contain", "fill"]).default("cover"),
});

export const VideoElementSchema = BaseElementSchema.extend({
  type: z.literal("video"),
  src: z.string(),
  coverSrc: z.string().optional(),
  sourceCrop: SourceCropSchema.optional(),
  effects: z.array(ClipEffectSchema).optional(),
  colorGrade: ColorGradeSchema.optional(),
  retimeSource: RetimeSourceSchema.optional(),
  stabilization: StabilizationSchema.optional(),
  camera:z.object({groupId:z.string(),angleId:z.string()}).optional(),
  linkedAudioId: z.string().optional(),
  audioLinked: z.boolean().optional(),
  trimStart: z.number().min(0).default(0),
  trimEnd: z.number().optional(),
  preservePitch: z.boolean().optional(),
  playbackRate: z.number().min(0.25).max(4).default(1),
  volume: z.number().min(0).max(1).default(1),
  objectFit: z.enum(["cover", "contain", "fill"]).default("cover"),
  loop: z.boolean().default(false),
});

export const ShapeElementSchema = BaseElementSchema.extend({
  type: z.literal("shape"),
  shape: z.enum(["rectangle", "circle", "line"]),
  fill: z.string().default("#6366f1"),
  stroke: z.string().optional(),
  strokeWidth: z.number().default(0),
  borderRadius: z.number().default(0),
});

export const HtmlElementSchema = BaseElementSchema.extend({
  type: z.literal("html"),
  src: z.string(),
});

/** A registered React component rendered directly in the compositor.
 *  componentId must exist in componentRegistry.
 *  props are passed verbatim to the component alongside frame/durationInFrames/fps. */
export const ComponentElementSchema = BaseElementSchema.extend({
  type: z.literal("component"),
  componentId: z.string(),
  props: z.record(z.string(), z.unknown()).default({}),
});

export const ElementSchema = z.discriminatedUnion("type", [
  TextElementSchema,
  ImageElementSchema,
  VideoElementSchema,
  ShapeElementSchema,
  HtmlElementSchema,
  ComponentElementSchema,
]);

export type TextElement = z.infer<typeof TextElementSchema>;
export type ImageElement = z.infer<typeof ImageElementSchema>;
export type VideoElement = z.infer<typeof VideoElementSchema>;
export type ShapeElement = z.infer<typeof ShapeElementSchema>;
export type HtmlElement = z.infer<typeof HtmlElementSchema>;
export type ComponentElement = z.infer<typeof ComponentElementSchema>;
export type Element = z.infer<typeof ElementSchema>;

// ---------------------------------------------------------------------------
// Audio Track
// ---------------------------------------------------------------------------

const AudioOriginSchema=z.object({
  src:z.string().min(1),trimStartSeconds:z.number().nonnegative(),rate:z.number().positive(),loop:z.boolean(),preservePitch:z.boolean(),retimeSource:RetimeSourceSchema.optional(),
});
export type AudioOrigin=z.infer<typeof AudioOriginSchema>;
const AudioTreatmentSchema=z.object({
  mode:z.enum(["denoise","vocals","background","both"]),origin:AudioOriginSchema,amount:z.number().min(0).max(1).optional(),
  vocals:z.string().optional(),background:z.string().optional(),siblingId:z.string().optional(),
});
export const AudioTrackSchema = z.object({
  id: z.string(),
  retimeSource: RetimeSourceSchema.optional(),
  audioTreatment:AudioTreatmentSchema.optional(),
  linkedVideoId: z.string().optional(),
  name: z.string().default("Audio"),
  splitLabel: SplitLabelSchema.optional(),
  src: z.string(),
  from: z.number().min(0).default(0),
  duration: z.number().min(1),
  trackId: z.string().optional(),
  trimStart: z.number().min(0).default(0),
  trimEnd: z.number().optional(),
  volume: z.number().min(0).max(10 ** (12 / 20)).default(1),
  envelopeOffset: z.number().optional(),
  envelopeDuration: z.number().min(1).optional(),
  fadeIn: z.number().min(0).default(0),
  fadeOut: z.number().min(0).default(0),
  loop: z.boolean().optional(),
  preservePitch: z.boolean().optional(),
  playbackRate: z.number().min(0.25).max(4).default(1),
});

export type AudioTrack = z.infer<typeof AudioTrackSchema>;

// ---------------------------------------------------------------------------
// Track (timeline lane)
// ---------------------------------------------------------------------------

export const TrackSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(["video", "audio"]),
  locked: z.boolean().default(false),
  muted: z.boolean().default(false),
  /** Visibility affects the picture only. Sound is controlled independently. */
  hidden: z.boolean().optional(),
});

export type Track = z.infer<typeof TrackSchema>;

// ---------------------------------------------------------------------------
// Shape-level video meta (persisted in shape.meta.video)
//
// SINGLE SOURCE OF TRUTH for everything the timeline/panel can edit on an
// element that is not derivable from the tldraw shape itself. The canvas
// remains authoritative for appearance (position, size, text styling, fills);
// this meta is authoritative for timing, animations, and media playback.
// ---------------------------------------------------------------------------

export const ShapeVideoMetaSchema = z.object({
  from: z.number().min(0).optional(),
  duration: z.number().min(1).optional(),
  trackId: z.string().optional(),
  name: z.string().optional(),
  enter: AnimationSchema.optional(),
  exit: AnimationSchema.optional(),
  transition: TransitionSchema.optional(),
  // Media playback (video elements)
  objectFit: z.enum(["cover", "contain", "fill"]).optional(),
  volume: z.number().min(0).max(1).optional(),
  playbackRate: z.number().min(0.25).max(4).optional(),
  loop: z.boolean().optional(),
  trimStart: z.number().min(0).optional(),
  trimEnd: z.number().optional(),
});

export type ShapeVideoMeta = z.infer<typeof ShapeVideoMetaSchema>;

// ---------------------------------------------------------------------------
// Frame-level video settings (persisted in frame.meta.videoSettings)
// ---------------------------------------------------------------------------

export const FrameVideoSettingsSchema = z.object({
  background: z.string().optional(),
  backgroundImage: z.string().optional(),
  fps: z.number().optional(),
  /** User-set total duration in frames (extends the timeline beyond content). */
  duration: z.number().optional(),
  resolution: z.string().optional(),
  aspectRatio: z.string().optional(),
  playbackRate: z.number().optional(),
  tracks: z.array(TrackSchema).optional(),
  /** Audio clips have no canvas shape — they persist at the frame level. */
  audioTracks: z.array(AudioTrackSchema).optional(),
});

export type FrameVideoSettings = z.infer<typeof FrameVideoSettingsSchema>;

export const DEFAULT_TRACKS: Track[] = [
  { id: "V1", name: "V1", type: "video", locked: false, muted: false },
  { id: "V2", name: "V2", type: "video", locked: false, muted: false },
  { id: "A1", name: "A1", type: "audio", locked: false, muted: false },
];

// ---------------------------------------------------------------------------
// Group (canvas group → single timeline clip)
// ---------------------------------------------------------------------------

export const GroupInfoSchema = z.object({
  id: z.string(),
  name: z.string(),
  splitLabel: SplitLabelSchema.optional(),
  childIds: z.array(z.string()),
  from: z.number().min(0),
  duration: z.number().min(1),
  trackId: z.string().optional(),
  enter: AnimationSchema.optional(),
  exit: AnimationSchema.optional(),
  transition: TransitionSchema.optional(),
});

export type GroupInfo = z.infer<typeof GroupInfoSchema>;

export const GROUP_CLIP_COLOR = "#8b5cf6";

export function buildElementToGroupMap(
  groups?: GroupInfo[],
): Map<string, GroupInfo> {
  const m = new Map<string, GroupInfo>();
  for (const g of groups ?? []) {
    for (const id of g.childIds) {
      m.set(id, g);
    }
  }
  return m;
}

// ---------------------------------------------------------------------------
// VideoStudioConfig (top-level)
// ---------------------------------------------------------------------------

export const VideoMarkerSchema = z.discriminatedUnion("kind", [
  z.object({ id: z.string().min(1), name: z.string(), kind: z.literal("project"), frame: z.number().min(0) }),
  z.object({ id: z.string().min(1), name: z.string(), kind: z.literal("clip"), clipId: z.string().min(1), sourceFrame: z.number().min(0) }),
]);
export type VideoMarker = z.infer<typeof VideoMarkerSchema>;

export const MultiCameraGroupSchema=z.object({id:z.string(),name:z.string(),fps:z.number().positive(),masterId:z.string(),
  angles:z.array(z.object({clip:VideoElementSchema,offsetSeconds:z.number().finite()})).min(2)});
export type MultiCameraGroup=z.infer<typeof MultiCameraGroupSchema>;
export const VideoStudioConfigSchema = z.object({
  /** Explicit project name. Absence keeps the name derived from the composition. */
  name: z.string().optional(),
  width: z.number().default(1280),
  height: z.number().default(720),
  /** Resolution tier ("1K"|"2K"|"4K") — short-edge preset; drives width/height with aspectRatio. */
  resolution: z.string().optional(),
  /** Aspect ratio preset ("16:9"|"9:16"|"4:3"|"2.3:1") — drives width/height with resolution. */
  aspectRatio: z.string().optional(),
  fps: z.number().default(30),
  duration: z.number().min(1).optional(),
  background: z.string().default("#0a0a0a"),
  /** Optional background image URL (overrides the background color when set). */
  backgroundImage: z.string().optional(),
  playbackRate: z.number().min(0.25).max(4).default(1),
  elements: z.array(ElementSchema).default([]),
  groups: z.array(GroupInfoSchema).optional(),
  multicamGroups:z.array(MultiCameraGroupSchema).optional(),
  audioTracks: z.array(AudioTrackSchema).optional(),
  tracks: z.array(TrackSchema).optional(),
  markers: z.array(VideoMarkerSchema).optional(),
  subtitleStyle: SubtitleStyleSchema.optional(),
});

export type VideoStudioConfig = z.infer<typeof VideoStudioConfigSchema>;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** A blank workspace has no playable duration. The encoder has a separate minimum. */
export function isEmptyComposition(config: VideoStudioConfig): boolean {
  return !config.elements.length && !config.audioTracks?.length && !config.duration &&
    !config.backgroundImage && config.background === "#0a0a0a";
}

export function calculateTotalFrames(
  config: VideoStudioConfig,
  minimumFrames = 30
): number {
  let maxFrame = 0;
  for (const el of config.elements) {
    maxFrame = Math.max(maxFrame, el.from + el.duration);
  }
  for (const at of config.audioTracks ?? []) {
    maxFrame = Math.max(maxFrame, at.from + at.duration);
  }
  // User-set duration extends the video, but content is never cut off.
  return Math.max(config.duration ?? 0, maxFrame, minimumFrames);
}

// ---------------------------------------------------------------------------
// Clip utilities (shared by elements and audio tracks)
// ---------------------------------------------------------------------------

export interface ClipLike {
  id: string;
  trackId?: string;
  from: number;
  duration: number;
}

/** Check if placing a clip at [from, from+duration) on trackId would overlap any existing clip */
export function hasOverlap(
  clips: ClipLike[],
  trackId: string,
  clipId: string,
  from: number,
  duration: number,
): boolean {
  const end = from + duration;
  for (const c of clips) {
    if (c.trackId !== trackId || c.id === clipId) continue;
    const cEnd = c.from + c.duration;
    if (from < cEnd && end > c.from) return true;
  }
  return false;
}

/** Get snap points (edges of other clips on the same track + playhead) */
export function getSnapPoints(
  clips: ClipLike[],
  trackId: string,
  excludeId: string,
  playheadFrame: number,
): number[] {
  const points: number[] = [0, playheadFrame];
  for (const c of clips) {
    if (c.trackId !== trackId || c.id === excludeId) continue;
    points.push(c.from, c.from + c.duration);
  }
  return points;
}

/** Snap a frame value to the nearest snap point within threshold */
export function snapToPoint(
  frame: number,
  snapPoints: number[],
  threshold = 3,
): number {
  let closest = frame;
  let minDist = threshold + 1;
  for (const p of snapPoints) {
    const dist = Math.abs(frame - p);
    if (dist < minDist) {
      minDist = dist;
      closest = p;
    }
  }
  return closest;
}

// ---------------------------------------------------------------------------
// Element type colors (for editor UI)
// ---------------------------------------------------------------------------

export const ELEMENT_TYPE_COLORS: Record<Element["type"], string> = {
  text: "#3b82f6",
  image: "#10b981",
  video: "#f472b6",
  shape: "#f59e0b",
  html: "#8b5cf6",
  component: "#06b6d4", // cyan — distinct from other types
};

export const AUDIO_TRACK_COLOR = "#79d2bb";

export const TRACK_HEIGHT = 64;
export const RULER_HEIGHT = 32;
