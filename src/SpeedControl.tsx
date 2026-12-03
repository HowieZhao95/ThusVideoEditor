"use client";

import { useEditorState } from "./hooks/useEditorState";

const SPEED_OPTIONS = [0.25, 0.5, 1, 1.5, 2, 4] as const;

export function SpeedControl() {
  const { state, dispatch } = useEditorState();
  const currentRate = state.config.playbackRate;

  const cycleSpeed = () => {
    const idx = SPEED_OPTIONS.findIndex((s) => s === currentRate);
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    dispatch({ type: "SET_PLAYBACK_RATE", rate: next });
  };

  return (
    <button
      type="button"
      onClick={cycleSpeed}
      className="h-7 px-2 rounded-md font-mono text-xs text-white/60 hover:text-white hover:bg-white/[0.08] transition-all duration-200"
      title="Playback speed"
    >
      {currentRate}x
    </button>
  );
}
