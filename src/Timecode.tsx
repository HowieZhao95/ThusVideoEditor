"use client";

import { useEffect, useRef } from "react";
import { subscribePlaybackClock } from "./hooks/usePlaybackClock";

// ---------------------------------------------------------------------------
// Shared timecode helpers (used by the timeline toolbar + anywhere else)
// ---------------------------------------------------------------------------

export function formatTimecode(frame: number, fps: number): string {
  const totalSeconds = frame / fps;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.floor(totalSeconds % 60);
  const ms = Math.floor((totalSeconds % 1) * 100);
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(ms).padStart(2, "0")}`;
}

/**
 * Current-position timecode that follows the transient playback clock while
 * playing (direct textContent writes — no React re-render per frame) and the
 * React scrub position when paused.
 */
export function LiveTimecode({
  currentFrame,
  fps,
  playing,
  className,
}: {
  currentFrame: number;
  fps: number;
  playing: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!playing) return;
    const elm = ref.current;
    if (!elm) return;
    // RAF may tick several times per project frame. Reuse the text node so
    // unchanged frames cause neither DOM mutations nor text layout.
    const text = elm.firstChild;
    let previous = -1;
    return subscribePlaybackClock((frame) => {
      if (frame === previous) return;
      previous = frame;
      if (text) text.nodeValue = formatTimecode(frame, fps);
    });
  }, [playing, fps]);
  return (
    <span ref={ref} className={className}>
      {formatTimecode(currentFrame, fps)}
    </span>
  );
}
