/**
 * track-segments
 *
 * Pure timeline → render-plan builder for ConfigDriven compositions.
 *
 * Clips on one track render either standalone or — when gaplessly adjacent
 * and the later clip declares a transition — as a chain that maps 1:1 onto
 * Remotion's <TransitionSeries>. Chain timing convention: a transition of T
 * frames EXTENDS the previous clip by T frames (it keeps playing under the
 * transition) while the next clip starts exactly at its configured `from`.
 *
 *   sequenceDurations[i] = clips[i].duration + (transitions[i]?.duration ?? 0)
 *   TransitionSeries entry offset of clip i+1
 *     = Σ sequenceDurations[0..i] − Σ transitions[0..i].duration
 *     = clips[i+1].from − chain.from   ✓
 */

import type { Transition } from "../types";

export interface TimelineClip {
  id: string;
  from: number;
  duration: number;
  /** Transition INTO this clip (from the previous clip on the same track). */
  transition?: Transition;
}

export interface ChainSegment {
  kind: "chain";
  clips: TimelineClip[];
  /** transitions[i] sits between clips[i] and clips[i+1]; length = clips.length − 1. */
  transitions: Transition[];
  /** Remotion sequence duration per clip (clip duration + outgoing transition). */
  sequenceDurations: number[];
  from: number;
  totalDuration: number;
}

export interface SingleSegment {
  kind: "single";
  clip: TimelineClip;
}

export type TrackSegment = ChainSegment | SingleSegment;

/** Two clips join when the next starts exactly where the previous ends. */
function isAdjacent(prev: TimelineClip, next: TimelineClip): boolean {
  return Math.abs(prev.from + prev.duration - next.from) < 1;
}

/**
 * Clamp a transition so it satisfies TransitionSeries' invariant (strictly
 * shorter than both neighbouring sequences). Returns null → hard cut.
 */
export function clampTransition(
  transition: Transition | undefined,
  prev: TimelineClip,
  next: TimelineClip
): Transition | null {
  if (!transition || transition.type === "none") return null;
  const maxDuration = Math.min(
    transition.duration,
    prev.duration - 1,
    next.duration - 1
  );
  if (maxDuration < 1) return null;
  return maxDuration === transition.duration
    ? transition
    : { ...transition, duration: maxDuration };
}

export function buildTrackSegments(clips: TimelineClip[]): TrackSegment[] {
  const sorted = [...clips].sort(
    (a, b) => a.from - b.from || a.id.localeCompare(b.id)
  );
  const segments: TrackSegment[] = [];

  let chain: TimelineClip[] = [];
  let chainTransitions: Transition[] = [];

  const flush = () => {
    if (chain.length === 0) return;
    if (chain.length === 1) {
      segments.push({ kind: "single", clip: chain[0] });
    } else {
      const sequenceDurations = chain.map(
        (c, i) => c.duration + (chainTransitions[i]?.duration ?? 0)
      );
      const totalDuration = chain.reduce((sum, c) => sum + c.duration, 0);
      segments.push({
        kind: "chain",
        clips: chain,
        transitions: chainTransitions,
        sequenceDurations,
        from: chain[0].from,
        totalDuration,
      });
    }
    chain = [];
    chainTransitions = [];
  };

  for (const clip of sorted) {
    const prev = chain[chain.length - 1];
    const joined = prev ? clampTransition(clip.transition, prev, clip) : null;
    if (prev && joined && isAdjacent(prev, clip)) {
      chainTransitions.push(joined);
      chain.push(clip);
    } else {
      flush();
      chain = [clip];
    }
  }
  flush();

  return segments;
}
