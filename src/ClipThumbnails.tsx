"use client";

/**
 * ClipThumbnails
 *
 * Renders a filmstrip thumbnail background inside a video/image timeline clip.
 * - video type: filmstrip with perforations. Extracts real frames via HTMLVideoElement
 *   when src is provided; shows decorative placeholder otherwise.
 * - image type: tiles the image itself as the clip background.
 * - Other types: renders null (caller owns the background gradient).
 */

import { corsMediaUrl } from "./lib/cors-media-url";
import { useEffect, useRef, useState } from "react";
import { Film } from "lucide-react";
import type { Element } from "./types";
import { DerivedMediaCache } from "./lib/derived-media-cache";

// ── Module-level frame cache ─────────────────────────────────────────────────
const frameCache = new DerivedMediaCache<string[]>();

// ── Deterministic pseudo-random seeded by a string ──────────────────────────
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

// ── Filmstrip perforations ───────────────────────────────────────────────────
function Perforations({ width }: { width: number }) {
  const count = Math.ceil(width / 13);
  return (
    <div className="absolute left-0 right-0 h-[6px] flex items-center gap-[5px] px-[3px] overflow-hidden pointer-events-none">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="w-[7px] h-[4px] rounded-[1px] shrink-0 bg-black/70" />
      ))}
    </div>
  );
}

// ── Placeholder filmstrip for video without src ──────────────────────────────
function FilmstripPlaceholder({ width, height }: { width: number; height: number }) {
  const rand = seededRand(`film-${Math.round(width / 20)}`);
  const innerH = height - 12;
  const tileW = Math.round(innerH * 1.778);
  const count = Math.max(1, Math.ceil(width / tileW) + 1);

  return (
    <div
      className="absolute inset-0 overflow-hidden rounded-[3px]"
      style={{ background: "#0c0c14" }}
    >
      {/* Top perforations */}
      <div className="absolute top-0 left-0 right-0">
        <Perforations width={width} />
      </div>

      {/* Frame tiles */}
      <div className="absolute left-0 right-0 flex overflow-hidden" style={{ top: 6, bottom: 6, height: innerH }}>
        {Array.from({ length: count }).map((_, i) => (
          <div
            key={i}
            className="shrink-0 h-full border-r border-white/[0.06] flex items-center justify-center"
            style={{
              width: tileW,
              background: `hsl(${220 + rand() * 25},${20 + rand() * 15}%,${5 + rand() * 9}%)`,
            }}
          >
            <Film
              className="text-white/[0.06] pointer-events-none"
              style={{ width: innerH * 0.38, height: innerH * 0.38 }}
              strokeWidth={1}
            />
          </div>
        ))}
      </div>

      {/* Bottom perforations */}
      <div className="absolute bottom-0 left-0 right-0">
        <Perforations width={width} />
      </div>
    </div>
  );
}

// ── Frame extraction ─────────────────────────────────────────────────────────
async function extractVideoFrames(
  src: string,
  count: number,
  thumbW: number,
  thumbH: number,
  trimStartSec: number,
  durationSec: number,
  signal: AbortSignal,
): Promise<string[]> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    // crossOrigin only needed for cross-origin src; for same-origin (Storybook
    // local assets) omitting it avoids the preflight that can block canvas reads.
    const readUrl = corsMediaUrl(src);
    if (readUrl !== src || (src.startsWith("http") && !src.includes(window.location.hostname))) {
      video.crossOrigin = "anonymous";
    }
    video.preload = "metadata";
    video.muted = true;

    const canvas = document.createElement("canvas");
    canvas.width = thumbW;
    canvas.height = thumbH;
    const ctx = canvas.getContext("2d");
    if (!ctx) { resolve([]); return; }

    const cleanup = () => { video.pause(); video.removeAttribute("src"); video.load(); };
    const abort = () => { cleanup(); resolve([]); };
    signal.addEventListener("abort", abort, { once: true });
    const finish = (result: string[]) => { signal.removeEventListener("abort", abort); cleanup(); resolve(result); };
    const frames: string[] = [];
    let index = 0;
    const interval = durationSec / Math.max(count, 1);

    const seekNext = () => {
      if (index >= count || index > 30) { finish(frames); return; }
      const t = trimStartSec + index * interval + interval * 0.1;
      video.currentTime = Math.min(t, (video.duration || 999) - 0.05);
    };

    video.addEventListener("loadedmetadata", seekNext, { once: true });
    video.addEventListener("seeked", () => {
      try {
        ctx.drawImage(video, 0, 0, thumbW, thumbH);
        frames.push(canvas.toDataURL("image/jpeg", 0.55));
      } catch { /* tainted canvas — skip */ }
      index++;
      seekNext();
    });
    video.addEventListener("error", () => finish(frames));

    video.src = readUrl;
  });
}

// ── Public API ───────────────────────────────────────────────────────────────

export interface ClipThumbnailsProps {
  elementType: Element["type"];
  src: string;
  clipWidth: number;
  clipHeight: number;
  fps: number;
  trimStart?: number;   // in frames
  durationFrames: number;
}

export function ClipThumbnails({
  elementType,
  src,
  clipWidth,
  clipHeight,
  fps,
  trimStart = 0,
  durationFrames,
}: ClipThumbnailsProps) {
  // ── Image: tile the image as background ───────────────────────────────────
  if (elementType === "image") {
    if (!src) {
      return (
        <div
          className="absolute inset-0 rounded-[3px]"
          style={{
            background: "#111",
            backgroundImage: "repeating-linear-gradient(45deg,transparent,transparent 8px,rgba(255,255,255,0.02) 8px,rgba(255,255,255,0.02) 16px)",
          }}
        />
      );
    }
    return (
      <div
        className="absolute inset-0 rounded-[3px]"
        style={{
          backgroundImage: `url("${src}")`,
          backgroundSize: `${clipHeight * 1.78}px ${clipHeight}px`,
          backgroundRepeat: "repeat-x",
          backgroundPosition: "center",
          opacity: 0.9,
        }}
      />
    );
  }

  // ── Video: filmstrip ──────────────────────────────────────────────────────
  if (elementType === "video") {
    return (
      <VisibleVideoFilmstrip
        src={src}
        clipWidth={clipWidth}
        clipHeight={clipHeight}
        fps={fps}
        trimStart={trimStart}
        durationFrames={durationFrames}
      />
    );
  }

  return null;
}

function VisibleVideoFilmstrip(props: { src: string; clipWidth: number; clipHeight: number; fps: number; trimStart: number; durationFrames: number }) {
  const host = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const element = host.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => setVisible(entries.some((entry) => entry.isIntersecting)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return <div ref={host} className="absolute inset-0">{visible ? <VideoFilmstrip {...props} /> : <FilmstripPlaceholder width={props.clipWidth} height={props.clipHeight} />}</div>;
}

function VideoFilmstrip({
  src,
  clipWidth,
  clipHeight,
  fps,
  trimStart,
  durationFrames,
}: {
  src: string;
  clipWidth: number;
  clipHeight: number;
  fps: number;
  trimStart: number;
  durationFrames: number;
}) {
  const innerH = clipHeight - 12;
  const thumbH = innerH;
  const thumbW = Math.round(thumbH * 1.778);
  const tileCount = Math.max(1, Math.ceil(clipWidth / thumbW) + 2);

  const [frames, setFrames] = useState<string[]>([]);
  useEffect(() => {
    if (!src) return;
    let active = true;
    setFrames([]);
    const cacheKey = `${src}:${tileCount}:${trimStart}:${durationFrames}:${fps}:${thumbW}x${thumbH}`;
    const lease = frameCache.acquire(cacheKey, (signal) => extractVideoFrames(src, tileCount, thumbW, thumbH, trimStart / fps, durationFrames / fps, signal));
    lease.promise.then((value) => { if (active) setFrames(value); }).catch(() => { if (active) setFrames([]); });
    return () => { active = false; lease.release(); };
  }, [src, tileCount, trimStart, durationFrames, fps, thumbW, thumbH]);

  if (!src || frames.length === 0) {
    return <FilmstripPlaceholder width={clipWidth} height={clipHeight} />;
  }

  return (
    <div
      className="absolute inset-0 overflow-hidden rounded-[3px]"
      style={{ background: "#0c0c14" }}
    >
      <div className="absolute top-0 left-0 right-0">
        <Perforations width={clipWidth} />
      </div>
      <div
        className="absolute left-0 right-0 flex overflow-hidden"
        style={{ top: 6, bottom: 6, height: innerH }}
      >
        {Array.from({ length: tileCount }).map((_, i) => {
          const frame = frames[i % frames.length];
          return (
            <img
              key={i}
              src={frame}
              alt=""
              draggable={false}
              style={{ width: thumbW, height: thumbH, flexShrink: 0 }}
              className="object-cover"
            />
          );
        })}
      </div>
      <div className="absolute bottom-0 left-0 right-0">
        <Perforations width={clipWidth} />
      </div>
    </div>
  );
}
