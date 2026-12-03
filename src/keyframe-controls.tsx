"use client";

import { ChevronLeft, ChevronRight, Diamond } from "lucide-react";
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

export function MotionPresetControls({ element }: { element: Element }) {
  const t = useVideoEditorI18n();
  const { state, dispatch } = useEditorState();
  const [motion, setMotion] = useState<MotionPreset | "">("");
  const locked = state.config.tracks?.some(
    (track) => track.id === element.trackId && track.locked
  );
  return (
    <fieldset
      disabled={locked || element.duration < 2}
      className="space-y-2 px-3 pb-3"
    >
      <label className="grid gap-1 text-xs font-medium">
        {t("motionPreset")}
        <select
          aria-label={t("motionPreset")}
          value={motion}
          onChange={(e) => setMotion(e.target.value as MotionPreset | "")}
          className="h-8 rounded-md border border-border-strong bg-surface-raised px-2"
        >
          <option value="">{t("chooseMotion")}</option>
          {motionPresets.map((preset) => (
            <option key={preset} value={preset}>
              {t(`motion_${preset}`)}
            </option>
          ))}
        </select>
      </label>
      {motion && (
        <>
          <EditingPreview
            fps={state.config.fps}
            demo={{ kind: "motion", motion }}
          />
          <button
            type="button"
            className="w-full rounded-md bg-primary px-2 py-1.5 text-xs font-medium text-primary-foreground focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() =>
              dispatch({
                type: "APPLY_MOTION_PRESET",
                elementId: element.id,
                preset: motion,
              })
            }
          >
            {t("applyMotionPreset")}
          </button>
        </>
      )}
    </fieldset>
  );
}

export function KeyframeControls({ element }: { element: Element }) {
  const t = useScopedI18n("editor");
  const { state, dispatch } = useEditorState();
  const local = state.currentFrame - element.from;
  const locked = state.config.tracks?.some(
    (track) => track.id === (element.trackId ?? "V1") && track.locked
  );
  const disabled =
    state.isPlaying || locked || local < 0 || local >= element.duration;
  const seek = (frame: number) =>
    dispatch({ type: "SET_FRAME", frame: frame + element.from });
  const edit = (channel: KeyframeChannel, value?: number) =>
    dispatch({
      type: "EDIT_KEYFRAME",
      channel,
      value,
      atFrame: state.currentFrame,
      elementId: element.id,
    });
  return (
    <fieldset className="mx-2 mb-2 rounded-md border border-surface-divider px-2 pb-1.5">
      <legend className="px-1 text-xs font-medium">
        {t("timeline.keyframes")}
      </legend>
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
              ? t("timeline.scalePercent")
              : t("timeline.opacity");
        const percent = channel === "scale" || channel === "opacity";
        const factor = percent ? 100 : 1;
        const value = valueAtFrame(element, channel, local);
        const toggleLabel = active
          ? t("timeline.removeKeyframe")
          : t("timeline.addKeyframe");
        return (
          <div
            key={channel}
            role="group"
            aria-label={label}
            className="flex items-center gap-1 py-0.5"
          >
            <label className="flex min-w-0 flex-1 items-center justify-between gap-1 text-xs">
              <span className="truncate">{label}</span>
              <input
                type="number"
                value={Number((value * factor).toFixed(2))}
                aria-label={label}
                disabled={disabled}
                min={
                  channel === "opacity"
                    ? 0
                    : channel === "scale"
                      ? 1
                      : undefined
                }
                max={channel === "opacity" ? 100 : undefined}
                step={1}
                onChange={(event) => {
                  const input = event.currentTarget;
                  if (
                    input.value !== "" &&
                    input.validity.rangeOverflow === false &&
                    input.validity.rangeUnderflow === false
                  )
                    edit(channel, input.valueAsNumber / factor);
                }}
                className="h-7 w-16 rounded border border-border-strong bg-surface-raised px-1 text-right tabular-nums focus-visible:ring-2 focus-visible:ring-ring"
              />
            </label>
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
              <Diamond
                size={13}
                className={active ? "fill-primary text-primary" : undefined}
              />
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
          </div>
        );
      })}
    </fieldset>
  );
}
