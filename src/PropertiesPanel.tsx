"use client";

import { useState, useEffect, useRef, createContext, useContext } from "react";
import { ChevronRight, Maximize, RotateCcw, Upload } from "lucide-react";
import { useScopedI18n as _useScopedI18n } from "./i18n";
import { useEditorState, useIsCanvasBacked, useSelectedElement, useSelectedGroup } from "./hooks/useEditorState";

const useScopedI18n = _useScopedI18n as (scope: string) => (key: string, params?: Record<string, unknown>) => string;
import { sourceVideoDuration, releaseSourceFrameReader } from "./lib/source-frame-seek";
import { SubtitleStyleControls } from "./subtitle-style-controls";
import { resolveSubtitleElement } from "./lib/subtitle-style";
import { SourceCutComparison } from "./source-cut-comparison";
import { SourceCropControls } from "./source-crop-controls";
import { VideoAudioControls } from "./video-audio-controls";
import { SoundLibrary } from "./sound-library";
import { SoundAssetReaderContext } from "./sound-assets";
import { AnimationPresets } from "./AnimationPresets";
import { KeyframeControls, MotionPresetControls } from "./keyframe-controls";
import { ClipEffectControls } from "./clip-effect-controls";
import { ClipTimeControls } from "./clip-time-controls";
import { getPlaybackClockFrame } from "./hooks/usePlaybackClock";
import { SpeedCurveControls } from "./speed-curve-controls";
import { StabilizationControls } from "./stabilization-controls";
import { SpeechCutControls } from "./extensions";
import { AudioTreatmentControls } from "./extensions";
import { AudioSourceField } from "./audio-source-field";
import { NarrationControls } from "./extensions";
import { LoudnessControl } from "./loudness-control";
import { RecognizedCaptionsControl } from "./extensions";
import { animatedRect, valueAtFrame } from "./lib/transform-keyframes";
import { type Element, type Animation, type GroupInfo } from "./types";
import { componentRegistry } from "./componentRegistry";
import {
  VIDEO_RESOLUTIONS,
  VIDEO_ASPECT_RATIOS,
  VIDEO_FPS_OPTIONS,
  computeVideoDimensions,
  deriveVideoResolution,
  deriveVideoAspectRatio,
  type VideoResolution,
  type VideoAspectRatio,
} from "./lib/video-resolution";
import { decibelsToGain, gainToDecibels } from "./lib/track-audio";
import { useEditorExtensions } from "./extensions";

// ---------------------------------------------------------------------------
// Property row helper
// ---------------------------------------------------------------------------

function PropRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2 px-3 py-1.5">
      <span className="w-16 shrink-0 text-xs text-muted-foreground text-right">
        {label}
      </span>
      <div className="flex-1">{children}</div>
    </div>
  );
}

function NumberInput({
  value,
  onChange,
  min,
  max,
  step = 1,
  ariaLabel,
}: {
  ariaLabel?: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
}) {
  return (
    <input
      type="number"
      aria-label={ariaLabel}
      value={value}
      min={min}
      max={max}
      step={step}
      onChange={(e) => {
        if (e.target.value === "") return;
        const value = Number(e.target.value);
        if (Number.isFinite(value)) onChange(Math.max(min ?? Number.NEGATIVE_INFINITY, Math.min(max ?? Number.POSITIVE_INFINITY, value)));
      }}
      className="h-7 w-full px-2 rounded-md bg-muted border border-border text-sm text-foreground tabular-nums focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 placeholder:text-muted-foreground/50 transition-all duration-150"
    />
  );
}

function ColorInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <input
        type="color"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-7 w-7 rounded-md border border-input cursor-pointer p-0.5"
      />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-7 flex-1 px-2 rounded-md bg-muted border border-border text-xs text-foreground font-mono focus-visible:border-ring transition-all duration-150"
      />
    </div>
  );
}

function SegmentedControl({
  options,
  value,
  onChange,
}: {
  options: { value: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex gap-1 rounded-md bg-muted p-0.5 dark:bg-white/[0.04]">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`h-6 flex-1 rounded text-[11px] font-medium tabular-nums transition-colors ${
              active
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground px-3 pt-4 pb-2">
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Global properties (no element selected)
// ---------------------------------------------------------------------------

/** Optional background-image upload handler, provided by PropertiesPanel. */
const BackgroundUploadContext = createContext<
  ((file: File) => Promise<string | null>) | undefined
>(undefined);

function ReplaceClipMedia({ accept, replace }: { accept: string; replace: (src: string) => void }) {
  const upload = useContext(BackgroundUploadContext);
  const label = useScopedI18n("assetLibrary.ui")("replaceAsset");
  const failure = useScopedI18n("assets")("uploadFailed");
  const [status, setStatus] = useState<"idle" | "uploading" | "error">("idle");
  const sequence = useRef(0);
  useEffect(() => () => { sequence.current++; }, []);
  if (!upload) return null;
  return (
    <div className="px-3 py-1">
      <label className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-1 text-xs hover:bg-muted focus-within:ring-1 focus-within:ring-ring">
        <Upload className="size-3" aria-hidden="true" />
        {label}
        <input
          className="sr-only" type="file" accept={accept} aria-label={label}
          disabled={status === "uploading"}
          onChange={async event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (!file) return;
            const token = ++sequence.current;
            setStatus("uploading");
            try {
              const src = await upload(file);
              if (token !== sequence.current) return;
              if (src) replace(src);
              setStatus(src ? "idle" : "error");
            } catch {
              if (token === sequence.current) setStatus("error");
            }
          }}
        />
      </label>
      {status === "error" && <p role="alert" className="text-xs text-destructive">{failure}</p>}
    </div>
  );
}

function GlobalProperties() {
  const { state, dispatch } = useEditorState();
  const { backgrounds = [] } = useEditorExtensions();
  const soundLibrary = useContext(SoundAssetReaderContext);
  const { config } = state;
  const t = useScopedI18n("editor");
  const onUploadBackground = useContext(BackgroundUploadContext);
  const [uploadFailed, setUploadFailed] = useState(false);

  const resolution = (config.resolution as VideoResolution) ?? deriveVideoResolution(config.width, config.height);
  const aspect = (config.aspectRatio as VideoAspectRatio) ?? deriveVideoAspectRatio(config.width, config.height);

  // Resolution + aspect drive width/height (short-edge convention).
  // Resolution change scales the composition (same look, more pixels);
  // aspect-ratio change only reshapes the frame (content is not scaled).
  const applyDims = (res: VideoResolution, ar: VideoAspectRatio, scaleContent: boolean) => {
    const { width, height } = computeVideoDimensions(res, ar);
    dispatch({ type: "RESIZE_CANVAS", width, height, resolution: res, aspectRatio: ar, scaleContent });
  };

  const fps = config.fps || 24;

  return (
    <>
      <SectionTitle>{t("timeline.global")}</SectionTitle>
      <PropRow label={t("timeline.resolution")}>
        <SegmentedControl
          options={VIDEO_RESOLUTIONS.map((r) => ({ value: r, label: r }))}
          value={resolution}
          onChange={(v) => applyDims(v as VideoResolution, aspect, true)}
        />
      </PropRow>
      <PropRow label={t("timeline.aspectRatio")}>
        <SegmentedControl
          options={VIDEO_ASPECT_RATIOS.map((a) => ({ value: a, label: a }))}
          value={aspect}
          onChange={(v) => applyDims(resolution, v as VideoAspectRatio, false)}
        />
      </PropRow>
      <PropRow label={t("timeline.fps")}>
        <SegmentedControl
          options={VIDEO_FPS_OPTIONS.map((f) => ({ value: String(f), label: String(f) }))}
          value={String(fps)}
          onChange={(v) => dispatch({ type: "SET_FPS", fps: Number(v) })}
        />
      </PropRow>
      <PropRow label={t("timeline.background")}>
        <ColorInput
          value={config.background}
          onChange={(v) => dispatch({ type: "UPDATE_GLOBAL", patch: { background: v } })}
        />
      </PropRow>
      {/* Background image: Apple wallpaper presets + upload (overrides the color) */}
      <div className="flex flex-wrap gap-1.5 px-3 pb-2 pl-[72px]">
        <button
          type="button"
          title={t("timeline.backgroundNone")}
          onClick={() => dispatch({ type: "UPDATE_GLOBAL", patch: { backgroundImage: "" } })}
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md border bg-muted text-[11px] text-muted-foreground dark:bg-white/[0.04] dark:text-white/40 ${
            config.backgroundImage
              ? "border-border"
              : "border-primary ring-1 ring-primary/30"
          }`}
        >
          ✕
        </button>
        {backgrounds.map((p) => (
          <button
            key={p.slug}
            type="button"
            title={p.label}
            onClick={() =>
              dispatch({ type: "UPDATE_GLOBAL", patch: { backgroundImage: p.url } })
            }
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
      {uploadFailed && <p className="px-3 pb-2 text-xs text-destructive" role="alert">{t("timeline.backgroundUploadFailed")}</p>}
      <SoundLibrary
        library={soundLibrary}
        upload={onUploadBackground}
        dispatch={dispatch}
        frame={state.currentFrame}
        getFrame={() => state.isPlaying ? getPlaybackClockFrame() : state.currentFrame}
        isPlaying={state.isPlaying}
        fps={fps}
      />
    </>
  );
}

// ---------------------------------------------------------------------------
// Element properties
// ---------------------------------------------------------------------------

type ElementTab = "basic" | "animation" | "effects";

const ElementTabContext = createContext<{ active: ElementTab; setActive: (t: ElementTab) => void }>({
  active: "basic",
  setActive: () => {},
});

/** Renders inline tab buttons — meant to be placed in the header row */
function ElementTabBarSlot({ media }: { media: boolean }) {
  const { active, setActive } = useContext(ElementTabContext);
  const t = useScopedI18n("editor");
  const tabs: { key: ElementTab; label: string }[] = [
    { key: "basic", label: t("timeline.basic") },
    { key: "animation", label: t("timeline.animation") },
  ];
  if (media) tabs.push({ key: "effects", label: t("timeline.clipEffects") });
  return (
    <div className="flex flex-1 h-full">
      {tabs.map((tab) => (
        <button
          key={tab.key}
          type="button"
          onClick={() => setActive(tab.key)}
          className={`flex-1 h-full text-xs font-medium transition-colors ${
            active === tab.key
              ? "text-primary border-b-2 border-primary"
              : "text-muted-foreground hover:text-foreground/90 dark:hover:text-white/60"
          }`}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

function ElementProperties() {
  const { state, dispatch } = useEditorState();
  const selectedElement = useSelectedElement();
  const base = selectedElement ? resolveSubtitleElement(selectedElement, state.config.subtitleStyle) : null;
  const local = state.currentFrame - (base?.from ?? 0);
  const element = base?.keyframes ? { ...base, ...animatedRect(base, local), opacity: valueAtFrame(base, "opacity", local) } : base;
  const [showAdvanced, setShowAdvanced] = useState(false);
  const { active: activeTab } = useContext(ElementTabContext);
  const t = useScopedI18n("editor");
  // Canvas-backed mode: appearance (text styling, shape fills) is edited
  // directly on the canvas — the panel only exposes video-specific props.
  const canvasBacked = useIsCanvasBacked();
  const [sourceDuration, setSourceDuration] = useState<number | null>(null);
  const [sourceError, setSourceError] = useState(false);
  const source = element?.type === "video" ? element.src : undefined;
  useEffect(() => {
    setSourceDuration(null); setSourceError(false);
    if (!source || canvasBacked) return;
    const video = document.createElement("video");
    let active = true;
    sourceVideoDuration(video, source).then((seconds) => { if (active) setSourceDuration(seconds); }).catch(() => { if (active) setSourceError(true); });
    return () => { active = false; releaseSourceFrameReader(video); };
  }, [source, canvasBacked]);

  if (!element) return null;

  const update = (patch: Partial<Element>) => {
    dispatch({
      type: "UPDATE_ELEMENT",
      elementId: element.id,
      patch,
      ...(base?.keyframes && local >= 0 && local < element.duration ? { atFrame: state.currentFrame } : {}),
    });
  };

  return (
    <>
      {activeTab === "basic" && (
        <>
          {/* Common properties */}
          <SectionTitle>{t("timeline.element")}</SectionTitle>
          <PropRow label={t("timeline.name")}>
            <input
              type="text"
              value={element.name}
              onChange={(e) => update({ name: e.target.value })}
              className="h-7 w-full px-2 rounded-md bg-muted border border-border text-sm text-foreground focus-visible:border-ring transition-all duration-150"
            />
          </PropRow>
          <PropRow label={t("timeline.opacity")}>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={element.opacity}
              onChange={(e) => update({ opacity: Number(e.target.value) })}
              className="w-full h-1 accent-primary"
            />
          </PropRow>

          {!canvasBacked && (element.type === "image" || element.type === "video") && <SourceCropControls key={element.id} element={element} />}
          {!canvasBacked && element.type === "video" && <SourceCutComparison />}

          {/* Type-specific properties */}
          {element.type === "text" && !canvasBacked && (
            <>
              <SubtitleStyleControls key={element.id} element={element} />
              <NarrationControls key={`narration-${element.id}`} line={element}/>
              <SectionTitle>{t("timeline.sectionText")}</SectionTitle>
              <div className="px-3 py-1.5">
                <textarea
                  value={element.content}
                  onChange={(e) => update({ content: e.target.value })}
                  rows={3}
                  className="w-full px-2 py-1.5 rounded-md bg-muted border border-border text-sm text-foreground resize-none focus-visible:border-ring transition-all duration-150"
                />
              </div>
              <PropRow label={t("timeline.size")}>
                <NumberInput
                  ariaLabel={t("timeline.size")}
                  value={element.fontSize}
                  onChange={(v) => update({ fontSize: v })}
                  min={8}
                  max={200}
                />
              </PropRow>
              <PropRow label={t("timeline.weight")}>
                <NumberInput
                  value={element.fontWeight}
                  onChange={(v) => update({ fontWeight: v })}
                  min={100}
                  max={900}
                  step={100}
                />
              </PropRow>
              <PropRow label={t("timeline.color")}>
                <ColorInput
                  value={element.color}
                  onChange={(v) => update({ color: v })}
                />
              </PropRow>
              <PropRow label={t("timeline.align")}>
                <div className="flex gap-1">
                  {(["left", "center", "right"] as const).map((align) => (
                    <button
                      key={t(`timeline.align${align[0].toUpperCase()}${align.slice(1)}`)}
                      type="button"
                      onClick={() => update({ textAlign: align })}
                      className={`flex-1 h-7 rounded-md text-xs transition-colors ${
                        element.textAlign === align
                          ? "bg-primary/20 text-primary"
                          : "bg-muted text-muted-foreground hover:bg-accent"
                      }`}
                    >
                      {t(`timeline.align${align[0].toUpperCase()}${align.slice(1)}`)}
                    </button>
                  ))}
                </div>
              </PropRow>
            </>
          )}

          {element.type === "image" && (
            <>
              <SectionTitle>{t("timeline.sectionImage")}</SectionTitle>
              {!canvasBacked && <ReplaceClipMedia key={element.id + element.src} accept="image/*" replace={src => update({ src, coverSrc: undefined })} />}
              <PropRow label={t("timeline.fit")}>
                <div className="flex gap-1">
                  {(["cover", "contain", "fill"] as const).map((fit) => (
                    <button
                      key={t(`timeline.fit${fit[0].toUpperCase()}${fit.slice(1)}`)}
                      type="button"
                      onClick={() => update({ objectFit: fit })}
                      className={`flex-1 h-7 rounded-md text-xs transition-colors ${
                        element.objectFit === fit
                          ? "bg-primary/20 text-primary"
                          : "bg-muted text-muted-foreground hover:bg-accent"
                      }`}
                    >
                      {t(`timeline.fit${fit[0].toUpperCase()}${fit.slice(1)}`)}
                    </button>
                  ))}
                </div>
              </PropRow>
              <div className="px-3 pt-1.5 flex gap-1.5">
                <button
                  type="button"
                  onClick={() => update({ x: 0, y: 0, width: state.config.width, height: state.config.height })}
                  className="flex-1 h-7 rounded-md bg-muted border border-border text-xs text-muted-foreground hover:text-foreground dark:hover:text-white/80 hover:bg-accent transition-all flex items-center justify-center gap-1"
                >
                  <Maximize className="h-3 w-3" />
                  {t("timeline.fillFrame")}
                </button>
                <button
                  type="button"
                  onClick={() => dispatch({ type: "RESET_ELEMENT_POSITION", elementId: element.id })}
                  className="flex-1 h-7 rounded-md bg-muted border border-border text-xs text-muted-foreground hover:text-foreground dark:hover:text-white/80 hover:bg-accent transition-all flex items-center justify-center gap-1"
                >
                  <RotateCcw className="h-3 w-3" />
                  {t("timeline.resetWindow")}
                </button>
              </div>
            </>
          )}

          {element.type === "video" && (
            <>
              {!canvasBacked && <>
                <PropRow label={t("timeline.sourceInFrame")}><input aria-label={t("timeline.sourceInFrame")} type="number" min={0} value={element.trimStart} onChange={(event) => { const start = Number(event.target.value); const end = element.trimStart + element.duration * element.playbackRate; dispatch({ type: "TRIM_ELEMENT", elementId: element.id, from: element.from, trimStart: start, duration: Math.floor((end - start) / element.playbackRate), ...(sourceDuration === null ? {} : { sourceDurationFrames: sourceDuration * state.config.fps }) }); }} className="w-full rounded border border-border bg-background px-1" /></PropRow>
                <PropRow label={t("timeline.sourceOutFrame")}><input aria-label={t("timeline.sourceOutFrame")} type="number" min={element.trimStart} max={sourceDuration === null ? element.trimStart + element.duration * element.playbackRate : sourceDuration * state.config.fps} value={element.trimStart + element.duration * element.playbackRate} onChange={(event) => dispatch({ type: "TRIM_ELEMENT", elementId: element.id, from: element.from, trimStart: element.trimStart, duration: Math.floor((Number(event.target.value) - element.trimStart) / element.playbackRate), ...(sourceDuration === null ? {} : { sourceDurationFrames: sourceDuration * state.config.fps }) })} className="w-full rounded border border-border bg-background px-1" /></PropRow>
                {sourceError && <p className="px-3 text-xs text-muted-foreground">{t("timeline.sourceMetadataUnavailable")}</p>}
              </>}
              <SectionTitle>{t("timeline.sectionVideo")}</SectionTitle>
              {!canvasBacked && <ClipTimeControls element={element} />}
              {!canvasBacked && <SpeedCurveControls element={element} />}
              {!canvasBacked && <StabilizationControls element={element} />}
              <PropRow label={t("timeline.speed")}>
                <NumberInput
                  ariaLabel={t("timeline.speed")}
                  value={element.playbackRate}
                  onChange={(v) => update({ playbackRate: v, duration: Math.max(1, Math.round(element.duration * element.playbackRate / v)) })}
                  min={0.25}
                  max={4}
                  step={0.25}
                />
              </PropRow>
              <PropRow label={t("timeline.volume")}>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={element.volume}
                  disabled={Boolean(element.linkedAudioId)}
                  onChange={(e) => update({ volume: Number(e.target.value) })}
                  className="w-full h-1 accent-primary"
                />
              </PropRow>
              <VideoAudioControls element={element} dispatch={dispatch} t={t} />
              <LoudnessControl key={element.id} clip={state.config.audioTracks?.find((audio) => audio.id === element.linkedAudioId) ?? element} />
              {!canvasBacked&&<AudioTreatmentControls clip={state.config.audioTracks?.find(a=>a.id===element.linkedAudioId)??element}/>}
              <RecognizedCaptionsControl clip={state.config.audioTracks?.find((audio) => audio.id === element.linkedAudioId) ?? element} />
              {!canvasBacked&&<SpeechCutControls clip={element.audioLinked!==false?(state.config.audioTracks?.find(a=>a.id===element.linkedAudioId)??element):element}/>}
              <PropRow label={t("timeline.fit")}>
                <div className="flex gap-1">
                  {(["cover", "contain", "fill"] as const).map((fit) => (
                    <button
                      key={t(`timeline.fit${fit[0].toUpperCase()}${fit.slice(1)}`)}
                      type="button"
                      onClick={() => update({ objectFit: fit })}
                      className={`flex-1 h-7 rounded-md text-xs transition-colors ${
                        element.objectFit === fit
                          ? "bg-primary/20 text-primary"
                          : "bg-muted text-muted-foreground hover:bg-accent"
                      }`}
                    >
                      {t(`timeline.fit${fit[0].toUpperCase()}${fit.slice(1)}`)}
                    </button>
                  ))}
                </div>
              </PropRow>
              <div className="px-3 pt-1.5 flex gap-1.5">
                <button
                  type="button"
                  onClick={() => update({ x: 0, y: 0, width: state.config.width, height: state.config.height })}
                  className="flex-1 h-7 rounded-md bg-muted border border-border text-xs text-muted-foreground hover:text-foreground dark:hover:text-white/80 hover:bg-accent transition-all flex items-center justify-center gap-1"
                >
                  <Maximize className="h-3 w-3" />
                  {t("timeline.fillFrame")}
                </button>
                <button
                  type="button"
                  onClick={() => dispatch({ type: "RESET_ELEMENT_POSITION", elementId: element.id })}
                  className="flex-1 h-7 rounded-md bg-muted border border-border text-xs text-muted-foreground hover:text-foreground dark:hover:text-white/80 hover:bg-accent transition-all flex items-center justify-center gap-1"
                >
                  <RotateCcw className="h-3 w-3" />
                  {t("timeline.resetWindow")}
                </button>
              </div>
            </>
          )}

          {element.type === "component" && (
            <>
              <SectionTitle>{t("timeline.sectionComponent")}</SectionTitle>
              <PropRow label="componentId">
                <select
                  value={(element as { componentId: string }).componentId}
                  onChange={(e) => update({ componentId: e.target.value } as Partial<Element>)}
                  className="h-7 w-full px-2 rounded-md bg-muted border border-border text-xs text-foreground focus-visible:border-ring transition-all duration-150"
                >
                  {Object.keys(componentRegistry).map((id) => (
                    <option key={id} value={id}>{id}</option>
                  ))}
                </select>
              </PropRow>
            </>
          )}

          {element.type === "shape" && !canvasBacked && (
            <>
              <SectionTitle>{t("timeline.sectionShape")}</SectionTitle>
              <PropRow label={t("timeline.type")}>
                <div className="flex gap-1">
                  {(["rectangle", "circle"] as const).map((s) => (
                    <button
                      key={t(`timeline.shape${s[0].toUpperCase()}${s.slice(1)}`)}
                      type="button"
                      onClick={() => update({ shape: s })}
                      className={`flex-1 h-7 rounded-md text-xs transition-colors ${
                        element.shape === s
                          ? "bg-primary/20 text-primary"
                          : "bg-muted text-muted-foreground hover:bg-accent"
                      }`}
                    >
                      {t(`timeline.shape${s[0].toUpperCase()}${s.slice(1)}`)}
                    </button>
                  ))}
                </div>
              </PropRow>
              <PropRow label={t("timeline.fill")}>
                <ColorInput
                  value={element.fill}
                  onChange={(v) => update({ fill: v })}
                />
              </PropRow>
              <PropRow label={t("timeline.radius")}>
                <NumberInput
                  value={element.borderRadius}
                  onChange={(v) => update({ borderRadius: v })}
                  min={0}
                />
              </PropRow>
            </>
          )}

          {/* Advanced section */}
          <button
            type="button"
            onClick={() => setShowAdvanced(!showAdvanced)}
            className="flex items-center gap-1.5 px-3 py-2 mx-3 my-1 rounded-md text-xs text-muted-foreground/70 hover:text-muted-foreground dark:hover:text-white/50 hover:bg-accent cursor-pointer transition-all duration-200"
          >
            <ChevronRight
              className={`h-3 w-3 transition-transform duration-200 ${showAdvanced ? "rotate-90" : ""}`}
            />
            {t("timeline.advanced")}
          </button>

          {showAdvanced && (
            <>
              <SectionTitle>{t("timeline.position")}</SectionTitle>
              {(element.type === "video" || element.type === "image") && (() => {
                const original = state._originalRects.get(element.id) ?? element;
                const percentage = original.width > 0 ? Math.round(element.width / original.width * 100) : 100;
                return <PropRow label={t("timeline.scalePercent")}><NumberInput ariaLabel={t("timeline.scalePercent")} value={percentage} min={1} onChange={(value) => update({ width: original.width * value / 100, height: original.height * value / 100 })} /></PropRow>;
              })()}
              <div className="flex gap-1 px-3 py-1">
                <button type="button" className="rounded border border-border px-2 py-1 text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring" onClick={() => update({ x: (state.config.width - element.width) / 2 })}>{t("timeline.centerHorizontal")}</button>
                <button type="button" className="rounded border border-border px-2 py-1 text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring" onClick={() => update({ y: (state.config.height - element.height) / 2 })}>{t("timeline.centerVertical")}</button>
              </div>
              <div className="flex flex-wrap gap-1 px-3 py-1">
                <button type="button" className="rounded border border-border px-2 py-1 text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring" onClick={() => update({ x: 0 })}>{t("timeline.alignLeft")}</button>
                <button type="button" className="rounded border border-border px-2 py-1 text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring" onClick={() => update({ x: state.config.width - element.width })}>{t("timeline.alignRight")}</button>
                <button type="button" className="rounded border border-border px-2 py-1 text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring" onClick={() => update({ y: 0 })}>{t("timeline.alignTop")}</button>
                <button type="button" className="rounded border border-border px-2 py-1 text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring" onClick={() => update({ y: state.config.height - element.height })}>{t("timeline.alignBottom")}</button>
              </div>
              <PropRow label="X">
                <NumberInput
                  value={element.x}
                  onChange={(v) => update({ x: v })}
                />
              </PropRow>
              <PropRow label="Y">
                <NumberInput
                  value={element.y}
                  onChange={(v) => update({ y: v })}
                />
              </PropRow>
              <PropRow label="W">
                <NumberInput
                  value={element.width}
                  onChange={(v) => update({ width: v })}
                />
              </PropRow>
              <PropRow label="H">
                <NumberInput
                  value={element.height}
                  onChange={(v) => update({ height: v })}
                />
              </PropRow>

              <SectionTitle>{t("timeline.timing")}</SectionTitle>
              <PropRow label={t("timeline.start")}>
                <NumberInput
                  value={element.from}
                  onChange={(v) => update({ from: v })}
                  min={0}
                />
              </PropRow>
              <PropRow label={t("timeline.duration")}>
                <NumberInput
                  value={element.duration}
                  onChange={(v) => update({ duration: v })}
                  min={1}
                />
              </PropRow>
            </>
          )}
        </>
      )}

      {activeTab === "effects" && base && (base.type === "image" || base.type === "video") && <ClipEffectControls key={base.id} clip={base} />}
      {activeTab === "animation" && <>
        {!canvasBacked && base && <KeyframeControls element={base} />}
        {!canvasBacked && base && <MotionPresetControls element={base} />}
        <AnimationProperties target={element} onChange={update} />
      </>}

    </>
  );
}

function AnimationProperties({ target, onChange }: {
  target: { enter?: Animation; exit?: Animation; duration: number };
  onChange: (patch: { enter?: Animation; exit?: Animation }) => void;
}) {
  const t = useScopedI18n("editor");
  return (
    <>
      <SectionTitle>{t("timeline.enterAnimation")}</SectionTitle>
      <AnimationPresets
        mode="enter"
        selected={target.enter}
        onSelect={(anim: Animation) => onChange({ enter: { ...anim, duration: Math.min(anim.duration, target.duration) } })}
      />
      {target.enter && target.enter.type !== "none" && (
        <PropRow label={t("timeline.duration")}>
          <NumberInput
            ariaLabel={t("timeline.enterDuration")}
            max={target.duration}
            value={target.enter.duration}
            onChange={(duration) => onChange({ enter: { ...target.enter!, duration } })}
            min={1}
          />
        </PropRow>
      )}
      {target.enter && target.enter.type !== "none" && <AnimationParameters animation={target.enter} mode="enter" onChange={(animation) => onChange({ enter: animation })} />}
      <SectionTitle>{t("timeline.exitAnimation")}</SectionTitle>
      <AnimationPresets
        mode="exit"
        selected={target.exit}
        onSelect={(anim: Animation) => onChange({ exit: { ...anim, duration: Math.min(anim.duration, target.duration) } })}
      />
      {target.exit && target.exit.type !== "none" && (
        <PropRow label={t("timeline.duration")}>
          <NumberInput
            ariaLabel={t("timeline.exitDuration")}
            max={target.duration}
            value={target.exit.duration}
            onChange={(duration) => onChange({ exit: { ...target.exit!, duration } })}
            min={1}
          />
        </PropRow>
      )}
      {target.exit && target.exit.type !== "none" && <AnimationParameters animation={target.exit} mode="exit" onChange={(animation) => onChange({ exit: animation })} />}
    </>
  );
}

function AnimationParameters({ animation, mode, onChange }: { animation: Animation; mode: "enter" | "exit"; onChange: (animation: Animation) => void }) {
  const t = useScopedI18n("editor");
  return <div className="space-y-1 px-3 py-1 text-xs">
    {(animation.type === "slideIn" || animation.type === "slideOut") && <select aria-label={mode === "enter" ? t("timeline.enterDirection") : t("timeline.exitDirection")} value={animation.direction ?? "left"} onChange={(event) => onChange({ ...animation, direction: event.target.value as NonNullable<Animation["direction"]> })} className="w-full rounded border border-border bg-background">{(["left", "right", "up", "down"] as const).map((direction) => <option key={direction} value={direction}>{t({ left: "timeline.animationLeft", right: "timeline.animationRight", up: "timeline.animationUp", down: "timeline.animationDown" }[direction])}</option>)}</select>}
    <select aria-label={mode === "enter" ? t("timeline.enterEasing") : t("timeline.exitEasing")} value={animation.easing} onChange={(event) => onChange({ ...animation, easing: event.target.value as Animation["easing"] })} className="w-full rounded border border-border bg-background">{(["linear", "easeIn", "easeOut", "spring"] as const).map((easing) => <option key={easing} value={easing}>{t({ linear: "timeline.easingLinear", easeIn: "timeline.easingIn", easeOut: "timeline.easingOut", spring: "timeline.easingSpring" }[easing])}</option>)}</select>
  </div>;
}

// ---------------------------------------------------------------------------
// Group properties
// ---------------------------------------------------------------------------

function GroupProperties() {
  const { state, dispatch } = useEditorState();
  const group = useSelectedGroup();
  const { active: activeTab } = useContext(ElementTabContext);
  const t = useScopedI18n("editor");

  if (!group) return <GlobalProperties />;

  const update = (patch: Partial<GroupInfo>) => {
    dispatch({ type: "UPDATE_GROUP", groupId: group.id, patch });
  };

  return (
    <>
      {activeTab === "basic" && (
        <>
          <SectionTitle>{t("timeline.group")}</SectionTitle>
          <PropRow label={t("timeline.name")}>
            <input
              type="text"
              value={group.name}
              onChange={(e) => update({ name: e.target.value })}
              className="h-7 w-full px-2 rounded-md bg-muted border border-border text-sm text-foreground focus-visible:border-ring transition-all duration-150"
            />
          </PropRow>
          <PropRow label={t("timeline.childCount")}>
            <span className="text-sm text-muted-foreground">{group.childIds.length}</span>
          </PropRow>
          <PropRow label={t("timeline.start")}>
            <NumberInput
              value={group.from}
              onChange={(v) => update({ from: v })}
              min={0}
            />
          </PropRow>
          <PropRow label={t("timeline.duration")}>
            <NumberInput
              value={group.duration}
              onChange={(v) => update({ duration: v })}
              min={1}
            />
          </PropRow>
          <div className="px-3 pt-3">
            <button
              type="button"
              onClick={() => dispatch({ type: "UNGROUP", groupId: group.id })}
              className="w-full h-8 rounded-md bg-muted border border-border text-xs text-muted-foreground hover:text-foreground dark:hover:text-white/80 hover:bg-accent transition-all"
            >
              {t("timeline.ungroup")}
            </button>
          </div>
        </>
      )}
      {activeTab === "animation" && <AnimationProperties target={group} onChange={update} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Audio track properties
// ---------------------------------------------------------------------------

function AudioTrackProperties() {
  const { state, dispatch } = useEditorState();
  const upload=useContext(BackgroundUploadContext);
  const t = useScopedI18n("editor");
  const track = (state.config.audioTracks ?? []).find(
    (at) => at.id === state.selectedAudioTrackId,
  );

  if (!track) return <GlobalProperties />;

  const update = (patch: Partial<typeof track>) => {
    dispatch({
      type: "UPDATE_AUDIO_TRACK",
      trackId: track.id,
      patch,
    });
  };

  return (
    <>
      <SectionTitle>{t("timeline.audioTrack")}</SectionTitle>
      <LoudnessControl key={track.id} clip={track} />
      <AudioTreatmentControls clip={track}/>
      <RecognizedCaptionsControl clip={track} />
      <SpeechCutControls clip={track} />
      {!track.linkedVideoId && <ReplaceClipMedia key={track.id + track.src} accept="audio/*" replace={src => update({ src })} />}
      <PropRow label={t("timeline.name")}>
        <input
          type="text"
          value={track.name}
          onChange={(e) => update({ name: e.target.value })}
          className="h-7 w-full px-2 rounded-md bg-muted border border-border text-sm text-foreground focus-visible:border-ring transition-all duration-150"
        />
      </PropRow>
      <PropRow label={t("timeline.url")}>
        <AudioSourceField key={track.id} src={track.src} linked={!!track.linkedVideoId} upload={upload} onChange={src=>update({src})}/>
      </PropRow>
      <PropRow label={t("timeline.volume")}>
        <div>
          <input type="range" min={-60} max={12} step={1}
            aria-label={t("timeline.volume")}
            value={track.volume === 0 ? -60 : Math.max(-59, gainToDecibels(track.volume))}
            onChange={(e) => update({ volume: Number(e.target.value) === -60 ? 0 : decibelsToGain(Number(e.target.value)) })}
            className="w-full h-1 accent-primary" />
          <span className="text-xs text-muted-foreground">{track.volume === 0 ? "−∞" : gainToDecibels(track.volume).toFixed(1)} dB</span>
          {track.volume > 1 && <p className="text-xs text-amber-600" role="status">{t("timeline.audioOverload")}</p>}
        </div>
      </PropRow>
      <PropRow label={t("timeline.fadeIn")}>
        <NumberInput
          value={track.fadeIn}
          onChange={(v) => update({ fadeIn: v })}
          min={0}
        />
      </PropRow>
      <PropRow label={t("timeline.fadeOut")}>
        <NumberInput
          value={track.fadeOut}
          onChange={(v) => update({ fadeOut: v })}
          min={0}
        />
      </PropRow>
      <PropRow label={t("timeline.speed")}>
        <NumberInput
          value={track.playbackRate}
          onChange={(v) => update({ playbackRate: v, duration: Math.max(1, Math.round(track.duration * track.playbackRate / v)) })}
          min={0.25}
          max={4}
          step={0.25}
        />
      </PropRow>
      <label className="flex items-center gap-2 px-3 py-1 text-xs"><input type="checkbox" checked={track.preservePitch ?? false} onChange={(event) => update({ preservePitch: event.target.checked })} />{t("timeline.preservePitch")}</label>
      <PropRow label={t("timeline.start")}>
        <NumberInput
          value={track.from}
          onChange={(v) => update({ from: v })}
          min={0}
        />
      </PropRow>
      <PropRow label={t("timeline.duration")}>
        <NumberInput
          value={track.duration}
          onChange={(v) => update({ duration: v })}
          min={1}
        />
      </PropRow>
    </>
  );
}

// ---------------------------------------------------------------------------
// Main PropertiesPanel
// ---------------------------------------------------------------------------

/** Top-level tabs: Global settings vs the selected object's properties. */
function MainTabBar({
  active, setActive, elementEnabled,
}: {
  active: "global" | "element";
  setActive: (t: "global" | "element") => void;
  elementEnabled: boolean;
}) {
  const t = useScopedI18n("editor");
  const tabs: { key: "global" | "element"; label: string; enabled: boolean }[] = [
    { key: "global", label: t("timeline.global"), enabled: true },
    { key: "element", label: t("timeline.properties"), enabled: elementEnabled },
  ];
  return (
    <div className="flex flex-1 h-full">
      {tabs.map((tab) => (
        <button
          key={tab.key}
          type="button"
          disabled={!tab.enabled}
          onClick={() => setActive(tab.key)}
          className={`flex-1 h-full text-[13px] font-medium transition-colors ${
            !tab.enabled
              ? "text-muted-foreground/40 cursor-not-allowed"
              : active === tab.key
                ? "text-foreground border-b-2 border-primary"
                : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function PropertiesPanel({
  collapseButton,
  onUploadBackground,
}: {
  collapseButton?: React.ReactNode;
  onUploadBackground?: (file: File) => Promise<string | null>;
}) {
  const { state } = useEditorState();
  const hasGroup = !!state.selectedGroupId;
  const hasAudio = !!state.selectedAudioTrackId;
  const hasElement = !hasAudio && !hasGroup && !!state.selectedElementId;
  const hasSelection = hasGroup || hasElement || hasAudio;
  const showSubTabs = hasGroup || hasElement; // basic/animation apply to element & group only

  const [mainTab, setMainTab] = useState<"global" | "element">("global");
  const [activeTab, setActiveTab] = useState<ElementTab>("basic");
  const selection = useSelectedElement();
  const canvasBacked = useIsCanvasBacked();
  const media = hasElement && !canvasBacked && (selection?.type === "image" || selection?.type === "video");

  // Selecting an object jumps to its properties; clearing selection returns to global.
  useEffect(() => {
    setMainTab(hasSelection ? "element" : "global");
  }, [state.selectedElementId, state.selectedGroupId, state.selectedAudioTrackId, hasSelection]);

  return (
    <BackgroundUploadContext.Provider value={onUploadBackground}>
    <ElementTabContext.Provider value={{ active: activeTab === "effects" && !media ? "basic" : activeTab, setActive: setActiveTab }}>
      <div className="h-full flex flex-col bg-card/80 backdrop-blur-xl">
        {/* Header: main tabs (Global / Properties), with Basic/Animation sub-tabs under Properties */}
        <div className="shrink-0 border-b border-border">
          <div className="flex items-center h-9">
            {collapseButton && <div className="shrink-0 px-1">{collapseButton}</div>}
            <MainTabBar active={mainTab} setActive={setMainTab} elementEnabled={hasSelection} />
          </div>
          {mainTab === "element" && showSubTabs && (
            <div className="flex items-center h-8 border-t border-border/60">
              <ElementTabBarSlot media={media} />
            </div>
          )}
        </div>
        {/* Scrollable content */}
        <div className="flex-1 min-h-0 overflow-y-auto">
          {mainTab === "global" ? (
            <GlobalProperties />
          ) : hasGroup ? (
            <GroupProperties />
          ) : hasAudio ? (
            <AudioTrackProperties />
          ) : hasElement ? (
            <ElementProperties />
          ) : (
            <GlobalProperties />
          )}
        </div>
      </div>
    </ElementTabContext.Provider>
    </BackgroundUploadContext.Provider>
  );
}
