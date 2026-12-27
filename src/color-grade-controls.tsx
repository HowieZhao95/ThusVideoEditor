"use client";

import { useContext, useEffect, useRef, useState } from "react";
import { Columns2, RotateCcw } from "lucide-react";
import { applyColorGrade } from "./lib/color-grade";
import { DEFAULT_COLOR_GRADE, type ColorGrade, type ImageElement, type VideoElement } from "./types";
import { GestureContext } from "./ui/gesture";
import { Numeric, Section } from "./ui/inspector";
import { useVideoEditorI18n } from "./useVideoEditorI18n";

const light = ["exposure", "contrast", "highlights", "shadows"] as const;
const color = ["temperature", "tint", "saturation"] as const;
const channels = [...light, ...color];
const presets: Record<string, ColorGrade> = {
  gradeOriginal: DEFAULT_COLOR_GRADE,
  gradeGolden: { ...DEFAULT_COLOR_GRADE, temperature: 32, contrast: 10, saturation: 13, shadows: 12, highlights: -14 },
  gradeCool: { ...DEFAULT_COLOR_GRADE, temperature: -28, tint: -8, contrast: 15, saturation: -18, shadows: 11 },
  gradeMono: { ...DEFAULT_COLOR_GRADE, saturation: -100, contrast: 21, highlights: -10 },
};

type Props = {
  clip: ImageElement | VideoElement;
  onChange: (grade?: ColorGrade) => void;
};

export function ColorGradeControls({ clip, onChange }: Props) {
  const t = useVideoEditorI18n();
  const gesture = useContext(GestureContext);
  const owner = useRef(Symbol()).current;
  const [comparing, setComparing] = useState<ColorGrade | null>(null);
  const grade = comparing ?? clip.colorGrade ?? DEFAULT_COLOR_GRADE;
  const matches = (other: ColorGrade) => channels.every((key) => grade[key] === other[key]);
  const write = (next: ColorGrade) => {
    onChange(channels.some((key) => next[key] !== 0) ? next : undefined);
  };
  // Bypass only the grade in the live preview. No writes, and no extra undo step.
  const compare = () => {
    if (!comparing && gesture?.preview(owner, () => onChange(undefined))) setComparing(grade);
  };
  const restore = () => {
    gesture?.end(owner, false);
    setComparing(null);
  };
  useEffect(() => {
    const blur = () => {
      gesture?.end(owner, false);
      setComparing(null);
    };
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("blur", blur);
      gesture?.end(owner, false);
    };
  }, [gesture, owner]);

  const sliders = (keys: readonly (keyof ColorGrade)[]) => keys.map((key) => {
    const ev = key === "exposure";
    return (
      <div key={key} data-grade={key}>
        <Numeric
          label={t("grade_" + key)}
          min={ev ? -3 : -100}
          max={ev ? 3 : 100}
          step={ev ? 0.05 : 1}
          decimals={ev ? 2 : 0}
          unit={ev ? "EV" : ""}
          value={grade[key]}
          reset={0}
          onChange={(value) => write({ ...grade, [key]: value })}
        />
      </div>
    );
  });
  return (
    <div className="tve-grade">
      <Section
        title={t("gradePresets")}
        action={
          <div className="tve-grade-actions">
            <button type="button" className="tve-compare" aria-pressed={!!comparing}
              title={t("gradeCompareHint")} disabled={!gesture || matches(DEFAULT_COLOR_GRADE)}
              onPointerDown={(e) => {
                if (!e.isPrimary || e.button !== 0) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                compare();
              }}
              onPointerUp={restore} onPointerCancel={restore} onLostPointerCapture={restore}
              onKeyDown={(e) => {
                if (e.key === "Escape") restore();
                if (e.key !== " " && e.key !== "Enter") return;
                e.preventDefault();
                e.stopPropagation();
                if (!e.repeat) compare();
              }}
              onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") restore(); }}
              onBlur={restore}
            >
              <Columns2 size={14} />{t("gradeCompare")}
            </button>
            <button className="tve-icon" type="button" title={t("gradeReset")} aria-label={t("gradeReset")}
              disabled={matches(DEFAULT_COLOR_GRADE)} onClick={() => onChange(undefined)}>
              <RotateCcw />
            </button>
          </div>
        }
      >
        <div className="tve-grade-presets">
          {Object.entries(presets).map(([name, preset]) => (
            <button type="button" key={name} aria-pressed={matches(preset)}
              onClick={() => { if (!matches(preset)) write(preset); }}>
              <GradeSample grade={preset} />
              {t(name)}
            </button>
          ))}
        </div>
      </Section>
      <Section title={t("gradeLight")}>{sliders(light)}</Section>
      <Section title={t("gradeColor")}>{sliders(color)}</Section>
    </div>
  );
}

const lake = new URL("./previews/lake.webp", import.meta.url).href;
function GradeSample({ grade }: { grade: ColorGrade }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const image = new Image();
    image.onload = () => {
      const ctx = ref.current?.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(image, 0, 0, 164, 100);
      applyColorGrade(ctx, grade);
    };
    image.src = lake;
    return () => { image.onload = null; };
  }, [grade]);
  return <canvas aria-hidden="true" ref={ref} width={164} height={100} />;
}
