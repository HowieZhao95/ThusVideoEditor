/* biome-ignore-all lint/style/useFilenamingConvention: Existing public component path is retained. */
"use client";

import type { Animation } from "./types";
import { useVideoEditorI18n } from "./useVideoEditorI18n";

const DEFAULT_ANIMATION_FRAMES = 30;

type AnimationPresetsProps = {
  mode: "enter" | "exit";
  selected: Animation | undefined;
  onSelect: (animation: Animation) => void;
};

/** The same presets are evaluated by the preview and export presentation kernel. */
export function AnimationPresets({
  mode,
  selected,
  onSelect,
}: AnimationPresetsProps) {
  const t = useVideoEditorI18n();
  const presets: Array<{ key: string; type: Animation["type"]; icon: string }> =
    mode === "enter"
      ? [
          { key: "fadeIn", type: "fadeIn", icon: "◌ → ●" },
          { key: "slideIn", type: "slideIn", icon: "→" },
          { key: "scaleIn", type: "scale", icon: "↗" },
          { key: "animationNone", type: "none", icon: "—" },
        ]
      : [
          { key: "fadeOut", type: "fadeOut", icon: "● → ◌" },
          { key: "slideOut", type: "slideOut", icon: "→" },
          { key: "scaleOut", type: "scale", icon: "↘" },
          { key: "animationNone", type: "none", icon: "—" },
        ];
  return (
    <div className="grid grid-cols-2 gap-1.5 px-3">
      {presets.map((preset) => {
        const active = (selected?.type ?? "none") === preset.type;
        return (
          <button
            aria-label={t(preset.key)}
            aria-pressed={active}
            className="flex flex-col items-center gap-1 rounded-md border border-border p-2 text-muted-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary aria-pressed:text-primary"
            key={preset.key}
            onClick={() =>
              onSelect({
                type: preset.type,
                duration: preset.type === "none" ? 0 : DEFAULT_ANIMATION_FRAMES,
                delay: 0,
                easing: "easeOut",
                direction: "left",
              })
            }
            type="button"
          >
            <span aria-hidden>{preset.icon}</span>
            <span className="text-xs">{t(preset.key)}</span>
          </button>
        );
      })}
    </div>
  );
}
