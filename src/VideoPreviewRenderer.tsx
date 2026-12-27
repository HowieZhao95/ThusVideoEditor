"use client";

/**
 * VideoPreviewRenderer — browser-native HTML/DOM compositor for VideoEditor Lite.
 *
 * Drives its own RAF playback loop (calls setPlaybackClockFrame so the timeline
 * ruler + timecode stay in sync without React state per frame). Elements are
 * positioned as absolute DOM nodes inside a virtual compositor div that is
 * CSS-scaled to fit the container.
 *
 * Animation and transition presentation is shared with browser WebM export.
 */

import { LoaderCircle } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { PreviewPlaybackState } from "./VideoEditor";
import { setPlaybackClockFrame } from "./hooks/usePlaybackClock";
import { observePreviewBuffering } from "./lib/preview-buffering";
import { corsMediaUrl } from "./lib/cors-media-url";
import type { AudioTrack, Element } from "./types";
import { isGifSource } from "./lib/timeline-gif";
import { TimelineGifImage } from "./timeline-gif-image";
import { MediaEffectCanvas } from "./media-effect-canvas";
import { needsEffectCanvas, withTransitionEffect } from "./lib/clip-effects";
import { paintTransitionArt, type TransitionArt } from "./lib/transition-art";
import { stabilizedClip } from "./lib/stabilized-crop";
import { componentRegistry } from "./componentRegistry";
import { createVideoLayerZIndexMap, getPresentationZIndex } from "./lib/video-layer-order";
import { getVideoElementPresentation, videoElementPresentationStyle, type VideoElementPresentation } from "./lib/video-element-presentation";
import { resolveSubtitleElement } from "./lib/subtitle-style";
import { sourceCropGeometry } from "./lib/source-crop-geometry";
import { sourceFrameSeekTime, releaseSourceFrameReader } from "./lib/source-frame-seek";
import { audioGainAtFrame, audioSourceTime, withMutedTrackVolumes } from "./lib/track-audio";
import { connectPreviewAudio } from "./lib/preview-audio-gain";
import { useVideoPreviewProxies } from "./hooks/use-video-preview-proxies";
import type { VideoExportSink } from "./lib/video-export-stream";

export interface OverlayRenderParams {
  scale: number;
  offsetX: number;
  offsetY: number;
  currentFrame: number;
}

// Compatibility reader; rendering consumes the complete shared presentation.
export function getElementOpacity(el: Element, frame: number): number {
  return getVideoElementPresentation(el, frame, 30).opacity;
}

// ── Video element — manages its own HTMLVideoElement time sync ────────────────
function VideoElementNode({
  el,
  frame,
  isPlaying,
  fps,
  zIndex,
  presentation,
  previewRate,
  proxySrc,
  onSourceLoaded,
  planned,
  hasAudio,
  previewScale,
}: {
  el: Extract<Element, { type: "video" }>;
  frame: number;
  isPlaying: boolean;
  fps: number;
  zIndex: number;
  presentation: VideoElementPresentation;
  previewRate: number;
  proxySrc?: string;
  onSourceLoaded?: (id: string, src: string) => void;
  planned: boolean;
  hasAudio?: boolean;
  previewScale: number;
}) {
  const filtered = needsEffectCanvas(el);
  const displaySrc = filtered ? corsMediaUrl(proxySrc || el.src) : proxySrc || el.src;
  const usingProxy = Boolean(proxySrc && proxySrc !== el.src);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [sourceSize, setSourceSize] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => setSourceSize(null), [displaySrc]);
  const isActive = presentation.visible || !!presentation.audioOnly;
  const prevPlayingRef = useRef(isPlaying);
  const tailTokenRef = useRef<object | null>(null);
  useEffect(() => { tailTokenRef.current = null; }, [displaySrc]);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const prewarm = () => { if (planned && !isActive) video.currentTime = (el.trimStart ?? 0) / fps; };
    video.addEventListener("loadedmetadata", prewarm);
    if (video.readyState >= 1) prewarm();
    return () => video.removeEventListener("loadedmetadata", prewarm);
  }, [displaySrc, el.trimStart, fps, isActive, planned]);
  useEffect(() => { const video = videoRef.current; return () => { if (video) { video.pause(); releaseSourceFrameReader(video); } }; }, [displaySrc]);

  // Play/pause when isPlaying toggles — only acts on clips already active at that moment
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !el.src) return;
    const justStarted = isPlaying && !prevPlayingRef.current;
    const justStopped = !isPlaying && prevPlayingRef.current;
    prevPlayingRef.current = isPlaying;

    if (justStarted && isActive) {
      const t = Math.max(0, ((frame - el.from) * (el.playbackRate ?? 1) + (el.trimStart ?? 0)) / fps);
      if (!Number.isFinite(v.duration) || t < v.duration) {
        v.currentTime = t;
        v.play().catch(() => {});
      }
    } else if (justStopped) {
      v.pause();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying]);

  // Per-frame: volume gate, scrub, and lazy-start when crossing el.from during playback.
  // NOTE: <video> is NEVER unmounted (see render below) so the browser can preload the
  // file before the clip becomes active. Unmounting → remounting was the root cause of
  // audio silence on the second clip: the element hadn't loaded yet when play() was called.
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !el.src) return;

    if (!isActive) {
      // Outside active range: silence and pause. Never seek here — let the active-range
      // branch handle position when the clip next becomes active.
      v.volume = 0;
      if (!v.paused) v.pause();
      return;
    }

    // Visual transitions can extend the picture, but the source's original
    // audio ends at the configured cut rather than leaking into the next clip.
    v.volume = frame < el.from + el.duration ? (el.volume ?? 1) : 0;
    v.preservesPitch = el.preservePitch ?? false;
    v.playbackRate = (el.playbackRate ?? 1) * previewRate;

    if (isPlaying) {
      // Lazy-start: playhead just crossed el.from while already playing.
      // The isPlaying-toggle effect only fires on pause→play, so clips that
      // were inactive at that moment never get started — this covers them.
      const t = Math.max(0, ((frame - el.from) * (el.playbackRate ?? 1) + (el.trimStart ?? 0)) / fps);
      if (Number.isFinite(v.duration) && t >= v.duration) {
        if (!v.paused) v.pause();
        if (!tailTokenRef.current) {
          const token = {};
          tailTokenRef.current = token;
          sourceFrameSeekTime(v, displaySrc, Number.POSITIVE_INFINITY).then((lastFrame) => {
            if (tailTokenRef.current === token) v.currentTime = lastFrame;
          }).catch(() => { if (tailTokenRef.current === token) v.currentTime = Math.max(0, v.duration - 0.000001); });
        }
        return;
      }
      tailTokenRef.current = null;
      if (v.paused) {
        v.currentTime = t;
        v.play().catch(() => {});
      } else if (!v.seeking && v.readyState >= v.HAVE_FUTURE_DATA && Math.abs(v.currentTime - t) > 0.34) {
        // Drift / stall correction: a freshly-mounted clip (e.g. the 2nd half
        // of a split) often can't decode its mid-source seek target yet, so it
        // stalls or restarts from 0 while the playhead keeps moving. Re-seeking
        // when the element drifts past the playhead lets the preloading clip
        // catch up instead of freezing. (~10 frames tolerance keeps normal
        // playback smooth — the video plays on its own clock within that band.)
        v.currentTime = t;
        if (v.paused) v.play().catch(() => {});
      }
    }
  }, [frame, isPlaying, isActive, el.volume, el.from, el.trimStart, el.playbackRate, el.preservePitch, fps, el.src, previewRate]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !el.src || isPlaying || !isActive) return;
    let current = true;
    const sourceTime = Math.max(0, ((frame - el.from) * (el.playbackRate ?? 1) + (el.trimStart ?? 0)) / fps);
    sourceFrameSeekTime(video, displaySrc, sourceTime, !!el.retimeSource).then((time) => {
      if (current) video.currentTime = time;
    }).catch(() => { if (current) video.currentTime = sourceTime; });
    return () => { current = false; };
  }, [displaySrc, el.from, el.trimStart, el.playbackRate, el.retimeSource, frame, fps, isActive, isPlaying]);

  // No src → nothing to render (but still return a placeholder to maintain key stability)
  if (!el.src) return null;

  const geometry = el.sourceCrop && sourceSize ? sourceCropGeometry(sourceSize, { width: el.width, height: el.height }, el.sourceCrop, el.objectFit ?? "cover") : null;
  const effectSurface = filtered && presentation.visible && <MediaEffectCanvas source={videoRef} clip={el} scale={previewScale} fps={fps}
    time={(frame - el.from) / fps} style={{ position: "absolute", left: el.x, top: el.y, width: el.width, height: el.height, ...videoElementPresentationStyle(el, presentation), zIndex, pointerEvents: "none" }} />;
  const video = (
    // biome-ignore lint/a11y/useMediaCaption: preview-only
    <video ref={videoRef} crossOrigin={filtered ? "anonymous" : undefined} src={displaySrc} data-clip-id={el.id} data-preview-active={isActive} muted={usingProxy} playsInline preload="auto" loop={el.loop}
      onLoadedMetadata={(event) => { setSourceSize({ width: event.currentTarget.videoWidth, height: event.currentTarget.videoHeight }); onSourceLoaded?.(el.id, el.src); }}
      style={el.sourceCrop ? { position: "absolute", visibility: filtered ? "hidden" : undefined, left: geometry?.media.x ?? 0, top: geometry?.media.y ?? 0, width: geometry?.media.width ?? el.width, height: geometry?.media.height ?? el.height, maxWidth: "none", maxHeight: "none", pointerEvents: "none" } : {
        position: "absolute", left: el.x, top: el.y, width: el.width, height: el.height, maxWidth: "none", maxHeight: "none",
        visibility: filtered ? "hidden" : undefined,
        ...videoElementPresentationStyle(el, presentation), objectFit: el.objectFit ?? "cover", zIndex, pointerEvents: "none", display: isActive ? "block" : "none",
      }} />
  );
  const sourceAudio = planned && usingProxy && hasAudio !== false && (el.volume ?? 1) > 0 ? <AudioTrackNode at={{ id: el.id, name: el.name, src: el.src, from: el.from, duration: el.duration, trimStart: el.trimStart ?? 0, playbackRate: el.playbackRate ?? 1, volume: el.volume ?? 1, fadeIn: 0, fadeOut: 0, loop: el.loop, preservePitch: el.preservePitch }} frame={frame} isPlaying={isPlaying} fps={fps} previewRate={previewRate} /> : null;
  if (!el.sourceCrop) return <>{sourceAudio}{video}{effectSurface}</>;
  return <>{sourceAudio}<div style={{ position: "absolute", left: el.x, top: el.y, width: el.width, height: el.height, ...videoElementPresentationStyle(el, presentation), zIndex, overflow: "hidden", pointerEvents: "none", display: isActive ? "block" : "none" }}>
    <div style={{ position: "absolute", left: geometry?.viewport.x ?? 0, top: geometry?.viewport.y ?? 0, width: geometry?.viewport.width ?? el.width, height: geometry?.viewport.height ?? el.height, overflow: "hidden" }}>{video}</div>
  </div>{effectSurface}</>;

}

function TransitionArtLayer({ art, element, scale, zIndex }: { art: TransitionArt; element: Element; scale: number; zIndex: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const density = Math.min(1, Math.max(0.01, scale) * (globalThis.devicePixelRatio || 1));
  const width = Math.max(1, Math.round(element.width * density)), height = Math.max(1, Math.round(element.height * density));
  useLayoutEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    paintTransitionArt(ctx, { width, height }, art);
  }, [art, width, height]);
  return <canvas ref={ref} width={width} height={height} aria-hidden="true" style={{ position: "absolute",
    left: element.x, top: element.y, width: element.width, height: element.height, zIndex, pointerEvents: "none" }} />;
}

function ImageElementNode({ el, presentation, zIndex, timeMs, previewScale }: { timeMs: number; previewScale: number; el: Extract<Element, { type: "image" }>; presentation: VideoElementPresentation; zIndex: number }) {
  const imageRef = useRef<HTMLImageElement>(null);
  const [sourceSize, setSourceSize] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => setSourceSize(null), [el.src]);
  const geometry = el.sourceCrop && sourceSize ? sourceCropGeometry(sourceSize, { width: el.width, height: el.height }, el.sourceCrop, el.objectFit ?? "cover") : null;
  if (needsEffectCanvas(el)) {
    const style: React.CSSProperties = { position: "absolute", left: el.x, top: el.y, width: el.width, height: el.height,
      ...videoElementPresentationStyle(el, presentation), zIndex, pointerEvents: "none" };
    if (isGifSource(el.src)) return <TimelineGifImage src={el.src} name={el.name} timeMs={timeMs} style={style} effectClip={el} previewScale={previewScale} />;
    return <><img ref={imageRef} crossOrigin="anonymous" src={corsMediaUrl(el.src)} alt="" draggable={false} style={{ position: "absolute", visibility: "hidden", width: 1, height: 1 }} />
      <MediaEffectCanvas source={imageRef} clip={el} scale={previewScale} time={el.effects?.length ? timeMs / 1000 : 0} style={style} /></>;
  }
  const style: React.CSSProperties = el.sourceCrop ? { position: "absolute", left: geometry?.media.x ?? 0, top: geometry?.media.y ?? 0, width: geometry?.media.width ?? el.width, height: geometry?.media.height ?? el.height, maxWidth: "none", maxHeight: "none", pointerEvents: "none" } : { position: "absolute", left: el.x, top: el.y, width: el.width, height: el.height, maxWidth: "none", maxHeight: "none", ...videoElementPresentationStyle(el, presentation), objectFit: el.objectFit ?? "cover", zIndex, pointerEvents: "none" };
  const image = isGifSource(el.src)
    ? <TimelineGifImage src={el.src} name={el.name} timeMs={timeMs} style={style} onDimensions={setSourceSize} />
    : <img src={el.src} alt={el.name} draggable={false} onLoad={event => setSourceSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} style={style} />;
  if (!el.sourceCrop) return image;
  return <div style={{ position: "absolute", left: el.x, top: el.y, width: el.width, height: el.height, ...videoElementPresentationStyle(el, presentation), zIndex, overflow: "hidden", pointerEvents: "none" }}><div style={{ position: "absolute", left: geometry?.viewport.x ?? 0, top: geometry?.viewport.y ?? 0, width: geometry?.viewport.width ?? el.width, height: geometry?.viewport.height ?? el.height, overflow: "hidden" }}>{image}</div></div>;
}

// ── Audio track — hidden <audio> element that plays in sync with playhead ─────
function AudioTrackNode({
  at,
  frame,
  isPlaying,
  fps,
  previewRate,
}: {
  at: AudioTrack;
  frame: number;
  isPlaying: boolean;
  fps: number;
  previewRate: number;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const gainRoute = useRef<ReturnType<typeof connectPreviewAudio>>(null);
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const route = connectPreviewAudio(audio);
    gainRoute.current = route;
    return () => { route?.disconnect(); gainRoute.current = null; };
  }, []);
  useEffect(() => { if (isPlaying) gainRoute.current?.resume(); }, [isPlaying]);
  const isActive = frame >= at.from && frame < at.from + at.duration;
  const prevPlayingRef = useRef(isPlaying);
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const prewarm = () => { if (!isActive) audio.currentTime = (at.trimStart ?? 0) / fps; };
    audio.addEventListener("loadedmetadata", prewarm);
    if (audio.readyState >= 1) prewarm();
    return () => audio.removeEventListener("loadedmetadata", prewarm);
  }, [at.src, at.trimStart, fps, isActive]);
  useEffect(() => { const audio = audioRef.current; return () => audio?.pause(); }, []);

  // Start / stop when isPlaying toggles
  useEffect(() => {
    const a = audioRef.current;
    if (!a || !at.src) return;
    const justStarted = isPlaying && !prevPlayingRef.current;
    const justStopped = !isPlaying && prevPlayingRef.current;
    prevPlayingRef.current = isPlaying;

    if (justStarted && isActive && (at.volume ?? 1) > 0) {
      const t = audioSourceTime(at, frame, fps, a.duration);
      a.currentTime = t;
      a.play().catch(() => {});
    } else if (justStopped) {
      a.pause();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying]);

  // Per-frame: sync position, volume envelope, and lazy-start when entering active range
  useEffect(() => {
    const a = audioRef.current;
    if (!a || !at.src) return;

    if (!isActive) {
      a.pause();
      return;
    }
    if ((at.volume ?? 1) === 0) {
      a.pause();
      a.volume = 0;
      const t = audioSourceTime(at, frame, fps, a.duration);
      if (Math.abs(a.currentTime - t) > 0.5 / fps) a.currentTime = t;
      return;
    }

    // Apply volume envelope (base volume × fade-in/out)
    const gain = audioGainAtFrame(at, frame);
    if (gainRoute.current) {
      a.volume = 1;
      gainRoute.current.gain.gain.value = gain;
    } else {
      a.volume = Math.min(1, gain);
    }

    if (isPlaying) {
      // If we just crossed into the active range during playback, start the clip.
      const t = audioSourceTime(at, frame, fps, a.duration);
      if (a.paused) {
        a.currentTime = t;
        a.play().catch(() => {});
      } else if (!a.seeking && a.readyState >= a.HAVE_FUTURE_DATA && Math.abs(a.currentTime - t) > 0.4) {
        // Drift / stall correction (e.g. the 2nd half of a split audio clip
        // whose fresh element cannot decode its mid-source seek target yet).
        a.currentTime = t;
      }
    } else {
      // Scrub: keep position in sync
      const t = audioSourceTime(at, frame, fps, a.duration);
      if (Math.abs(a.currentTime - t) > 0.5 / fps) a.currentTime = t;
    }
  }, [frame, isPlaying, isActive, at, fps]);

  // Playback rate
  useEffect(() => {
    const a = audioRef.current;
    if (a) {
      a.preservesPitch = at.preservePitch ?? false;
      a.playbackRate = (at.playbackRate ?? 1) * previewRate;
    }
  }, [at.playbackRate, at.preservePitch, previewRate]);

  if (!at.src) return null;

  return (
    // biome-ignore lint/a11y/useMediaCaption: background audio track
    <audio
      ref={audioRef}
      src={corsMediaUrl(at.src)}
      data-preview-active={isActive && (at.volume ?? 1) > 0}
      crossOrigin="anonymous"
      loop={at.loop}
      preload="auto"
      style={{ display: "none" }}
    />
  );
}

// ── Main renderer ─────────────────────────────────────────────────────────────
export function VideoPreviewRenderer({
  previewMuted,
  config,
  isPlaying,
  currentFrame,
  totalFrames,
  onFrameUpdate,
  onPlayingChange,
  overlayRender,
  proxyUrls,
  openPreviewOutput,
}: PreviewPlaybackState & { overlayRender?: (params: OverlayRenderParams) => ReactNode; proxyUrls?: ReadonlyMap<string, string>; openPreviewOutput?: () => Promise<VideoExportSink & { finish(): Promise<string> }> }) {
  // Runtime-only audio projection shared with export; saved clip volumes remain intact.
  // The projection depends only on source arrays. A caller may create a fresh
  // config wrapper every frame; retaining projected arrays preserves the shared
  // transition plan until the document or mute state actually changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const mutedProjection = useMemo(() => previewMuted ? {
    elements: config.elements.map(el => el.type === "video" ? { ...el, volume: 0 } : el),
    audioTracks: config.audioTracks?.map(a => ({ ...a, volume: 0 })),
  } : withMutedTrackVolumes(config), [config.elements, config.audioTracks, config.tracks, previewMuted]);
  config = { ...config, elements: mutedProjection.elements, audioTracks: mutedProjection.audioTracks };
  const containerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [renderFrame, setRenderFrame] = useState(currentFrame);
  const [buffering, setBuffering] = useState(false);
  const generatedProxyUrls = useVideoPreviewProxies(config, renderFrame, openPreviewOutput);

  const rafRef = useRef<number | undefined>(undefined);
  const startTimeRef = useRef(0);
  const startFrameRef = useRef(0);
  const timingRef = useRef({ fps: config.fps, rate: config.playbackRate, totalFrames });
  timingRef.current = { fps: config.fps, rate: config.playbackRate, totalFrames };

  // ── Measure container → compute scale ──────────────────────────────────────
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      const s = Math.min(width / config.width, height / config.height);
      setScale(s);
      setOffsetX((width - config.width * s) / 2);
      setOffsetY((height - config.height * s) / 2);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [config.width, config.height]);

  // ── RAF playback loop ───────────────────────────────────────────────────────
  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
      setRenderFrame(currentFrame);
      return;
    }

    if (!containerRef.current) return;
    const media = observePreviewBuffering(containerRef.current, setBuffering);
    startTimeRef.current = performance.now();
    startFrameRef.current = currentFrame;

    const tick = (now: number) => {
      const elapsed = media.playedMilliseconds(startTimeRef.current, now) / 1000;
      startTimeRef.current = now;
      if (elapsed === 0) {
        rafRef.current = requestAnimationFrame(tick);
        return;
      }
      startFrameRef.current += elapsed * timingRef.current.fps * timingRef.current.rate;
      const frame = Math.min(
        Math.floor(startFrameRef.current),
        timingRef.current.totalFrames - 1,
      );

      setPlaybackClockFrame(frame);
      setRenderFrame(frame);

      if (frame >= timingRef.current.totalFrames - 1) {
        onPlayingChange(false);
        onFrameUpdate(timingRef.current.totalFrames - 1);
        return;
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
      media.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, currentFrame]);

  const fps = config.fps;

  // Track z-order: tracks at the TOP of the timeline render on top.
  // config.tracks is ordered top-to-bottom in the timeline UI, so index 0 is
  // the topmost track and gets the HIGHEST z-index. We reverse the mapping:
  const trackZIndexMap = createVideoLayerZIndexMap(config.tracks, config.elements.length);
  const presentations = config.elements.map((element) =>
    getVideoElementPresentation(resolveSubtitleElement(element, config.subtitleStyle), renderFrame, fps, config)
  );
  // Keep all currently visible overlap participants plus one upcoming source
  // per track so the next cut can prepare its decoder ahead of time.
  const nextVideoByTrack = new Map<string | undefined, number>();
  config.elements.forEach((element, index) => {
    if (element.type !== "video" || element.from <= renderFrame) return;
    const previous = nextVideoByTrack.get(element.trackId);
    if (previous === undefined || config.elements[previous].from > element.from) nextVideoByTrack.set(element.trackId, index);
  });
  const nextAudioByTrack = new Map<string | undefined, AudioTrack>();
  for (const audio of config.audioTracks ?? []) {
    if (audio.from <= renderFrame || (audio.volume ?? 1) === 0) continue;
    const previous = nextAudioByTrack.get(audio.trackId);
    if (!previous || previous.from > audio.from) nextAudioByTrack.set(audio.trackId, audio);
  }
  const nextVideoIds = new Set(nextVideoByTrack.values());
  const recentVideos = useRef(new Map<string, { id: string; src: string; displaySrc: string; loaded: boolean }>());
  const nextRecentVideos = new Map(recentVideos.current);
  const videoPlan: Array<{ key: string; index: number }> = [];
  const proxyUrl = (src: string) => proxyUrls ? proxyUrls.get(src) : generatedProxyUrls.get(src)?.url;
  const scheduled = config.elements.flatMap((element, index) => element.type === "video" && (presentations[index].visible || presentations[index].audioOnly || nextVideoIds.has(index)) ? [{ element, index }] : []);
  const assigned = new Map<number, string>();
  const plannedKeys = new Set<string>();
  for (const { element, index } of scheduled) {
    const match = [...nextRecentVideos].find(([key, entry]) => !plannedKeys.has(key) && entry.id === element.id && entry.src === element.src);
    if (match) { assigned.set(index, match[0]); plannedKeys.add(match[0]); }
  }
  for (const { element, index } of scheduled) {
    let key = assigned.get(index);
    if (!key) {
      key = [...nextRecentVideos].find(([candidate, entry]) => !plannedKeys.has(candidate) && entry.src === element.src)?.[0];
      if (!key) { let slot = 0; do { key = JSON.stringify([element.src, slot++]); } while (plannedKeys.has(key) || nextRecentVideos.has(key)); }
      plannedKeys.add(key);
    }
    const displaySrc = proxyUrl(element.src) || element.src;
    const previous = nextRecentVideos.get(key);
    nextRecentVideos.delete(key);
    nextRecentVideos.set(key, { id: element.id, src: element.src, displaySrc, loaded: previous?.displaySrc === displaySrc && previous.loaded });
    videoPlan.push({ key, index });
  }
  for (const [key, entry] of [...nextRecentVideos.entries()].reverse()) {
    if (plannedKeys.has(key)) continue;
    const index = config.elements.findIndex((element) => element.type === "video" && element.id === entry.id && element.src === entry.src && (proxyUrl(element.src) || element.src) === entry.displaySrc);
    if (!entry.loaded || index < 0 || videoPlan.length >= 6) { nextRecentVideos.delete(key); continue; }
    videoPlan.push({ key, index });
  }
  useLayoutEffect(() => {
    for (const [key, entry] of nextRecentVideos) {
      const committed = recentVideos.current.get(key);
      if (committed?.loaded && committed.displaySrc === entry.displaySrc && committed.src === entry.src) entry.loaded = true;
    }
    recentVideos.current = nextRecentVideos;
  });
  const nextAudioIds = new Set([...nextAudioByTrack.values()].map((audio) => audio.id));

  return (
    <div
      ref={containerRef}
      aria-busy={buffering || undefined}
      className="relative w-full h-full overflow-hidden select-none"
      style={{
        background: config.backgroundImage && !isGifSource(config.backgroundImage)
          ? `url(${config.backgroundImage}) center/cover no-repeat`
          : (config.background ?? "#0a0a0a"),
      }}
    >
      {/* Virtual compositor — always config.width × config.height, scaled to fit */}
      <div
        style={{
          position: "absolute",
          width: config.width,
          height: config.height,
          transformOrigin: "top left",
          transform: `translate(${offsetX}px, ${offsetY}px) scale(${scale})`,
          isolation: "isolate", // contain z-index stacking to within the compositor
          overflow: "hidden",
        }}
      >
        {config.backgroundImage && isGifSource(config.backgroundImage) && (
          <TimelineGifImage src={config.backgroundImage} name="" timeMs={renderFrame * 1000 / fps} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
        )}
        {/* Audio tracks — hidden, play in sync with playhead */}
        {(config.audioTracks ?? []).filter((at) => (renderFrame >= at.from && renderFrame < at.from + at.duration) || nextAudioIds.has(at.id)).map((at) => (
          <AudioTrackNode
            key={at.id}
            at={at}
            frame={renderFrame}
            isPlaying={isPlaying}
            fps={fps}
            previewRate={config.playbackRate}
          />
        ))}

        {videoPlan.map(({ key, index }) => {
          const el = config.elements[index];
          if (el.type !== "video") return null;
          const presentation = presentations[index];
          return <VideoElementNode key={key} el={withTransitionEffect(stabilizedClip(el,renderFrame,fps), presentation.mediaEffect)} frame={renderFrame} isPlaying={isPlaying} fps={fps} previewScale={scale} planned={plannedKeys.has(key)}
            zIndex={getPresentationZIndex(el, index, trackZIndexMap, config.elements, presentation.layerAbove)}
            presentation={presentation} previewRate={config.playbackRate} proxySrc={proxyUrl(el.src)} hasAudio={proxyUrls ? undefined : generatedProxyUrls.get(el.src)?.hasAudio}
            onSourceLoaded={(_id, src) => { const entry = recentVideos.current.get(key); if (entry && entry.src === src && entry.displaySrc === (proxyUrl(src) || src)) { recentVideos.current.delete(key); recentVideos.current.set(key, { ...entry, loaded: true }); } }} />;
        })}
        {config.elements.map((original, elIdx) => {
          const el = resolveSubtitleElement(original, config.subtitleStyle);
          const frame = renderFrame;
          const presentation = presentations[elIdx];
          const isVisible = presentation.visible;
          const presentationStyle = videoElementPresentationStyle(el, presentation);
          // Element position breaks ties within a track.
          const zIndex = getPresentationZIndex(el, elIdx, trackZIndexMap, config.elements, presentation.layerAbove);

          if (el.type === "video") {
            return null;
          }

          if (!isVisible) return null;

          if (el.type === "image") {
            return <ImageElementNode timeMs={(frame - el.from) * 1000 / fps} key={el.id} el={withTransitionEffect(el, presentation.mediaEffect)} presentation={presentation} zIndex={zIndex} previewScale={scale} />;
          }

          if (el.type === "text") {
            return (
              <div
                key={el.id}
                style={{
                  position: "absolute",
                  left: el.x,
                  top: el.y,
                  width: el.width,
                  height: el.height,
                  ...presentationStyle,
                  fontSize: el.fontSize,
                  fontFamily: `"${el.fontFamily}", sans-serif`,
                  fontWeight: el.fontWeight,
                  color: el.color,
                  WebkitTextStroke: el.strokeWidth ? `${el.strokeWidth}px ${el.strokeColor ?? "transparent"}` : undefined,
                  backgroundColor: el.backgroundColor,
                  textAlign: el.textAlign,
                  display: "flex",
                  alignItems: "center",
                  justifyContent:
                    el.textAlign === "center"
                      ? "center"
                      : el.textAlign === "right"
                        ? "flex-end"
                        : "flex-start",
                  zIndex,
                  pointerEvents: "none",
                  wordBreak: "break-word",
                  lineHeight: 1.2,
                  whiteSpace: "pre-wrap",
                }}
              >
                {presentation.text ?? el.content}
              </div>
            );
          }

          if (el.type === "shape") {
            const isCircle = el.shape === "circle";
            return (
              <div
                key={el.id}
                style={{
                  position: "absolute",
                  left: el.x,
                  top: el.y,
                  width: el.width,
                  height: el.height,
                  ...presentationStyle,
                  background: el.fill,
                  borderRadius: isCircle ? "50%" : `${el.borderRadius ?? 0}px`,
                  border:
                    el.stroke && el.strokeWidth
                      ? `${el.strokeWidth}px solid ${el.stroke}`
                      : "none",
                  zIndex,
                  pointerEvents: "none",
                }}
              />
            );
          }

          if (el.type === "html") {
            return (
              <div
                key={el.id}
                style={{
                  position: "absolute",
                  left: el.x,
                  top: el.y,
                  width: el.width,
                  height: el.height,
                  ...presentationStyle,
                  overflow: "hidden",
                  zIndex,
                  pointerEvents: "none",
                }}
              >
                <iframe
                  src={el.src}
                  title={el.name}
                  style={{ width: "100%", height: "100%", border: "none" }}
                  sandbox="allow-scripts allow-same-origin"
                />
              </div>
            );
          }

          if (el.type === "component") {
            const Comp = componentRegistry[el.componentId];
            if (!Comp) return null;
            return (
              <div
                key={el.id}
                style={{
                  position: "absolute",
                  left: el.x,
                  top: el.y,
                  width: el.width,
                  height: el.height,
                  ...presentationStyle,
                  zIndex,
                  // background intentionally absent — component controls its own transparency
                  pointerEvents: "none",
                  overflow: "hidden",
                }}
              >
                <Comp
                  frame={frame - el.from}
                  durationInFrames={el.duration}
                  fps={fps}
                  {...(el.props as Record<string, unknown>)}
                />
              </div>
            );
          }

          return null;
        })}
        {config.elements.map((element, index) => {
          const presentation = presentations[index];
          if (!presentation.overlay) return null;
          const zIndex = getPresentationZIndex(element, index, trackZIndexMap, config.elements, presentation.layerAbove) + 1;
          if (presentation.overlay.art) return <TransitionArtLayer key={element.id} art={presentation.overlay.art} element={element} scale={scale} zIndex={zIndex} />;
          return <div key={`transition-${element.id}`} style={{ position: "absolute", left: element.x, top: element.y, width: element.width, height: element.height, background: presentation.overlay.color, opacity: presentation.overlay.opacity, zIndex, pointerEvents: "none" }} />;
        })}
      </div>

      {/* Interaction overlay — absolute, covers full container, NOT inside compositor (no scale) */}
      {overlayRender?.({ scale, offsetX, offsetY, currentFrame: renderFrame })}
      {buffering && <LoaderCircle aria-hidden="true" className="pointer-events-none absolute right-3 top-3 h-5 w-5 rounded-full bg-background/80 text-foreground motion-safe:animate-spin" />}
    </div>
  );
}
