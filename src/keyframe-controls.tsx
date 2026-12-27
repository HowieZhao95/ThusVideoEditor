"use client";
import { Parameter } from "./ui/parameter";

import { formatTimecode } from "./Timecode";
import {
  ChevronLeft,
  ChevronRight,
  Diamond,
  ZoomIn,
  ZoomOut,
  MoveHorizontal,
  Scaling,
  MoveUp,
  DiamondPlus,
} from "lucide-react";
import { useScopedI18n } from "./i18n";
import { useState } from "react";
import { useEditorState } from "./hooks/useEditorState";
import { KEYFRAME_CHANNELS, valueAtFrame } from "./lib/transform-keyframes";
import type { Element, KeyframeChannel } from "./types";
import { motionPresets, type MotionPreset } from "./lib/motion-presets";
import { EditingPreview } from "./transition-preview";
import { useVideoEditorI18n } from "./useVideoEditorI18n";

const buttonClass =
  "inline-flex size-7 items-center justify-center rounded text-surface-muted-foreground hover:bg-accent focus-visible:bg-accent disabled:opacity-35";

const motionIcons = {
  kenBurns: ZoomIn,
  pullBack: ZoomOut,
  panAcross: MoveHorizontal,
  breathe: Scaling,
  floatUp: MoveUp,
};

export function MotionPresetControls({ element, onApply }: { element: Element; onApply?: () => void }) {
  const t = useVideoEditorI18n();
  const { state, dispatch } = useEditorState();
  const [motion, setMotion] = useState<MotionPreset>("kenBurns");
  const locked = state.config.tracks?.some((track) => track.id === element.trackId && track.locked);
  const replacing =
    !!element.keyframes?.scale?.length ||
    (["panAcross", "kenBurns"].includes(motion) && !!element.keyframes?.x?.length) ||
    (["floatUp", "kenBurns"].includes(motion) && !!element.keyframes?.y?.length);
  return (
    <fieldset className="tve-block tve-motion-panel" disabled={locked || element.duration < 2}>
      <legend className="sr-only">{t("motionPreset")}</legend>
      <div className="tve-anim-grid tve-motion-grid">
        {motionPresets.map((preset) => {
          const Icon = motionIcons[preset];
          return (
            <button type="button" key={preset} aria-pressed={motion === preset} onClick={() => setMotion(preset)}>
              <Icon size={18} />
              {t("motion_" + preset)}
            </button>
          );
        })}
      </div>
      <EditingPreview fps={state.config.fps} demo={{ kind: "motion", motion }} />
      <p className="tve-detail-hint">{t(replacing ? "motionReplaceHint" : "motionEditHint")}</p>
      <button
        type="button"
        className="tve-detail-apply"
        onClick={() => {
          dispatch({ type: "APPLY_MOTION_PRESET", elementId: element.id, preset: motion });
          onApply?.();
        }}
      >
        <DiamondPlus size={15} />
        {t("applyMotionPreset")}
      </button>
    </fieldset>
  );
}

export function KeyframeControls({ element }: { element: Element }) {
  const t = useScopedI18n("editor");
  const { state, dispatch } = useEditorState();
  const local = state.currentFrame - element.from;
  const locked = state.config.tracks?.some((track) => track.id === (element.trackId ?? "V1") && track.locked);
  const disabled = state.isPlaying || locked || local < 0 || local >= element.duration;
  const seek = (frame: number) => dispatch({ type: "SET_FRAME", frame: frame + element.from });
  const edit = (channel: KeyframeChannel, value?: number) =>
    dispatch({
      type: "EDIT_KEYFRAME",
      channel,
      value,
      atFrame: state.currentFrame,
      elementId: element.id,
    });
  return (
    <fieldset className="tve-block tve-keys">
      <legend className="sr-only">{t("timeline.keyframes")}</legend>
      <div className="tve-detail-head">
        {t("timeline.clipTime")}
        <span className="ml-auto tabular-nums">
          {local < 0 || local >= element.duration ? "—" : formatTimecode(local, state.config.fps)}
          <span className="text-muted-foreground"> / {formatTimecode(element.duration, state.config.fps)}</span>
        </span>
      </div>
      {KEYFRAME_CHANNELS.map((channel) => {
        const keys = (element.keyframes?.[channel] ?? []).filter(
          ({ frame }) => frame >= 0 && frame < element.duration
        );
        const active = keys.some(({ frame }) => frame === local);
        const previous = keys.filter(({ frame }) => frame < local).at(-1);
        const next = keys.find(({ frame }) => frame > local);
        const label =
          channel === "x" || channel === "y"
            ? channel.toUpperCase()
            : channel === "scale"
              ? t("timeline.zoomLabel")
              : t("timeline.opacity");
        const extent = channel === "x" ? state.config.width : state.config.height;
        const percent = channel === "scale" || channel === "opacity";
        const factor = percent ? 100 : 1;
        const value = valueAtFrame(element, channel, local);
        const toggleLabel = active ? t("timeline.removeKeyframe") : t("timeline.addKeyframe");
        return (
          <div key={channel} role="group" aria-label={label} className="tve-key-row">
            <span className="text-muted-foreground">{label}</span>
            <div className="tve-key-rail">
              {keys.map(({ frame }) => (
                <button
                  type="button"
                  key={frame}
                  title={t("timeline.seekKeyframe", { frame })}
                  aria-pressed={frame === local}
                  disabled={state.isPlaying}
                  style={{ left: (frame / Math.max(1, element.duration - 1)) * 100 + "%" }}
                  onClick={() => seek(frame)}
                >
                  <Diamond size={9} />
                </button>
              ))}
            </div>
            <button
              type="button"
              aria-label={t("timeline.previousKeyframe")}
              title={t("timeline.previousKeyframe")}
              className={buttonClass}
              disabled={state.isPlaying || !previous}
              onClick={() => previous && seek(previous.frame)}
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              aria-label={toggleLabel}
              title={toggleLabel}
              aria-pressed={active}
              className={buttonClass}
              disabled={disabled}
              onClick={() => edit(channel, active ? undefined : value)}
            >
              <Diamond size={13} className={active ? "fill-primary text-primary" : undefined} />
            </button>
            <button
              type="button"
              aria-label={t("timeline.nextKeyframe")}
              title={t("timeline.nextKeyframe")}
              className={buttonClass}
              disabled={state.isPlaying || !next}
              onClick={() => next && seek(next.frame)}
            >
              <ChevronRight size={14} />
            </button>
            <div className="col-span-full">
              <Parameter
                label={label}
                value={Number((value * factor).toFixed(2))}
                disabled={disabled}
                min={channel === "opacity" ? 0 : channel === "scale" ? 1 : -extent}
                max={channel === "opacity" ? 100 : channel === "scale" ? 300 : extent}
                unit={percent ? "%" : "px"}
                soft={channel !== "opacity"}
                onChange={(v) => edit(channel, v / factor)}
              />
            </div>
          </div>
        );
      })}
    </fieldset>
  );
}
