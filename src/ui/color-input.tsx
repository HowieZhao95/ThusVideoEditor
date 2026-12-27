"use client";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { useVideoEditorI18n } from "../useVideoEditorI18n";

const palette = [
  "#ffffff",
  "#d9dae0",
  "#6a6c77",
  "#19191d",
  "#000000",
  "#b5a4ff",
  "#8272fb",
  "#669bff",
  "#75d9c6",
  "#95cb88",
  "#fbde91",
  "#f6a55c",
  "#f57179",
  "#e889b2",
];

export function ColorInput({
  label,
  value,
  onChange,
  allowClear,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  allowClear?: boolean;
}) {
  const t = useVideoEditorI18n();
  const [draft, setDraft] = useState<string>();
  const [open, setOpen] = useState(false);
  const current = draft ?? value;
  const normalized = /^([a-f\d]{3}|[a-f\d]{6}|[a-f\d]{8})$/i.test(current.trim())
    ? "#" + current.trim()
    : current.trim();
  const valid = !!normalized && (typeof CSS === "undefined" || CSS.supports("color", normalized));
  const choose = (color: string) => {
    if (color !== value) onChange(color);
    setDraft(undefined);
    setOpen(false);
  };
  return (
    <div className="tve-color">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" aria-label={label} title={label}>
            <i style={{ background: valid ? normalized : value }} />
            <ChevronDown size={13} />
          </button>
        </PopoverTrigger>
        <PopoverContent hideOverlay align="end" side="bottom" className="tve-palette">
          <strong>{label}</strong>
          <div>
            {palette.map((swatch) => (
              <button
                type="button"
                key={swatch}
                style={{ background: swatch }}
                title={swatch}
                aria-label={swatch}
                aria-pressed={value === swatch}
                onClick={() => choose(swatch)}
              />
            ))}
          </div>
          <label>
            {t("customColor")}
            <input
              type="color"
              value={/^#[\da-f]{6}$/i.test(value) ? value : "#000000"}
              onChange={(e) => onChange(e.target.value)}
            />
          </label>
          {allowClear && (
            <button type="button" onClick={() => choose("transparent")}>
              {t("clearColor")}
            </button>
          )}
        </PopoverContent>
      </Popover>
      <input
        type="text"
        aria-label={label + " HEX"}
        aria-invalid={!valid}
        value={current}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft !== undefined && valid) choose(normalized);
          else setDraft(undefined);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") {
            setDraft(undefined);
            e.preventDefault();
            e.currentTarget.select();
          }
          if (e.key === "Enter") {
            e.preventDefault();
            if (valid) e.currentTarget.blur();
            else e.currentTarget.select();
          }
        }}
      />
      {!valid && (
        <span role="alert" className="tve-parameter-error">
          {t("invalidColor")}
        </span>
      )}
    </div>
  );
}
