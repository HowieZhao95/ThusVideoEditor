"use client";

import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useEditorState } from "./hooks/useEditorState";
import {
  type ClipEffect,
  ClipEffectTypeSchema,
  DEFAULT_EFFECT_REGION,
  type SourceCrop,
} from "./types";
import type { EffectClip } from "./lib/clip-effects";
import { useVideoEditorI18n } from "./useVideoEditorI18n";
import { EditingPreview } from "./transition-preview";
import { isGifSource } from "./lib/timeline-gif";

export function ClipEffectControls({ clip }: { clip: EffectClip }) {
  const t = useVideoEditorI18n();
  const { state, dispatch } = useEditorState();
  const effects = clip.effects ?? [];
  const [selectedType, setSelectedType] = useState<ClipEffect["type"]>();
  const selected =
    effects.find((effect) => effect.type === selectedType) ?? effects.at(-1);
  const locked = state.config.tracks?.some(
    (lane) => lane.id === clip.trackId && lane.locked
  );
  const write = (next: ClipEffect[]) =>
    dispatch({
      type: "UPDATE_ELEMENT",
      elementId: clip.id,
      patch: { effects: next.length ? next : undefined },
    });
  const change = (patch: Partial<ClipEffect>) =>
    write(
      effects.map((effect) =>
        effect === selected ? { ...effect, ...patch } : effect
      )
    );
  const region = selected?.region ?? DEFAULT_EFFECT_REGION;
  const setRegion = (key: keyof SourceCrop, value: number) => {
    if (!Number.isFinite(value)) return;
    const rect = { ...region };
    const vertical = key === "y" || key === "height";
    const size = vertical ? "height" : "width";
    const offset = vertical ? "y" : "x";
    if (key === size)
      rect[size] = Math.min(1 - rect[offset], Math.max(0.01, value));
    else rect[offset] = Math.min(1 - rect[size], Math.max(0, value));
    change({ region: rect });
  };
  return (
    <fieldset disabled={locked} className="space-y-3 p-3 text-xs">
      <select
        aria-label={t("effectSelect")}
        value={selected?.type ?? ""}
        className="h-8 w-full rounded-md border border-border-strong bg-surface-raised px-2"
        onChange={(event) => {
          const type = ClipEffectTypeSchema.parse(event.target.value);
          if (!effects.some((effect) => effect.type === type)) {
            write([
              ...effects,
              {
                type,
                amount: 0.65,
                ...(type === "mosaic" || type === "regionBlur"
                  ? { region: { ...DEFAULT_EFFECT_REGION } }
                  : {}),
              },
            ]);
          }
          setSelectedType(type);
        }}
      >
        <option value="" disabled>
          {t("effectSelect")}
        </option>
        {ClipEffectTypeSchema.options
          .filter(
            (type) =>
              type !== "echo" || clip.type === "video" || isGifSource(clip.src)
          )
          .map((type) => (
            <option key={type} value={type}>
              {t(`effect_${type}`)}
            </option>
          ))}
      </select>
      {effects.length > 1 && (
        <div className="flex flex-wrap gap-1">
          {effects.map((effect) => (
            <button
              key={effect.type}
              type="button"
              aria-pressed={effect.type === selected?.type}
              onClick={() => setSelectedType(effect.type)}
              className="rounded border border-border px-2 py-1 aria-pressed:border-primary aria-pressed:text-primary"
            >
              {t(`effect_${effect.type}`)}
            </button>
          ))}
        </div>
      )}
      {selected && (
        <>
          <EditingPreview
            fps={state.config.fps}
            demo={{ kind: "effect", effect: selected }}
          />
          <label className="grid gap-1.5">
            <span className="flex justify-between">
              {t("effectStrength")}
              <span className="tabular-nums">
                {Math.round(selected.amount * 100)}%
              </span>
            </span>
            <input
              type="range"
              aria-label={t("effectStrength")}
              min={0}
              max={100}
              value={Math.round(selected.amount * 100)}
              className="w-full accent-primary"
              onChange={(event) =>
                change({ amount: Number(event.target.value) / 100 })
              }
            />
          </label>
          {(selected.type === "regionBlur" || selected.type === "mosaic") && (
            <div className="grid grid-cols-2 gap-2">
              {(["x", "y", "width", "height"] as const).map((key) => {
                const label =
                  key === "x" || key === "y" ? key.toUpperCase() : t(key);
                return (
                  <label
                    key={key}
                    className="flex items-center justify-between gap-1"
                  >
                    {label}
                    <input
                      type="number"
                      min={key === "x" || key === "y" ? 0 : 1}
                      max={100}
                      aria-label={`${label} (%)`}
                      step={1}
                      value={Number((region[key] * 100).toFixed(2))}
                      onChange={(event) =>
                        setRegion(key, event.currentTarget.valueAsNumber / 100)
                      }
                      className="h-7 min-w-0 w-14 rounded border border-border-strong bg-surface-raised px-1 text-right tabular-nums"
                    />
                  </label>
                );
              })}
            </div>
          )}
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded px-1 py-1 text-surface-muted-foreground hover:bg-accent focus-visible:bg-accent"
            onClick={() =>
              write(effects.filter((effect) => effect !== selected))
            }
          >
            <Trash2 size={13} />
            {t("removeEffect")}
          </button>
        </>
      )}
    </fieldset>
  );
}
