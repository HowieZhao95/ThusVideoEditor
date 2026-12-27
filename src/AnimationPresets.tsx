/* biome-ignore-all lint/style/useFilenamingConvention: Existing public component path is retained. */
"use client";

import { Ban, Blend, MoveRight, Expand, Shrink } from "lucide-react";
import type { Animation } from "./types";
import { useVideoEditorI18n } from "./useVideoEditorI18n";

const DEFAULT_ANIMATION_FRAMES = 30;

type AnimationPresetsProps = {
  mode: "enter" | "exit";
  selected: Animation | undefined;
  onSelect: (animation: Animation) => void;
};

/** The same presets are evaluated by the preview and export presentation kernel. */
export function AnimationPresets({ mode, selected, onSelect }: AnimationPresetsProps) {
  const t = useVideoEditorI18n();
  const enter = mode === "enter";
  const presets = [
    { key: "animationNone", type: "none", icon: Ban },
    { key: enter ? "fadeIn" : "fadeOut", type: enter ? "fadeIn" : "fadeOut", icon: Blend },
    { key: enter ? "slideIn" : "slideOut", type: enter ? "slideIn" : "slideOut", icon: MoveRight },
    { key: enter ? "scaleIn" : "scaleOut", type: "scale", icon: enter ? Expand : Shrink },
  ] as const;
  return (
    <div className="tve-anim-grid">
      {presets.map((preset) => {
        const active = (selected?.type ?? "none") === preset.type;
        return (
          <button
            aria-pressed={active}
            key={preset.key}
            onClick={() => {
              if (active) return;
              onSelect({
                type: preset.type,
                duration: preset.type === "none" ? 0 : selected?.duration || DEFAULT_ANIMATION_FRAMES,
                delay: selected?.delay ?? 0,
                easing: selected?.easing ?? "easeOut",
                direction: selected?.direction ?? "left",
              });
            }}
            type="button"
          >
            <preset.icon size={19} />
            {t(preset.key)}
          </button>
        );
      })}
    </div>
  );
}
