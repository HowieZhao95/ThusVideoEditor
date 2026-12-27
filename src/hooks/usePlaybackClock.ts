"use client";

/**
 * usePlaybackClock — transient playback position channel.
 *
 * During playback the Remotion Player drives itself; its frameupdate events
 * land HERE (plain zustand setState) instead of React state. UI that must
 * follow the playhead per-frame (timeline ruler line, timecode) subscribes
 * TRANSIENTLY (store.subscribe + direct DOM writes) — zero React re-renders
 * per frame. React state (`state.currentFrame`) only changes on scrub and on
 * the single commit when playback pauses.
 *
 * This is the same root fix as the camera-follow overlay (perf commit
 * fd97e26e6): per-frame motion is imperative, React owns resting state.
 */

import { create } from "zustand";

interface PlaybackClockState {
  frame: number;
}

export const usePlaybackClock = create<PlaybackClockState>(() => ({
  frame: 0,
}));

export function setPlaybackClockFrame(frame: number): void {
  usePlaybackClock.setState({ frame });
}

export function getPlaybackClockFrame(): number {
  return usePlaybackClock.getState().frame;
}

type Playhead = { currentFrame: number; isPlaying: boolean };
type SplitTarget = { from: number; duration: number } | null | undefined;

/** Read the frame at activation, even when the button has stayed enabled throughout playback. */
export function getSplitFrame(playhead: Playhead, clip: SplitTarget, clockFrame = getPlaybackClockFrame()) {
  const frame = playhead.isPlaying ? clockFrame : playhead.currentFrame;
  return clip && frame > clip.from && frame < clip.from + clip.duration ? frame : null;
}

/** Subscribe to eligibility only. Crossing a clip boundary updates the button, not every frame. */
export function useCanSplitAtPlayhead(playhead: Playhead, clip: SplitTarget) {
  return usePlaybackClock(({ frame }) => getSplitFrame(playhead, clip, frame) !== null);
}

/** Transient per-frame follower: calls `onFrame` outside React rendering. */
export function subscribePlaybackClock(
  onFrame: (frame: number) => void,
): () => void {
  return usePlaybackClock.subscribe((s) => onFrame(s.frame));
}
