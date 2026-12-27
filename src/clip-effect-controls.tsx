"use client";
import { Parameter } from "./ui/parameter";

import { Check, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useEditorState } from "./hooks/useEditorState";
import { type ClipEffect, ClipEffectTypeSchema, DEFAULT_EFFECT_REGION, type SourceCrop } from "./types";
import type { EffectClip } from "./lib/clip-effects";
import { useVideoEditorI18n } from "./useVideoEditorI18n";
import { EditingPreview } from "./transition-preview";
import { isGifSource } from "./lib/timeline-gif";

const previewSource = new URL("./previews/lake.webp", import.meta.url).href;

function EffectStill({ type, added }: { type: ClipEffect["type"]; added?: boolean }) {
  return (
    <span aria-hidden="true" className="tve-fx-still" data-fx={type}>
      {added && <Check />}
    </span>
  );
}

export function ClipEffectControls({ clip }: { clip: EffectClip }) {
  const t = useVideoEditorI18n();
  const { state, dispatch } = useEditorState();
  const effects = clip.effects ?? [];
  const [index, setIndex] = useState(-1);
  const selected = effects[index] ?? effects.at(-1);
  const applied = useRef<HTMLUListElement>(null);
  const adjustment = useRef<HTMLElement>(null);
  const options = ClipEffectTypeSchema.options.filter(
    (type) => type !== "echo" || clip.type === "video" || isGifSource(clip.src)
  );
  useEffect(() => {
    const button = applied.current?.querySelector("button[aria-pressed=true]");
    button?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected?.type, effects.length]);

  const locked = state.config.tracks?.some((lane) => lane.id === clip.trackId && lane.locked);
  const write = (next: ClipEffect[]) =>
    dispatch({
      type: "UPDATE_ELEMENT",
      elementId: clip.id,
      patch: { effects: next.length ? next : undefined },
    });
  const change = (patch: Partial<ClipEffect>) =>
    write(effects.map((effect) => (effect === selected ? { ...effect, ...patch } : effect)));
  const region = selected?.region ?? DEFAULT_EFFECT_REGION;
  const setRegion = (key: keyof SourceCrop, value: number) => {
    if (!Number.isFinite(value)) return;
    const rect = { ...region };
    const vertical = key === "y" || key === "height";
    const size = vertical ? "height" : "width";
    const offset = vertical ? "y" : "x";
    if (key === size) rect[size] = Math.min(1 - rect[offset], Math.max(0.01, value));
    else rect[offset] = Math.min(1 - rect[size], Math.max(0, value));
    change({ region: rect });
  };
  const choose = (type: ClipEffect["type"]) => {
    const existing = effects.findIndex((effect) => effect.type === type);
    if (existing < 0) {
      write([
        ...effects,
        {
          type,
          amount: 0.65,
          ...(type === "mosaic" || type === "regionBlur" ? { region: { ...DEFAULT_EFFECT_REGION } } : {}),
        },
      ]);
    }
    setIndex(existing < 0 ? effects.length : existing);
    requestAnimationFrame(() => {
      adjustment.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  };

  return (
    <fieldset disabled={locked} className="tve-fx">
      <section>
        <h3>
          {t("appliedEffects")}
          <small>{effects.length}</small>
        </h3>
        {effects.length ? (
          <ul className="tve-fx-active" ref={applied}>
            {effects.map((effect, i) => {
              const label = t("effect_" + effect.type);
              return (
                <li key={effect.type + i}>
                  <button type="button" onClick={() => setIndex(i)} aria-pressed={selected === effect} title={label}>
                    <EffectStill type={effect.type} />
                    <span className="truncate">{label}</span>
                  </button>
                  <button
                    type="button"
                    className="tve-icon"
                    aria-label={t("removeEffect") + " · " + label}
                    title={t("removeEffect")}
                    onClick={() => {
                      const next = effects.filter((_, n) => i !== n);
                      setIndex(next.indexOf(selected!));
                      write(next);
                    }}
                  >
                    <Trash2 />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="tve-fx-empty">{t("noEffects")}</p>
        )}
      </section>
      {selected && (
        <section ref={adjustment} className="tve-fx-adjust">
          <h3>{t("effect_" + selected.type)}</h3>
          <div className="tve-row">
            <span>{t("effectStrength")}</span>
            <div>
              <Parameter
                key={selected.type}
                label={t("effectStrength")}
                min={0}
                max={100}
                unit="%"
                value={Math.round(selected.amount * 100)}
                onChange={(amount) => change({ amount: amount / 100 })}
              />
            </div>
          </div>
          {(selected.type === "regionBlur" || selected.type === "mosaic") && (
            <div key={selected.type} className="grid gap-2">
              {(["x", "y", "width", "height"] as const).map((key) => {
                const label = key === "x" || key === "y" ? key.toUpperCase() : t(key);
                const bound = { x: "width", y: "height", width: "x", height: "y" } as const;
                const max = Math.floor((1 - region[bound[key]]) * 10000 + 1e-8) / 100;
                return (
                  <div key={key} className="tve-row">
                    <span>{label}</span>
                    <div>
                      <Parameter
                        label={label}
                        min={key === "x" || key === "y" ? 0 : Math.min(1, max)}
                        max={max}
                        step={0.01}
                        unit="%"
                        value={Number((region[key] * 100).toFixed(2))}
                        onChange={(value) => setRegion(key, value / 100)}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <div className="tve-fx-compare">
            <div>
              <img src={previewSource} alt="" />
              <span>{t("effectBefore")}</span>
            </div>
            <div>
              <EditingPreview fps={state.config.fps} demo={{ kind: "effect", effect: selected }} />
              <span>{t("effectAfter")}</span>
            </div>
          </div>
        </section>
      )}
      <section>
        <h3>
          {t("effectLibrary")}
          <small>{options.length}</small>
        </h3>
        <div className="tve-fx-grid" role="group" aria-label={t("effectSelect")}>
          {options.map((type) => (
            <button key={type} type="button" aria-pressed={selected?.type === type} onClick={() => choose(type)}>
              <EffectStill type={type} added={effects.some((effect) => effect.type === type)} />
              <span>{t("effect_" + type)}</span>
            </button>
          ))}
        </div>
      </section>
    </fieldset>
  );
}
