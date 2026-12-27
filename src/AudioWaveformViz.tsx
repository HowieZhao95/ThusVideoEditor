"use client";

/**
 * AudioWaveformViz
 *
 * Renders an audio waveform visualization as an SVG background inside an
 * audio timeline clip. Works in two modes:
 *
 * 1. Real waveform — when `src` is provided, decodes the audio with the Web
 *    Audio API and generates 400 amplitude samples.
 * 2. Simulated waveform — when `src` is empty (e.g. Storybook fixtures),
 *    generates a convincing deterministic waveform seeded by `clipId`.
 *
 * Uses SVG with `preserveAspectRatio="none"` so it scales perfectly as the
 * clip is zoomed without re-decoding.
 */

import { corsMediaUrl } from "./lib/cors-media-url";
import { useEffect, useRef, useState } from "react";
import { DerivedMediaCache } from "./lib/derived-media-cache";
import { AUDIO_TRACK_COLOR } from "./types";

// ── Waveform cache (src → Float32Array-like samples) ────────────────────────
const waveformCache = new DerivedMediaCache<number[]>();

// ── Deterministic pseudo-random seeded by string ────────────────────────────
function seededRand(seed: string) {
  let h = 0xdeadbeef;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 0x9e3779b9);
    h ^= h >>> 16;
  }
  return () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return (h >>> 0) / 0x100000000;
  };
}

// Generates a realistic-looking simulated waveform (mix of harmonics)
function generateSimulatedWaveform(seed: string, count = 400): number[] {
  const rand = seededRand(seed);
  // Pre-roll the RNG to introduce variation based on seed
  for (let i = 0; i < 8; i++) rand();

  const f1 = 3 + rand() * 4;
  const f2 = 11 + rand() * 9;
  const f3 = 29 + rand() * 20;
  const f4 = 73 + rand() * 40;
  const p1 = rand() * Math.PI * 2;
  const p2 = rand() * Math.PI * 2;
  const p3 = rand() * Math.PI * 2;
  const p4 = rand() * Math.PI * 2;

  return Array.from({ length: count }, (_, i) => {
    const t = i / count;
    const noise = rand() * 0.08;
    const raw =
      0.38 * Math.abs(Math.sin(t * Math.PI * f1 * 2 + p1)) +
      0.26 * Math.abs(Math.sin(t * Math.PI * f2 * 2 + p2)) +
      0.20 * Math.abs(Math.sin(t * Math.PI * f3 * 2 + p3)) +
      0.08 * Math.abs(Math.sin(t * Math.PI * f4 * 2 + p4)) +
      noise;
    return Math.min(1, raw * 1.15);
  });
}

// Decode a real audio src into amplitude samples
async function decodeAudioWaveform(src: string, signal: AbortSignal, count = 400): Promise<number[]> {
  const { Input, UrlSource, AudioSampleSink, ALL_FORMATS } = await import("mediabunny");
  const url = new URL(corsMediaUrl(src), window.location.href);
  const maxCacheSize = 8 * 1024 * 1024;
  const source = new UrlSource(url, {
    maxCacheSize,
    parallelism: 1,
    getRetryDelay: () => null,
    async fetchFn(request, init) {
      signal.throwIfAborted();
      // Cancel requests waiting for headers, then let UrlSource own the stream.
      // Aborting a handed-off body can reject a background read after disposal.
      const pending = new AbortController();
      const cancel = () => pending.abort();
      signal.addEventListener("abort", cancel, { once: true });
      let response: Response;
      try {
        response = await fetch(request, {
          ...init,
          signal: init?.signal ? AbortSignal.any([pending.signal, init.signal]) : pending.signal,
        });
      } finally {
        signal.removeEventListener("abort", cancel);
      }
      if (response.status === 206) return response;
      // A small file served whole can stand in for the first range. Never let
      // a server ignoring Range switch the reader to an unbounded download.
      const size = Number(response.headers.get("content-length"));
      if (response.status !== 200 || !(size > 0 && size <= maxCacheSize) ||
          new Headers(init?.headers).get("range") !== "bytes=0-") {
        await response.body?.cancel();
        throw new Error("Range requests unavailable for waveform source");
      }
      return new Response(response.body, {
        status: 206,
        headers: { "content-length": String(size), "content-range": `bytes 0-${size - 1}/${size}` },
      });
    },
  }).ref();
  const input = new Input({ source, formats: ALL_FORMATS });
  let formatReady = false;
  try {
    signal.throwIfAborted();
    await input.getFormat();
    formatReady = true;
    signal.throwIfAborted();
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new Error("Audio track unavailable");
    signal.throwIfAborted();
    const duration = await track.computeDuration();
    signal.throwIfAborted();
    const samples = Math.min(count, 32);
    const positions = Array.from({ length: samples }, (_, index) => (index / samples) * duration);
    const peaks: number[] = [];
    for await (const sample of new AudioSampleSink(track).samplesAtTimestamps(positions)) {
      signal.throwIfAborted();
      if (!sample) { peaks.push(0); continue; }
      try {
        const channel = new Float32Array(sample.numberOfFrames);
        sample.copyTo(channel, { planeIndex: 0, format: "f32-planar" });
        let peak = 0;
        for (const value of channel) peak = Math.max(peak, Math.abs(value));
        peaks.push(Math.min(1, peak));
      } finally { sample.close(); }
    }
    if (!peaks.length) throw new Error("Audio samples unavailable");
    return Array.from({ length: count }, (_, index) => peaks[Math.min(peaks.length - 1, Math.floor(index * peaks.length / count))] ?? 0);
  } finally {
    // Input.dispose() assumes a successful format probe in Mediabunny 1.45.
    if (formatReady) input.dispose();
    else if (!source.freed) source.free();
  }
}

// ── SVG waveform path builder ────────────────────────────────────────────────
// viewBox = "0 0 400 100" — 400 samples, 100 height units, centered at y=50
// Each sample draws a vertical bar from (50 - amp*46) to (50 + amp*46)
function buildWaveformPath(amplitudes: number[]): string {
  return amplitudes
    .map((amp, i) => {
      const x = (i / amplitudes.length) * 400;
      const half = Math.max(0.5, amp * 46);
      return `M${x.toFixed(1)},${(50 - half).toFixed(1)}L${x.toFixed(1)},${(50 + half).toFixed(1)}`;
    })
    .join("");
}

// ── Public API ───────────────────────────────────────────────────────────────

export interface AudioWaveformVizProps {
  src: string;
  clipId: string;
  color?: string;
  /** Fade-in extent, 0–1 (proportion of clip width) */
  fadeInRatio?: number;
  /** Fade-out extent, 0–1 (proportion of clip width) */
  fadeOutRatio?: number;
}

export function AudioWaveformViz({
  src,
  clipId,
  color = AUDIO_TRACK_COLOR,
  fadeInRatio = 0,
  fadeOutRatio = 0,
}: AudioWaveformVizProps) {
  const [amplitudes, setAmplitudes] = useState<number[]>([]);
  const host = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const element = host.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => setVisible(entries.some((entry) => entry.isIntersecting)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    if (!src) { setAmplitudes(generateSimulatedWaveform(clipId)); return; }
    let active = true;
    setAmplitudes([]);
    const lease = waveformCache.acquire(src, (signal) => decodeAudioWaveform(src, signal));
    lease.promise.then((samples) => { if (active) setAmplitudes(samples); }).catch(() => { if (active) setAmplitudes([]); });
    return () => { active = false; lease.release(); };
  }, [src, clipId, visible]);

  if (amplitudes.length === 0) return <div ref={host} className="absolute inset-0" />;

  const path = buildWaveformPath(amplitudes);

  // Fade gradient ids — must be unique per clip to avoid SVG id collisions
  const gradId = `wf-grad-${clipId.replace(/[^a-zA-Z0-9]/g, "")}`;

  return (
    <div ref={host} className="absolute inset-0"><svg
      className="absolute inset-0 w-full h-full pointer-events-none"
      viewBox="0 0 400 100"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="0">
          {fadeInRatio > 0 && (
            <stop offset={`${fadeInRatio * 100}%`} stopColor={color} stopOpacity="0.3" />
          )}
          <stop offset={fadeInRatio > 0 ? `${fadeInRatio * 100}%` : "0%"} stopColor={color} stopOpacity="0.9" />
          <stop offset={fadeOutRatio > 0 ? `${(1 - fadeOutRatio) * 100}%` : "100%"} stopColor={color} stopOpacity="0.9" />
          {fadeOutRatio > 0 && (
            <stop offset="100%" stopColor={color} stopOpacity="0.3" />
          )}
        </linearGradient>
      </defs>
      <path
        d={path}
        stroke={`url(#${gradId})`}
        strokeWidth="1.6"
        fill="none"
        strokeLinecap="round"
      />
    </svg></div>
  );
}
