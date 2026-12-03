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

/** Transient per-frame follower: calls `onFrame` outside React rendering. */
export function subscribePlaybackClock(
  onFrame: (frame: number) => void,
): () => void {
  return usePlaybackClock.subscribe((s) => onFrame(s.frame));
}
