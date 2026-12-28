"use client";

import { useState, useEffect, useRef, createContext, useContext } from "react";
import {
  Upload,
  ArrowLeft,
  Crop,
  Scan,
  Replace,
  Film,
  Image,
  Type,
  Layers,
  Music2,
  Settings2,
  Lock,
  Shapes,
} from "lucide-react";
import { useScopedI18n } from "./i18n";
import { useEditorState, useIsCanvasBacked, useSelectedElement, useSelectedGroup } from "./hooks/useEditorState";

import { sourceVideoDuration, releaseSourceFrameReader } from "./lib/source-frame-seek";
import { SubtitleStyleControls } from "./subtitle-style-controls";
import { pictureHidden } from "./lib/video-element-presentation";
import { resolveSubtitleElement } from "./lib/subtitle-style";
import { SourceCutComparison } from "./source-cut-comparison";
import { SourceCropControls } from "./source-crop-controls";
import { VideoAudioControls } from "./video-audio-controls";
import { SoundLibrary } from "./sound-library";
import { SoundAssetReaderContext } from "./sound-assets";
import { AnimationPresets } from "./AnimationPresets";
import { KeyframeControls, MotionPresetControls } from "./keyframe-controls";
import { ClipEffectControls } from "./clip-effect-controls";
import { ColorGradeControls } from "./color-grade-controls";
import { ClipTimeControls } from "./clip-time-controls";
import { getPlaybackClockFrame } from "./hooks/usePlaybackClock";
import { SpeedCurveControls } from "./speed-curve-controls";
import { StabilizationControls } from "./stabilization-controls";
import { AudioSourceField } from "./audio-source-field";
import { LoudnessControl } from "./loudness-control";
import { componentRegistry } from "./componentRegistry";
import {
  VIDEO_RESOLUTIONS,
  VIDEO_ASPECT_RATIOS,
  VIDEO_FPS_OPTIONS,
  computeVideoDimensions,
  dimensionsForAspect,
  deriveVideoResolution,
  deriveVideoAspectRatio,
  type VideoResolution,
  type VideoAspectRatio,
} from "./lib/video-resolution";
import { decibelsToGain, gainToDecibels } from "./lib/track-audio";
import {
  useEditorExtensions,
  SpeechCutControls,
  AudioTreatmentControls,
  NarrationControls,
  RecognizedCaptionsControl,
} from "./extensions";

import { Parameter } from "./ui/parameter";
import { GestureContext } from "./ui/gesture";
import { ColorInput } from "./ui/color-input";
import { formatTimecode } from "./Timecode";
import { InlineName } from "./ui/inline-name";
import { layerName, sourceName, uniqueName } from "./lib/editor-names";
import { useVideoEditorI18n } from "./useVideoEditorI18n";
import {
  calculateTotalFrames,
  isEmptyComposition,
  type Element,
  type Animation,
  type GroupInfo,
  type AudioTrack,
  type VideoElement,
} from "./types";

import { PropRow, Numeric, Section, SegmentedControl } from "./ui/inspector";
import { Transform } from "./transform-properties";

/** Optional background-image upload handler, provided by PropertiesPanel. */
const BackgroundUploadContext = createContext<((file: File) => Promise<string | null>) | undefined>(undefined);

function ReplaceClipMedia({ accept, replace }: { accept: string; replace: (src: string, name: string) => void }) {
  const upload = useContext(BackgroundUploadContext);
  const label = useScopedI18n("assetLibrary.ui")("replaceAsset");
  const failure = useScopedI18n("assets")("uploadFailed");
  const [status, setStatus] = useState<"idle" | "uploading" | "error">("idle");
  const sequence = useRef(0);
  useEffect(
    () => () => {
      sequence.current++;
    },
    []
  );
  if (!upload) return null;
  return (
    <div className="tve-replace">
      <label title={label} className="tve-icon cursor-pointer focus-within:ring-1 focus-within:ring-ring">
        <Replace aria-hidden="true" />
        <input
          className="sr-only"
          type="file"
          accept={accept}
          aria-label={label}
          disabled={status === "uploading"}
          onChange={async (event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (!file) return;
            const token = ++sequence.current;
            setStatus("uploading");
            try {
              const src = await upload(file);
              if (token !== sequence.current) return;
              if (src) replace(src, file.name);
              setStatus(src ? "idle" : "error");
            } catch {
              if (token === sequence.current) setStatus("error");
            }
          }}
        />
      </label>
      {status === "error" && (
        <p role="alert" className="text-xs text-destructive">
          {failure}
        </p>
      )}
    </div>
  );
}

function GlobalProperties({ showLibrary }: { showLibrary: boolean }) {
  const { state, dispatch } = useEditorState();
  const { backgrounds = [] } = useEditorExtensions();
  const soundLibrary = useContext(SoundAssetReaderContext);
  const { config } = state;
  const t = useScopedI18n("editor");
  const onUploadBackground = useContext(BackgroundUploadContext);
  const [uploadFailed, setUploadFailed] = useState(false);

  const resolution =
    VIDEO_RESOLUTIONS.find((v) => v === config.resolution) ?? deriveVideoResolution(config.width, config.height);
  const aspect =
    VIDEO_ASPECT_RATIOS.find((v) => v === config.aspectRatio) ?? deriveVideoAspectRatio(config.width, config.height);

  const fps = config.fps || 24;
  const total = isEmptyComposition(config) ? 0 : calculateTotalFrames(config);
  const preset = computeVideoDimensions(resolution, aspect);
  const exactResolution = config.width === preset.width && config.height === preset.height;
  return (
    <>
      <Section title={t("timeline.canvas")}>
        <PropRow label={t("timeline.canvasAspect")}>
          <SegmentedControl
            options={VIDEO_ASPECT_RATIOS.map((value) => ({ value, label: value }))}
            value={aspect}
            onChange={(v) => {
              const aspectRatio = v as VideoAspectRatio;
              dispatch({
                type: "RESIZE_CANVAS",
                aspectRatio,
                resolution: exactResolution ? resolution : config.resolution,
                ...dimensionsForAspect(config.width, config.height, aspectRatio),
              });
            }}
          />
        </PropRow>
        <PropRow label={t("timeline.resolution")}>
          <SegmentedControl
            options={VIDEO_RESOLUTIONS.map((value) => ({ value, label: value }))}
            value={exactResolution ? resolution : ""}
            onChange={(v) =>
              dispatch({
                type: "RESIZE_CANVAS",
                resolution: v,
                aspectRatio: aspect,
                ...computeVideoDimensions(v as VideoResolution, aspect),
                scaleContent: true,
              })
            }
          />
        </PropRow>
        <PropRow label={t("timeline.canvasSize")}>
          {config.width} × {config.height} px
        </PropRow>
        <PropRow label={t("timeline.fps")}>
          <SegmentedControl
            options={VIDEO_FPS_OPTIONS.map((f) => ({ value: String(f), label: f + " fps" }))}
            value={String(fps)}
            onChange={(v) => dispatch({ type: "SET_FPS", fps: Number(v) })}
          />
        </PropRow>
      </Section>
      <Section title={t("timeline.background")}>
        <PropRow label={t("timeline.canvasColor")}>
          <ColorInput
            label={t("timeline.canvasColor")}
            value={config.background}
            onChange={(background) => dispatch({ type: "UPDATE_GLOBAL", patch: { background } })}
          />
        </PropRow>
        <PropRow label={t("timeline.canvasImage")}>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              title={t("timeline.backgroundNone")}
              onClick={() => dispatch({ type: "UPDATE_GLOBAL", patch: { backgroundImage: "" } })}
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md border bg-muted text-[11px] text-muted-foreground dark:bg-white/[0.04] dark:text-white/40 ${
                config.backgroundImage ? "border-border" : "border-primary ring-1 ring-primary/30"
              }`}
            >
              ✕
            </button>
            {backgrounds.map((p) => (
              <button
                key={p.slug}
                type="button"
                title={p.label}
                onClick={() => dispatch({ type: "UPDATE_GLOBAL", patch: { backgroundImage: p.url } })}
                style={{
                  backgroundImage: `url(${p.url})`,
                  backgroundSize: "cover",
                  backgroundPosition: "center",
                }}
                className={`h-9 w-9 shrink-0 rounded-md border transition-all ${
                  config.backgroundImage === p.url
                    ? "border-primary ring-1 ring-primary/30"
                    : "border-border hover:border-input dark:hover:border-white/[0.25]"
                }`}
              />
            ))}
            {onUploadBackground && (
              <label
                title={t("timeline.backgroundUpload")}
                className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-md border border-dashed border-input text-muted-foreground transition-colors hover:border-primary hover:text-primary dark:border-white/[0.15] dark:text-white/40"
              >
                <Upload className="h-4 w-4" />
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (!file) return;
                    setUploadFailed(false);
                    try {
                      const url = await onUploadBackground(file);
                      if (url) {
                        dispatch({ type: "UPDATE_GLOBAL", patch: { backgroundImage: url } });
                      } else {
                        setUploadFailed(true);
                      }
                    } catch {
                      setUploadFailed(true);
                    }
                  }}
                />
              </label>
            )}
          </div>
        </PropRow>
        {uploadFailed && (
          <p className="px-3 pb-2 text-xs text-destructive" role="alert">
            {t("timeline.backgroundUploadFailed")}
          </p>
        )}
      </Section>
      <Section title={t("timeline.projectInfo")}>
        <PropRow label={t("timeline.clipDuration")}>
          {formatTimecode(total, fps)}
          <span className="ml-auto text-muted-foreground">
            {total} {t("timeline.unitFrame")}
          </span>
        </PropRow>
        <PropRow label={t("timeline.projectLayers")}>
          {config.elements.length + (config.audioTracks?.length ?? 0)}
        </PropRow>
        {soundLibrary?.source === "project" && (
          <PropRow label={t("timeline.saveLocation")}>{t("timeline.browserStorage")}</PropRow>
        )}
      </Section>
      {showLibrary && (
        <SoundLibrary
          library={soundLibrary}
          upload={onUploadBackground}
          dispatch={dispatch}
          frame={state.currentFrame}
          getFrame={() => (state.isPlaying ? getPlaybackClockFrame() : state.currentFrame)}
          isPlaying={state.isPlaying}
          fps={fps}
        />
      )}
    </>
  );
}

function ElementAnimation({ element, update }: { element: Element; update: Edit }) {
  const canvas = useIsCanvasBacked();
  const t = useVideoEditorI18n();
  const [view, setView] = useState("inOutMotion");
  const nav = useRef<HTMLDivElement>(null);
  const show = (next: string) => {
    nav.current?.closest(".tve-inspector-body")?.scrollTo({ top: 0 });
    setView(next);
  };
  return (
    <>
      {!canvas && (
        <div ref={nav} className="tve-block tve-anim-nav">
          <SegmentedControl
            options={["inOutMotion", "motionStyles", "keyframes"].map((value) => ({ value, label: t(value) }))}
            value={view}
            onChange={show}
          />
        </div>
      )}
      {canvas || view === "inOutMotion" ? (
        <AnimationProperties target={element} onChange={update} />
      ) : view === "motionStyles" ? (
        <MotionPresetControls element={element} onApply={() => show("keyframes")} />
      ) : (
        <KeyframeControls element={element} />
      )}
    </>
  );
}

function AnimationProperties({
  target,
  onChange,
}: {
  target: { enter?: Animation; exit?: Animation; duration: number };
  onChange: (patch: { enter?: Animation; exit?: Animation }) => void;
}) {
  const t = useVideoEditorI18n();
  const {
    state: {
      config: { fps },
    },
  } = useEditorState();
  return (
    <>
      {(["enter", "exit"] as const).map((mode) => {
        const anim = target[mode];
        const update = (value: Animation) => onChange({ [mode]: value });
        return (
          <Section key={mode} title={t(mode + "Animation")}>
            <AnimationPresets
              mode={mode}
              selected={anim}
              onSelect={(value) => update({ ...value, duration: Math.min(value.duration, target.duration) })}
            />
            {anim && anim.type !== "none" && (
              <>
                <PropRow label={t("duration")}>
                  <Parameter
                    fps={fps}
                    label={t(mode + "Duration")}
                    min={1}
                    max={target.duration}
                    value={anim.duration}
                    onChange={(duration) => update({ ...anim, duration })}
                  />
                </PropRow>
                {(anim.type === "slideIn" || anim.type === "slideOut") && (
                  <PropRow label={t("direction")}>
                    <select
                      aria-label={t(mode + "Direction")}
                      value={anim.direction ?? "left"}
                      className="w-full"
                      onChange={(event) =>
                        update({ ...anim, direction: event.target.value as Animation["direction"] })
                      }
                    >
                      {(["left", "right", "up", "down"] as const).map((direction) => (
                        <option key={direction} value={direction}>
                          {t("animation" + direction[0].toUpperCase() + direction.slice(1))}
                        </option>
                      ))}
                    </select>
                  </PropRow>
                )}
                <PropRow label={t("easing")}>
                  <select
                    aria-label={t(mode + "Easing")}
                    value={anim.easing}
                    className="w-full"
                    onChange={(event) => update({ ...anim, easing: event.target.value as Animation["easing"] })}
                  >
                    {Object.entries({
                      linear: "easingLinear",
                      easeIn: "easingIn",
                      easeOut: "easingOut",
                      spring: "easingSpring",
                    }).map(([value, key]) => (
                      <option key={value} value={value}>
                        {t(key)}
                      </option>
                    ))}
                  </select>
                </PropRow>
              </>
            )}
          </Section>
        );
      })}
    </>
  );
}

type Edit = (patch: Partial<Element>) => void;

function Timing({
  clip,
  update,
}: {
  clip: Element | AudioTrack | GroupInfo;
  update: (p: { from?: number; duration?: number }) => void;
}) {
  const t = useVideoEditorI18n();
  const {
    state: { config },
  } = useEditorState();
  const { fps } = config;
  const max = Math.max(calculateTotalFrames(config), fps * 10);
  const canvas = useIsCanvasBacked();
  const video = "type" in clip && clip.type === "video" && !canvas ? clip : undefined;
  return (
    <Section
      title={t(video ? "sourceTiming" : "timing")}
      collapsed
      hint={(clip.duration / fps).toFixed(2) + " " + t("unitSecond")}
    >
      <Numeric
        label={t("startTime")}
        fps={fps}
        value={clip.from}
        min={0}
        max={max}
        soft
        onChange={(from) => update({ from })}
      />
      {video ? (
        <SourceTiming clip={video} />
      ) : (
        <Numeric
          label={t("clipDuration")}
          fps={fps}
          value={clip.duration}
          min={1}
          max={max}
          soft
          onChange={(duration) => update({ duration })}
        />
      )}
    </Section>
  );
}

function SourceTiming({ clip }: { clip: VideoElement }) {
  const {
    state: { config, previewing },
    dispatch,
  } = useEditorState();
  const { fps } = config;
  const t = useVideoEditorI18n();
  const [length, setLength] = useState<number>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const video = document.createElement("video");
    let active = true;
    setLength(undefined);
    setFailed(false);
    sourceVideoDuration(video, clip.src)
      .then((seconds) => {
        if (active && Number.isFinite(seconds)) setLength(seconds * fps);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      releaseSourceFrameReader(video);
    };
  }, [clip.src, fps]);
  const { trimStart, playbackRate: rate } = clip;
  const end = trimStart + clip.duration * rate;
  // Use the committed source window as the reference while dragging. Repeated
  // frame rounding at fractional playback speeds must not move the far edge.
  const reference = useRef(end);
  useEffect(() => {
    if (!previewing) reference.current = end;
  }, [previewing, end]);
  const next = config.elements
    .filter((e) => e.id !== clip.id && (e.trackId ?? "V1") === (clip.trackId ?? "V1") && e.from > clip.from)
    .reduce((first, e) => Math.min(first, e.from - clip.from), Infinity);
  const limit = length ?? reference.current;
  const maximum = Math.min(next, Math.floor((limit - trimStart) / rate));
  const trim = (a: number, duration: number) =>
    dispatch({
      type: "TRIM_ELEMENT",
      elementId: clip.id,
      from: clip.from,
      trimStart: a,
      duration: Math.max(1, Math.floor(duration + 1e-7)),
      sourceDurationFrames: limit,
    });
  return (
    <>
      <Numeric
        label={t("clipDuration")}
        fps={fps}
        value={clip.duration}
        min={1}
        max={Math.max(1, maximum)}
        onChange={(v) => trim(trimStart, v)}
      />
      <Numeric
        label={t("sourceIn")}
        min={Math.max(0, Math.ceil(reference.current - next * rate))}
        max={Math.floor(reference.current - rate)}
        fps={fps}
        value={trimStart}
        onChange={(v) => trim(v, (reference.current - v) / rate)}
      />
      <Numeric
        label={t("sourceOut")}
        min={Math.ceil(trimStart + rate)}
        max={Math.floor(Math.min(limit, trimStart + next * rate))}
        fps={fps}
        value={end}
        onChange={(v) => trim(trimStart, (v - trimStart) / rate)}
      />
      {failed && <p className="tve-note">{t("sourceMetadataUnavailable")}</p>}
      <SourceCutComparison />
    </>
  );
}

function TextContent({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useVideoEditorI18n();
  const gesture = useContext(GestureContext);
  const owner = useRef(Symbol()).current;
  const original = useRef(value);
  useEffect(() => () => gesture?.end(owner, false), [gesture, owner]);
  return (
    <textarea
      className="tve-text"
      rows={3}
      aria-label={t("contentLabel")}
      value={value}
      onFocus={() => {
        original.current = value;
      }}
      onChange={(e) => {
        const next = e.currentTarget.value;
        if (gesture) gesture.preview(owner, () => onChange(next));
        else onChange(next);
      }}
      onBlur={() => gesture?.end(owner, value !== original.current)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") {
          e.preventDefault();
          gesture?.end(owner, false);
          e.currentTarget.blur();
        }
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.blur();
      }}
    />
  );
}

function Appearance({ element, update }: { element: Element; update: Edit }) {
  const t = useVideoEditorI18n();
  const {
    state: { config },
  } = useEditorState();
  if (element.type === "shape")
    return (
      <Section title={t("sectionShape")}>
        <PropRow label={t("type")}>
          <SegmentedControl
            options={["rectangle", "circle", "line"].map((value) => ({ value, label: t(value) }))}
            value={element.shape}
            onChange={(shape) => update({ shape: shape as typeof element.shape })}
          />
        </PropRow>
        <PropRow label={t("fill")}>
          <ColorInput label={t("fill")} value={element.fill} onChange={(fill) => update({ fill })} />
        </PropRow>
        {element.shape === "rectangle" && (
          <Numeric
            label={t("radius")}
            min={0}
            max={Math.ceil(Math.min(element.width, element.height) / 2)}
            value={element.borderRadius}
            unit="px"
            onChange={(borderRadius) => update({ borderRadius })}
          />
        )}
      </Section>
    );
  if (element.type === "component")
    return (
      <PropRow label={t("sectionComponent")}>
        <select
          className="w-full"
          value={element.componentId}
          onChange={(e) => update({ componentId: e.target.value })}
        >
          {Object.keys(componentRegistry).map((id) => (
            <option key={id}>{id}</option>
          ))}
        </select>
      </PropRow>
    );
  if (element.type !== "text") return null;
  return (
    <>
      <Section title={t("sectionText")}>
        <TextContent value={element.content} onChange={(content) => update({ content })} />
        <div className="tve-buttons">
          {(["heading", "subheading", "corner"] as const).map((id, i) => (
            <button
              key={id}
              type="button"
              onClick={() =>
                update({
                  fontWeight: [700, 500, 500][i],
                  fontSize: Math.round(config.height * [0.12, 0.08, 0.05][i]),
                  textAlign: i === 2 ? "left" : "center",
                })
              }
            >
              {t(id)}
            </button>
          ))}
        </div>
        <PropRow label={t("fontFamily")}>
          <select
            className="w-full"
            aria-label={t("fontFamily")}
            value={element.fontFamily}
            onChange={(e) => update({ fontFamily: e.target.value })}
          >
            {Array.from(new Set([element.fontFamily, "Inter", "Arial", "serif", "sans-serif", "monospace"])).map(
              (font) => (
                <option key={font}>{font}</option>
              )
            )}
          </select>
        </PropRow>
        <Numeric
          label={t("size")}
          value={element.fontSize}
          min={8}
          max={200}
          soft
          unit="px"
          onChange={(fontSize) => update({ fontSize })}
        />
        <Numeric
          label={t("weight")}
          value={element.fontWeight}
          min={100}
          max={900}
          step={100}
          onChange={(fontWeight) => update({ fontWeight })}
        />
        <PropRow label={t("color")}>
          <ColorInput label={t("color")} value={element.color} onChange={(color) => update({ color })} />
        </PropRow>
        <PropRow label={t("align")}>
          <SegmentedControl
            value={element.textAlign}
            options={["left", "center", "right"].map((value, i) => ({
              value,
              label: t(["alignLeft", "alignCenter", "alignRight"][i]),
            }))}
            onChange={(textAlign) => update({ textAlign: textAlign as typeof element.textAlign })}
          />
        </PropRow>
        <Numeric
          label={t("outline")}
          value={element.strokeWidth ?? 0}
          unit="px"
          min={0}
          max={20}
          step={0.5}
          soft
          onChange={(strokeWidth) =>
            update({ strokeWidth, ...(strokeWidth && !element.strokeColor ? { strokeColor: "#000000" } : {}) })
          }
        />
        {!!element.strokeWidth && (
          <PropRow label={t("outlineColor")}>
            <ColorInput
              label={t("outlineColor")}
              value={element.strokeColor ?? "#000000"}
              onChange={(strokeColor) => update({ strokeColor })}
            />
          </PropRow>
        )}
        {element.role === "subtitle" && (
          <PropRow label={t("subtitleBackground")}>
            <ColorInput
              allowClear
              label={t("subtitleBackground")}
              value={element.backgroundColor ?? "transparent"}
              onChange={(backgroundColor) => update({ backgroundColor })}
            />
          </PropRow>
        )}
      </Section>
      <SubtitleStyleControls element={element} />
      <NarrationControls line={element} />
    </>
  );
}

function AudioProperties({ track }: { track: AudioTrack }) {
  const {
    state: { config },
    dispatch,
  } = useEditorState();
  const { fps } = config;
  const t = useVideoEditorI18n();
  const upload = useContext(BackgroundUploadContext);
  const update = (patch: Partial<AudioTrack>) => dispatch({ type: "UPDATE_AUDIO_TRACK", trackId: track.id, patch });
  const setGain = (v: number) => update({ volume: v === -60 ? 0 : decibelsToGain(v) });
  return (
    <>
      <SpeechCutControls clip={track} />
      <Section title={t("sound")}>
        <div className="tve-buttons">
          {["originalGain", "voiceGain", "musicGain"].map((id, i) => (
            <button key={id} type="button" onClick={() => setGain([0, -3, -18][i])}>
              {t(id)}
            </button>
          ))}
        </div>
        <Numeric
          label={t("volume")}
          min={-60}
          max={12}
          step={1}
          silence
          unit="dB"
          decimals={1}
          value={track.volume === 0 ? -60 : Math.max(-59, +gainToDecibels(track.volume).toFixed(1))}
          onChange={setGain}
        />
        {track.volume > 1 && (
          <p className="text-xs text-amber-300" role="status">
            {t("audioOverload")}
          </p>
        )}
        {(["fadeIn", "fadeOut"] as const).map((id) => (
          <Numeric
            key={id}
            label={t(id + "Label")}
            min={0}
            max={track.duration}
            value={track[id]}
            fps={fps}
            onChange={(v) => update({ [id]: v })}
          />
        ))}
        <Rate clip={track} update={update} />
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={track.preservePitch ?? false}
            onChange={(e) => update({ preservePitch: e.target.checked })}
          />
          {t("preservePitch")}
        </label>
      </Section>
      <Timing clip={track} update={update} />
      <LoudnessControl clip={track} />
      <AudioTreatmentControls clip={track} />
      <RecognizedCaptionsControl clip={track} />
      <Section title={t("audioSource")} collapsed>
        <AudioSourceField
          src={track.src}
          linked={!!track.linkedVideoId}
          upload={upload}
          onChange={(src) => update({ src })}
        />
      </Section>
    </>
  );
}

function Rate({
  clip,
  update,
}: {
  clip: VideoElement | AudioTrack;
  update: (p: { playbackRate: number; duration: number }) => void;
}) {
  const t = useVideoEditorI18n();
  // Keep the original source span throughout a drag. Rounding each intermediate duration would accumulate drift.
  const span = useRef(clip.duration * clip.playbackRate);
  const {
    state: { previewing },
  } = useEditorState();
  useEffect(() => {
    if (!previewing) span.current = clip.duration * clip.playbackRate;
  }, [previewing, clip.duration, clip.playbackRate]);
  const set = (v: number) => update({ playbackRate: v, duration: Math.max(1, Math.round(span.current / v)) });
  return (
    <Numeric label={t("speed")} min={0.25} max={4} step={0.05} unit="×" value={clip.playbackRate} onChange={set} />
  );
}

function MediaProperties({
  element,
  onStabilize,
  update,
}: {
  element: Extract<Element, { type: "image" | "video" }>;
  update: Edit;
  onStabilize: () => void;
}) {
  const t = useVideoEditorI18n();
  const canvas = useIsCanvasBacked();
  const { state, dispatch } = useEditorState();
  return (
    <>
      <div className="tve-block">
        <PropRow label={t("fitMode")}>
          <SegmentedControl
            options={["cover", "contain", "fill"].map((value, i) => ({
              value,
              label: t(["fitCover", "fitContain", "fitFill"][i]),
            }))}
            value={element.objectFit}
            onChange={(objectFit) => update({ objectFit: objectFit as typeof element.objectFit })}
          />
        </PropRow>
        {!canvas && (
          <div className="tve-buttons">
            <button
              type="button"
              disabled={pictureHidden(element, state.config)}
              onClick={() => dispatch({ type: "SET_CROP_EDITING", elementId: element.id })}
            >
              <Crop />
              {t("cropLabel")}
            </button>
            {element.type === "video" && (
              <button type="button" onClick={onStabilize}>
                <Scan />
                {t("stabilizeLabel")}
              </button>
            )}
          </div>
        )}
      </div>
      <Timing clip={element} update={update} />
    </>
  );
}

function VideoSound({ element, update }: { element: VideoElement; update: Edit }) {
  const t = useScopedI18n("editor");
  const { state, dispatch } = useEditorState();
  const canvas = useIsCanvasBacked();
  const clip = state.config.audioTracks?.find((a) => a.id === element.linkedAudioId) ?? element;
  return (
    <>
      {!canvas && <SpeechCutControls clip={element.audioLinked === false ? element : clip} />}
      <Section title={t("timeline.sound")}>
        <Numeric
          label={t("timeline.volume")}
          min={0}
          max={100}
          value={+(element.volume * 100).toFixed(1)}
          unit="%"
          disabled={!!element.linkedAudioId}
          onChange={(v) => update({ volume: v / 100 })}
        />
        <VideoAudioControls element={element} dispatch={dispatch} t={t} />
        {element.linkedAudioId && (
          <button
            className="tve-link"
            type="button"
            onClick={() => dispatch({ type: "SELECT_AUDIO_TRACK", trackId: element.linkedAudioId! })}
          >
            {t("timeline.openAudio")}
          </button>
        )}
      </Section>
      <LoudnessControl clip={clip} />
      {!canvas && <AudioTreatmentControls clip={clip} />}
      <RecognizedCaptionsControl clip={clip} />
    </>
  );
}

function Inspector({ collapseButton, showLibrary }: { collapseButton?: React.ReactNode; showLibrary: boolean }) {
  const { state, dispatch } = useEditorState();
  const { config } = state;
  const t = useVideoEditorI18n();
  const canvas = useIsCanvasBacked();
  const group = useSelectedGroup();
  const audio = config.audioTracks?.find((a) => a.id === state.selectedAudioTrackId);
  const raw = useSelectedElement();
  const el = raw ? resolveSubtitleElement(raw, config.subtitleStyle) : null;
  const many =
    state.selectedElementIds?.length && state.selectedElementIds.length > 1
      ? config.elements
          .filter((e) => state.selectedElementIds!.includes(e.id))
          .map((e) => resolveSubtitleElement(e, config.subtitleStyle))
      : [];
  const multi = many.length > 1;
  const target = group ?? audio ?? el;
  const video = el?.type === "video";
  const media = video || el?.type === "image";
  const text = el?.type === "text" && !canvas;
  const tabs =
    multi || !target || audio
      ? []
      : group
        ? ["basic", "animation"]
        : [
            ...(text ? ["textStyle"] : []),
            "picture",
            ...(media && !canvas ? ["gradeTab"] : []),
            ...(video ? ["sound", "retime"] : []),
            "animation",
            ...(media && !canvas ? ["fx"] : []),
          ];
  const [selected, setTab] = useState(tabs[0]);
  const [stabilizing, setStabilizing] = useState(false);
  const cropping = media && state.cropEditingId === el.id;
  const tab = tabs.includes(selected) ? selected : tabs[0];
  const locked = config.tracks?.some(
    (lane) => lane.locked && (multi ? many.some((e) => e.trackId === lane.id) : target?.trackId === lane.id)
  );
  const Icon =
    multi || group
      ? Layers
      : audio
        ? Music2
        : video
          ? Film
          : text
            ? Type
            : el?.type === "image"
              ? Image
              : el
                ? Shapes
                : Settings2;
  const update: Edit = (patch) => {
    if (!el) return;
    dispatch({
      type: "UPDATE_ELEMENT",
      elementId: el.id,
      patch,
      ...(el.keyframes && state.currentFrame >= el.from && state.currentFrame < el.from + el.duration
        ? { atFrame: state.currentFrame }
        : {}),
    });
  };
  const editGroup = (patch: Partial<GroupInfo>) =>
    group && dispatch({ type: "UPDATE_GROUP", groupId: group.id, patch });
  const rename = (name: string) => {
    if (group) {
      const member = config.elements.find((e) => group.childIds.includes(e.id));
      const suggested = member ? member.name + " · " + t("group") : t("group");
      editGroup({
        name:
          name ||
          uniqueName(
            suggested,
            (config.groups ?? []).filter((g) => g.id !== group.id).map((g) => g.name)
          ),
      });
    } else if (audio)
      dispatch({
        type: "UPDATE_AUDIO_TRACK",
        trackId: audio.id,
        patch: { name: name || sourceName(audio.src) || t("audioTrack") },
      });
    else if (el)
      update({
        name:
          name ||
          uniqueName(
            layerName(el, el.type === "shape" ? t(el.shape) : t("element")),
            config.elements.filter((e) => e.id !== el.id).map((e) => e.name)
          ),
        autoName: !name,
      });
  };
  return (
    <aside className="tve-inspector" aria-label={t("inspector")}>
      <div className="tve-inspector-head">
        <Icon size={17} />
        {multi ? (
          <strong>{t("multiSelection", { count: many.length })}</strong>
        ) : target && !locked ? (
          <InlineName value={target.name} onChange={rename} />
        ) : (
          <strong className="tve-truncate">{target?.name || t("projectSettings")}</strong>
        )}
        <div className="ml-auto flex">
          {!locked && !multi && !group && !canvas && media && (
            <ReplaceClipMedia
              key={el.src}
              accept={el.type + "/*"}
              replace={(src, name) =>
                update({
                  src,
                  coverSrc: undefined,
                  ...(el.autoName
                    ? {
                        name: uniqueName(
                          name,
                          config.elements.filter((e) => e.id !== el.id).map((e) => e.name)
                        ),
                      }
                    : {}),
                })
              }
            />
          )}
          {audio && !locked && !audio.linkedVideoId && (
            <ReplaceClipMedia
              key={audio.src}
              accept="audio/*"
              replace={(src) => dispatch({ type: "UPDATE_AUDIO_TRACK", trackId: audio.id, patch: { src } })}
            />
          )}
          {target && (
            <button
              className="tve-icon"
              type="button"
              title={t("projectSettings")}
              onClick={() => dispatch({ type: "SELECT_ELEMENT", elementId: null })}
            >
              <Settings2 />
            </button>
          )}
          {collapseButton}
        </div>
      </div>
      {!!tabs.length && (
        <div className="tve-tabbar">
          {tabs.map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={tab === id}
              onClick={() => {
                if (state.cropEditingId) dispatch({ type: "SET_CROP_EDITING", elementId: null });
                setStabilizing(false);
                setTab(id);
              }}
            >
              {t(id)}
            </button>
          ))}
        </div>
      )}
      <div key={cropping ? "crop" : stabilizing ? "stabilize" : tab} className="tve-inspector-body">
        {locked && (
          <p className="tve-note">
            <Lock size={14} />
            {t("lockedEdit")}
          </p>
        )}
        <fieldset disabled={!!locked}>
          {multi ? (
            <>
              <p className="tve-note">{t("batchInfo")}</p>
              <Transform items={many} update={update} />
            </>
          ) : group ? (
            tab === "animation" ? (
              <AnimationProperties target={group} onChange={editGroup} />
            ) : (
              <>
                <PropRow label={t("childCount")}>{group.childIds.length}</PropRow>
                <Timing clip={group} update={editGroup} />
                <div className="tve-block tve-buttons">
                  <button type="button" onClick={() => dispatch({ type: "UNGROUP", groupId: group.id })}>
                    {t("ungroup")}
                  </button>
                </div>
              </>
            )
          ) : audio ? (
            <AudioProperties track={audio} />
          ) : !el ? (
            <GlobalProperties showLibrary={showLibrary} />
          ) : (
            <>
              {tab === "textStyle" && <Appearance element={el} update={update} />}
              {tab === "picture" &&
                (cropping ? (
                  <SourceCropControls element={el} />
                ) : stabilizing && video ? (
                  <div className="tve-block">
                    <div className="tve-detail-head">
                      <button
                        type="button"
                        className="tve-icon"
                        title={t("returnPicture")}
                        onClick={() => setStabilizing(false)}
                      >
                        <ArrowLeft />
                      </button>
                      {t("stabilizeLabel")}
                    </div>
                    <StabilizationControls element={el} />
                  </div>
                ) : (
                  <>
                    {(!canvas || el.type === "component") && !text && <Appearance element={el} update={update} />}
                    <Transform items={[el]} update={update} />
                    {media && (
                      <MediaProperties element={el} update={update} onStabilize={() => setStabilizing(true)} />
                    )}
                  </>
                ))}
              {!media && (tab === "textStyle" || tab === "picture") && <Timing clip={el} update={update} />}
              {media && tab === "gradeTab" && (
                <ColorGradeControls key={el.id} clip={el} onChange={(colorGrade) => update({ colorGrade })} />
              )}
              {video && tab === "sound" && <VideoSound element={el} update={update} />}
              {video && tab === "retime" && (
                <>
                  <Section title={t("constantSpeed")}>
                    <Rate clip={el} update={update} />
                    <div className="tve-buttons">
                      {[0.5, 1, 1.5, 2, 4].map((v) => (
                        <button
                          type="button"
                          key={v}
                          aria-pressed={el.playbackRate === v}
                          onClick={() =>
                            update({
                              playbackRate: v,
                              duration: Math.max(1, Math.round((el.duration * el.playbackRate) / v)),
                            })
                          }
                        >
                          {v}×
                        </button>
                      ))}
                    </div>
                  </Section>
                  {!canvas && (
                    <>
                      <ClipTimeControls element={el} />
                      <SpeedCurveControls element={el} />
                    </>
                  )}
                </>
              )}
              {media && tab === "fx" && <ClipEffectControls clip={el} />}
              {tab === "animation" && <ElementAnimation element={el} update={update} />}
            </>
          )}
        </fieldset>
      </div>
    </aside>
  );
}

export function PropertiesPanel({
  collapseButton,
  onUploadBackground,
  showLibrary = true,
}: {
  collapseButton?: React.ReactNode;
  onUploadBackground?: (file: File) => Promise<string | null>;
  showLibrary?: boolean;
}) {
  const { state } = useEditorState();
  const key = JSON.stringify([
    state.selectedGroupId,
    state.selectedAudioTrackId,
    state.selectedElementId,
    state.selectedElementIds,
  ]);
  return (
    <BackgroundUploadContext.Provider value={onUploadBackground}>
      <Inspector key={key} collapseButton={collapseButton} showLibrary={showLibrary} />
    </BackgroundUploadContext.Provider>
  );
}
