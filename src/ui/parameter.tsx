"use client";
import { useContext, useEffect, useId, useRef, useState } from "react";
import { ChevronsUpDown } from "lucide-react";
import { parameterText, readParameter } from "../lib/parameters";
import { useVideoEditorI18n } from "../useVideoEditorI18n";
import { GestureContext } from "./gesture";

export interface ParameterProps {
  value: number;
  onChange: (value: number) => void;
  label: string;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  /** Supply fps when value and bounds are frames but the default readout is seconds. */
  fps?: number;
  decimals?: number;
  reset?: number;
  disabled?: boolean;
  mixed?: boolean;
  silence?: boolean;
  /** The typical slider limits may expand for larger exact values. */
  soft?: boolean;
  /** Optional hard limit for exact entry when the rail covers a shorter, common range. */
  exactMax?: number;
}

export function Parameter({
  label,
  min,
  max,
  value,
  onChange,
  step = 1,
  unit = "",
  fps,
  decimals,
  reset,
  disabled,
  mixed,
  silence,
  soft,
  exactMax,
}: ParameterProps) {
  const t = useVideoEditorI18n();
  const gesture = useContext(GestureContext);
  const owner = useRef(Symbol()).current;
  const initial = useRef(value);
  const started = useRef<number | null>(null);
  // A native range keeps firing input events while the pointer is held after Escape.
  const drag = useRef<{ id: number; cancelled: boolean } | null>(null);
  const mixedAtStart = useRef(false);
  const latest = useRef<number | null>(null);
  const local = useRef(false);
  const [frames, setFrames] = useState(false);
  const [entry, setEntry] = useState<string | null>(null);
  const errorId = useId();
  const seconds = fps && !frames ? fps : undefined;
  const suffix = fps ? t(frames ? "unitFrame" : "unitSecond") : unit;
  const display = (n: number) => (silence && n === min ? "−∞" : parameterText(n, seconds, decimals));
  const bipolar = min < 0 && max === -min;
  const range = Math.max(max, Math.abs(value));
  const low = bipolar ? -range : Math.min(value, min);
  const high = bipolar ? range : Math.max(value, max);
  const bounds = {
    min: soft && bipolar ? -1000000 : low,
    max: exactMax ?? (soft ? Math.max(1000000, high) : high),
    step,
    fps: seconds,
  };
  const parse = (s: string) => (silence && /^[−-]∞$/.test(s) ? min : readParameter(s, bounds, suffix));
  const invalid = entry !== null && entry.trim() !== "" && parse(entry) === null;
  const pos = ((value - low) / (high - low || 1)) * 100;
  const zero = bipolar ? 50 : 0;
  const changed = (v: number) => {
    if (started.current === null) {
      started.current = value;
      mixedAtStart.current = !!mixed;
    }
    latest.current = v;
    if (gesture) local.current = !gesture.preview(owner, () => onChange(v));
    else {
      local.current = true;
      onChange(v);
    }
  };
  const finish = (accept: boolean) => {
    const start = started.current;
    const commit =
      accept && start !== null && latest.current !== null && (mixedAtStart.current || latest.current !== start);
    gesture?.end(owner, commit);
    if (local.current && !accept && start !== null) onChange(start);
    started.current = latest.current = null;
    local.current = false;
    setEntry(null);
  };
  const endDrag = (id: number, accept: boolean) => {
    if (drag.current?.id !== id) return;
    const { cancelled } = drag.current;
    drag.current = null;
    if (!cancelled) finish(accept);
  };
  useEffect(() => () => gesture?.end(owner, false), [gesture, owner]);
  const limits = (min: number, max: number) =>
    t("parameterRange", { min: display(min), max: display(max), unit: suffix });
  const limit = limits(bounds.min, bounds.max);
  const text = entry ?? (mixed ? "" : display(value));
  const longTime = fps && Math.max(display(low).length, display(high).length, text.length) >= 6;
  return (
    <div
      className="tve-param"
      data-mixed={mixed || undefined}
      data-invalid={invalid || undefined}
      data-dense={text.length >= 5 || undefined}
      data-wide={text.length > 8 || longTime || undefined}
    >
      <div className="tve-range" data-bipolar={bipolar || undefined}>
        <div className="tve-rail">
          <i style={{ left: Math.min(pos, zero) + "%", width: Math.abs(pos - zero) + "%" }} />
        </div>
        <input
          type="range"
          min={low}
          max={high}
          step={step}
          value={value}
          disabled={disabled || low === high}
          title={limits(low, high)}
          aria-label={label}
          aria-valuetext={mixed ? t("mixedValues") : display(value) + suffix}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { id: e.pointerId, cancelled: false };
            started.current = value;
            mixedAtStart.current = !!mixed;
          }}
          onPointerUp={(e) => endDrag(e.pointerId, true)}
          onPointerCancel={(e) => endDrag(e.pointerId, false)}
          onBlur={() => finish(true)}
          onChange={(e) => {
            if (drag.current?.cancelled) return;
            const immediate = started.current === null;
            changed(e.currentTarget.valueAsNumber);
            if (immediate) finish(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && drag.current) {
              e.preventDefault();
              e.stopPropagation();
              drag.current.cancelled = true;
              finish(false);
              return;
            }
            if (!e.key.startsWith("Arrow")) return;
            e.preventDefault();
            if (drag.current) return;
            const sign = e.key === "ArrowUp" || e.key === "ArrowRight" ? 1 : -1;
            changed(Math.max(low, Math.min(high, +(value + sign * (e.shiftKey ? 10 : 1) * step).toFixed(6))));
            finish(true);
          }}
          onDoubleClick={() => {
            const next = Math.max(bounds.min, Math.min(bounds.max, reset ?? initial.current));
            if (mixed || next !== value) onChange(next);
          }}
        />
      </div>
      <div className="tve-exact">
        <input
          type="text"
          inputMode="decimal"
          title={limit}
          aria-label={t("exactValue", { name: label })}
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
          disabled={disabled}
          value={text}
          placeholder={mixed ? t("mixedValues") : undefined}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            const text = e.currentTarget.value;
            setEntry(text);
            const v = parse(text);
            if (v !== null) changed(v);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") {
              e.preventDefault();
              finish(false);
              e.currentTarget.blur();
            }
            if (e.key === "Enter") {
              e.preventDefault();
              if (invalid) e.currentTarget.select();
              else e.currentTarget.blur();
            }
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              const next = Math.max(
                bounds.min,
                Math.min(
                  bounds.max,
                  +(value + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 10 : 1) * step).toFixed(6)
                )
              );
              changed(next);
              setEntry(display(next));
            }
          }}
          onBlur={(e) => finish(parse(e.currentTarget.value) !== null)}
        />
        {fps ? (
          <button
            type="button"
            disabled={disabled}
            title={t("toggleTimeUnit")}
            aria-label={t("toggleTimeUnit")}
            onClick={() => setFrames(!frames)}
          >
            {suffix}
            <ChevronsUpDown size={11} />
          </button>
        ) : (
          suffix && <span>{suffix}</span>
        )}
      </div>
      {invalid && (
        <span role="alert" className="tve-parameter-error" id={errorId}>
          {limit}
        </span>
      )}
    </div>
  );
}
