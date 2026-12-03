"use client";

import { resolveSubtitleElement } from "./lib/subtitle-style";
import { sourceCropGeometry } from "./lib/source-crop-geometry";
import { drawClipEffects, withTransitionEffect } from "./lib/clip-effects";
import { EchoFrameReader, gifEchoFrames } from "./lib/echo-frames";
import { stabilizedClip } from "./lib/stabilized-crop";
import { encodeAudioFile,type AudioFileOptions } from "./lib/export-audio-file";
import { visibleHtmlLayers } from "./lib/video-export-preflight";
import { paintTransitionArt } from "./lib/transition-art";
import { createVideoExportWritable, type VideoExportSink } from "./lib/video-export-stream";
import { createChunkedAudioMixer } from "./lib/video-export-audio-chunks";
import { sourceFrameSeekTime, releaseSourceFrameReader } from "./lib/source-frame-seek";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { decodeTimelineGif, isGifSource, type TimelineGif } from "./lib/timeline-gif";
import { readMedia } from "./media-environment";
import { corsMediaUrl } from "./lib/cors-media-url";
import { exportCanvasContext } from "./lib/export-canvas-context";
import { componentRegistry } from "./componentRegistry";
import {
  chooseSupportedVideoCodec,
  getFrameTiming,
  getVideoBitrate,
} from "./lib/browser-webm-export";
import { audioGainAtFrame, hasAudibleSources, withMutedTrackVolumes } from "./lib/track-audio";
import { createAudioBufferLoader } from "./lib/video-audio-loading";
import {
  getVideoElementPresentation,
  type VideoElementPresentation,
} from "./lib/video-element-presentation";
import { prepareVideoExportAudio } from "./lib/video-export-audio-policy";
import {
  createVideoLayerZIndexMap,
  getVideoElementZIndex,
  getPresentationZIndex,
} from "./lib/video-layer-order";
import {
  type AudioTrack,
  calculateTotalFrames,
  type Element,
  type VideoStudioConfig,
} from "./types";

const SEEK_TIMEOUT_MS = 800;
const EXPORT_MEDIA_LOAD_PROGRESS = 0.05;
const EXPORT_FRAME_PROGRESS = 0.95;
const FALLBACK_RENDER_PROGRESS = 0.85;
const FALLBACK_ENCODE_PROGRESS = 0.15;
const AUDIO_CHANNEL_COUNT = 2;
const AUDIO_SAMPLE_RATE = 48_000;
const OPUS_BITRATE = 128_000;
const KEYFRAME_INTERVAL_SECONDS = 2;
const MS_PER_SECOND = 1000;

/** Local single-clip callers may require exact duration and source audio. */
export type WebMExportOptions = {
  exactFrameCount?: number;
  requireAudio?: boolean;
  signal?: AbortSignal;
  streamVideo?: boolean;
};

export class WebMExportAudioError extends Error {
  constructor(cause: unknown) {
    super("Source audio could not be preserved in WebM", { cause });
    this.name = "WebMExportAudioError";
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException("Video export cancelled", "AbortError");
  }
}

function exportFrameCount(
  config: VideoStudioConfig,
  options?: WebMExportOptions
): number {
  if (options?.exactFrameCount === undefined) {
    return calculateTotalFrames(config);
  }
  const count = options.exactFrameCount;
  if (
    !Number.isInteger(count) ||
    count < 1 ||
    count !== calculateTotalFrames(config, 1)
  ) {
    throw new Error("Video trim frame count does not match its content");
  }
  return count;
}

type VideoElement = Extract<Element, { type: "video" }>;
type ImageElement = Extract<Element, { type: "image" }>;
type DomElement = Extract<Element, { type: "text" | "shape" | "component" }>;

type RenderAssets = {
  echoReaders?: Map<string,EchoFrameReader>;
  videoEls: Map<string, HTMLVideoElement>;
  imageEls: Map<string, HTMLImageElement>;
  bgImage: HTMLImageElement | null;
  gifs?: Map<HTMLImageElement, TimelineGif>;
};

type ObjectFitDrawOptions = {
  ctx: CanvasRenderingContext2D;
  src: CanvasImageSource;
  source: { width: number; height: number };
  dest: { x: number; y: number; width: number; height: number };
  fit: "cover" | "contain" | "fill";
  crop?: import("./types").SourceCrop;
};

type DrawVideoLayerOptions = {
  echoReaders?: Map<string,EchoFrameReader>;
  ctx: CanvasRenderingContext2D;
  el: VideoElement;
  frame: number;
  config: VideoStudioConfig;
  videoEls: Map<string, HTMLVideoElement>;
};

function textJustify(textAlign: "left" | "center" | "right"): string {
  if (textAlign === "center") {
    return "center";
  }
  if (textAlign === "right") {
    return "flex-end";
  }
  return "flex-start";
}

/** Build the box-level inner HTML for a DOM-renderable element, mirroring
 * VideoPreviewRenderer's JSX styles exactly. Returns null for non-DOM types. */
function textElementMarkup(el: Extract<Element, { type: "text" }>): string {
  return renderToStaticMarkup(
    createElement(
      "div",
      {
        style: {
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: textJustify(el.textAlign),
          fontSize: el.fontSize,
          fontFamily: `"${el.fontFamily}", sans-serif`,
          fontWeight: el.fontWeight,
          color: el.color,
          WebkitTextStroke: el.strokeWidth ? `${el.strokeWidth}px ${el.strokeColor ?? "transparent"}` : undefined,
          backgroundColor: el.backgroundColor,
          textAlign: el.textAlign,
          lineHeight: 1.2,
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
          overflow: "hidden",
        },
      },
      el.content
    )
  );
}

function shapeElementMarkup(el: Extract<Element, { type: "shape" }>): string {
  const isCircle = el.shape === "circle";
  return renderToStaticMarkup(
    createElement("div", {
      style: {
        width: "100%",
        height: "100%",
        background: el.fill,
        borderRadius: isCircle ? "50%" : `${el.borderRadius ?? 0}px`,
        border:
          el.stroke && el.strokeWidth
            ? `${el.strokeWidth}px solid ${el.stroke}`
            : "none",
      },
    })
  );
}

function componentElementMarkup(
  el: Extract<Element, { type: "component" }>,
  frame: number,
  fps: number
): string | null {
  const Comp = componentRegistry[el.componentId];
  if (!Comp) {
    return null;
  }
  return renderToStaticMarkup(
    createElement(
      "div",
      { style: { width: "100%", height: "100%" } },
      createElement(Comp, {
        frame: frame - el.from,
        durationInFrames: el.duration,
        fps,
        ...(el.props as Record<string, unknown>),
      })
    )
  );
}

function elementInnerMarkup(
  el: DomElement,
  frame: number,
  fps: number
): string | null {
  if (el.type === "text") {
    return textElementMarkup(el);
  }
  if (el.type === "shape") {
    return shapeElementMarkup(el);
  }
  return componentElementMarkup(el, frame, fps);
}

function rasterizeBox(
  innerHtml: string,
  w: number,
  h: number
): Promise<HTMLImageElement | null> {
  const ns = innerHtml.replace(
    /<svg(?![^>]*\bxmlns=)/g,
    '<svg xmlns="http://www.w3.org/2000/svg"'
  );
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">` +
    '<foreignObject width="100%" height="100%">' +
    `<div xmlns="http://www.w3.org/1999/xhtml" style="width:${w}px;height:${h}px;overflow:hidden;">` +
    ns +
    "</div></foreignObject></svg>";
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(new Error("Video element could not be rasterized"));
    img.src = url;
  });
}

function drawWithObjectFit({
  ctx,
  src,
  source,
  dest,
  fit,
  crop,
}: ObjectFitDrawOptions): void {
  if (crop && source.width && source.height) {
    const geometry = sourceCropGeometry(source, dest, crop, fit);
    ctx.drawImage(src, geometry.source.x, geometry.source.y, geometry.source.width, geometry.source.height,
      dest.x + geometry.viewport.x, dest.y + geometry.viewport.y, geometry.viewport.width, geometry.viewport.height);
    return;
  }
  if (!(source.width && source.height) || fit === "fill") {
    ctx.drawImage(src, dest.x, dest.y, dest.width, dest.height);
    return;
  }
  if (fit === "cover") {
    const scale = Math.max(
      dest.width / source.width,
      dest.height / source.height
    );
    const sourceWidth = dest.width / scale;
    const sourceHeight = dest.height / scale;
    const sourceX = (source.width - sourceWidth) / 2;
    const sourceY = (source.height - sourceHeight) / 2;
    ctx.drawImage(
      src,
      sourceX,
      sourceY,
      sourceWidth,
      sourceHeight,
      dest.x,
      dest.y,
      dest.width,
      dest.height
    );
    return;
  }

  const scale = Math.min(
    dest.width / source.width,
    dest.height / source.height
  );
  const destWidth = source.width * scale;
  const destHeight = source.height * scale;
  ctx.drawImage(
    src,
    dest.x + (dest.width - destWidth) / 2,
    dest.y + (dest.height - destHeight) / 2,
    destWidth,
    destHeight
  );
}

function seekVideo(v: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve) => {
    if (v.currentTime === timeSec && !v.seeking) {
      resolve();
      return;
    }
    const timeout = setTimeout(() => {
      v.removeEventListener("seeked", onSeeked);
      resolve();
    }, SEEK_TIMEOUT_MS);
    const onSeeked = () => {
      clearTimeout(timeout);
      v.removeEventListener("seeked", onSeeked);
      resolve();
    };
    v.addEventListener("seeked", onSeeked);
    v.currentTime = timeSec;
  });
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  config: VideoStudioConfig,
  bgImage: HTMLImageElement | null,
  frameImage?: HTMLCanvasElement
): void {
  const { width, height } = config;

  ctx.globalAlpha = 1;
  ctx.fillStyle = config.background ?? "#000000";
  ctx.fillRect(0, 0, width, height);
  if (bgImage?.complete && bgImage.naturalWidth > 0) {
    drawWithObjectFit({
      ctx,
      src: frameImage ?? bgImage,
      source: { width: bgImage.naturalWidth, height: bgImage.naturalHeight },
      dest: { x: 0, y: 0, width, height },
      fit: "cover",
    });
  } else if (config.backgroundImage) {
    throw new Error("Video background image is unavailable");
  }
}

function getActiveElements(
  config: VideoStudioConfig,
  presentations: ReturnType<typeof getVideoElementPresentation>[]
) {
  const trackZ = createVideoLayerZIndexMap(config.tracks, config.elements.length);
  return config.elements
    .map((element, idx) => ({ el: resolveSubtitleElement(element, config.subtitleStyle), idx, presentation: presentations[idx] }))
    .filter(({ el,presentation }) => presentation.visible && (el.type!=="html" || presentation.opacity>0))
    .sort((a, b) =>
      getPresentationZIndex(a.el, a.idx, trackZ, config.elements, a.presentation.layerAbove) -
      getPresentationZIndex(b.el, b.idx, trackZ, config.elements, b.presentation.layerAbove)
    );
}

async function drawVideoLayer({
  ctx,
  el,
  frame,
  config,
  videoEls,
  echoReaders,
}: DrawVideoLayerOptions): Promise<void> {
  const v = videoEls.get(el.id);
  if (!v?.src) {
    throw new Error(`Video source is unavailable: ${el.name}`);
  }
  const timeSec = Math.max(
    0,
    ((frame - el.from) * (el.playbackRate ?? 1) + (el.trimStart ?? 0)) /
      config.fps
  );
  const seekTime = await sourceFrameSeekTime(v, el.src, timeSec, !!el.retimeSource);
  await seekVideo(v, seekTime);
  if (el.effects?.length) {
    const local=(frame-el.from)/config.fps;
    let reader:EchoFrameReader|undefined;
    if(el.effects.some(effect=>effect.type==="echo"&&effect.amount>0)) {
      const key=el.src;
      reader=echoReaders?.get(key);
      if(!reader){
        reader=new EchoFrameReader(key,Math.min(ctx.canvas.width,el.width),Math.min(ctx.canvas.height,el.height));
        if(echoReaders && echoReaders.size>=2){
          const oldest=echoReaders.keys().next().value;
          if(oldest!==undefined){echoReaders.get(oldest)?.dispose();echoReaders.delete(oldest);}
        }
        echoReaders?.set(key,reader);
      }
    }
    try {
      const ghosts=reader ? await reader.read(el,local,config.fps) : [];
      drawClipEffects(ctx,v,{width:v.videoWidth,height:v.videoHeight},el,el,local,ghosts);
    } finally { if(!echoReaders)reader?.dispose(); }
    return;
  }
  drawWithObjectFit({
    ctx,
    src: v,
    source: { width: v.videoWidth, height: v.videoHeight },
    dest: { x: el.x, y: el.y, width: el.width, height: el.height },
    fit: el.objectFit ?? "cover",
    crop: el.sourceCrop,
  });
}

function drawImageLayer(
  ctx: CanvasRenderingContext2D,
  el: ImageElement,
  imageEls: Map<string, HTMLImageElement>,
  gifs: RenderAssets["gifs"],
  timeMs: number
): void {
  const img = imageEls.get(el.id);
  if (!img?.complete) {
    throw new Error(`Image source is unavailable: ${el.name}`);
  }
  const gif=gifs?.get(img);
  const bitmap = gif?.frameAt(timeMs) ?? img;
  if (el.effects?.length) {
    drawClipEffects(ctx, bitmap, { width: img.naturalWidth, height: img.naturalHeight }, el, el, timeMs / 1000,gif?()=>gifEchoFrames(gif,timeMs):[]);
    return;
  }
  drawWithObjectFit({
    ctx,
    src: bitmap,
    source: { width: img.naturalWidth, height: img.naturalHeight },
    dest: { x: el.x, y: el.y, width: el.width, height: el.height },
    fit: el.objectFit ?? "cover",
    crop: el.sourceCrop,
  });
}

async function drawDomLayer(
  ctx: CanvasRenderingContext2D,
  el: DomElement,
  frame: number,
  fps: number
): Promise<void> {
  const inner = elementInnerMarkup(el, frame, fps);
  if (!inner) {
    throw new Error(`Video component is unavailable: ${el.name}`);
  }
  const img = await rasterizeBox(
    inner,
    Math.max(1, Math.round(el.width)),
    Math.max(1, Math.round(el.height))
  );
  if (!img) {
    throw new Error(`Video element could not be rasterized: ${el.name}`);
  }
  ctx.drawImage(img, el.x, el.y, el.width, el.height);
}

function applyClipPolygon(
  ctx: CanvasRenderingContext2D,
  points: VideoElementPresentation["clip"],
  offset: Pick<Element, "x" | "y">
): void {
  if (!points) {
    return;
  }
  ctx.beginPath();
  points.forEach((point, index) => {
    if (index === 0) {
      ctx.moveTo(offset.x + point.x, offset.y + point.y);
    } else {
      ctx.lineTo(offset.x + point.x, offset.y + point.y);
    }
  });
  ctx.closePath();
  ctx.clip();
}

export async function drawCompositeFrame(
  ctx: CanvasRenderingContext2D,
  frame: number,
  config: VideoStudioConfig,
  assets: RenderAssets
): Promise<void> {
  const backgroundGif = assets.bgImage && assets.gifs?.get(assets.bgImage);
  drawBackground(ctx, config, assets.bgImage, backgroundGif?.frameAt(frame * 1000 / config.fps));

  const presentations = config.elements.map((el) =>
    getVideoElementPresentation(resolveSubtitleElement(el, config.subtitleStyle), frame, config.fps, config)
  );
  for (const { el, presentation } of getActiveElements(config, presentations)) {
    ctx.save();
    ctx.globalAlpha = presentation.opacity;
    ctx.translate(presentation.translateX, presentation.translateY);
    ctx.translate(el.x + el.width / 2, el.y + el.height / 2);
    if (presentation.rotation) ctx.rotate(presentation.rotation);
    ctx.scale(presentation.scaleX, presentation.scaleY);
    if (presentation.blur) {
      const matrix = ctx.getTransform();
      ctx.filter = `blur(${presentation.blur * Math.hypot(matrix.a, matrix.b)}px)`;
    }
    ctx.translate(-el.x - el.width / 2, -el.y - el.height / 2);
    applyClipPolygon(ctx, presentation.clip, el);

    if (el.type === "video") {
      await drawVideoLayer({
        ctx,
        el: withTransitionEffect(stabilizedClip(el,frame,config.fps), presentation.mediaEffect),
        frame,
        config,
        videoEls: assets.videoEls,
        echoReaders:assets.echoReaders,
      });
    } else if (el.type === "image") {
      drawImageLayer(ctx, withTransitionEffect(el, presentation.mediaEffect), assets.imageEls, assets.gifs, (frame - el.from) * 1000 / config.fps);
    } else if (
      el.type === "text" ||
      el.type === "shape" ||
      el.type === "component"
    ) {
      await drawDomLayer(
        ctx,
        el.type === "text"
          ? { ...el, content: presentation.text ?? el.content }
          : el,
        frame,
        config.fps
      );
    } else {
      throw new Error(`Video export cannot render ${el.type}: ${el.name}`);
    }

    ctx.restore();
    if (presentation.overlay) {
      ctx.globalAlpha = presentation.overlay.opacity;
      if (presentation.overlay.art) {
        ctx.save();
        ctx.translate(el.x, el.y);
        ctx.beginPath(); ctx.rect(0, 0, el.width, el.height); ctx.clip();
        paintTransitionArt(ctx, el, presentation.overlay.art);
        ctx.restore();
      } else {
        ctx.fillStyle = presentation.overlay.color;
        ctx.fillRect(el.x, el.y, el.width, el.height);
      }
    }
    ctx.globalAlpha = 1;
  }
}

/** Export pixels only from successfully CORS-read media, including app:// assets.
 * Object URLs belong to this render and never enter the saved document. */
export async function loadMediaAssets(
  config: VideoStudioConfig,
  signal?: AbortSignal,
  options?: { streamVideo?: boolean }
): Promise<RenderAssets & { dispose: () => void }> {
  const videoEls = new Map<string, HTMLVideoElement>();
  const sharedVideos = new Map<string, HTMLVideoElement>();
  const imageEls = new Map<string, HTMLImageElement>();
  const gifs = new Map<HTMLImageElement, TimelineGif>();
  const echoReaders=new Map<string,EchoFrameReader>();
  const urls: string[] = [];
  const media: Array<HTMLVideoElement | HTMLImageElement> = [];
  let disposed = false;
  const dispose = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    signal?.removeEventListener("abort",dispose);
    for(const reader of echoReaders.values())reader.dispose();
    echoReaders.clear();
    for (const gif of gifs.values()) gif.dispose();
    gifs.clear();
    for (const element of media) {
      if ("pause" in element) {
        releaseSourceFrameReader(element);
        element.pause();
      }
      element.removeAttribute("src");
      if ("load" in element) {
        element.load();
      }
    }
    for (const url of urls) {
      URL.revokeObjectURL(url);
    }
  };
  const load = async (src: string, kind: "video" | "image") => {
    throwIfAborted(signal);
    let url = corsMediaUrl(src);
    let gif: TimelineGif | undefined;
    if (!(kind === "video" && options?.streamVideo)) {
      const { blob } = await readMedia(src, { signal });
      throwIfAborted(signal);
      if (kind === "image" && (blob.type === "image/gif" || isGifSource(src))) {
        gif = await decodeTimelineGif(blob, signal);
      }
      url = URL.createObjectURL(blob);
      urls.push(url);
    }
    const element =
      kind === "video" ? document.createElement("video") : new Image();
    media.push(element);
    if (gif) gifs.set(element as HTMLImageElement, gif);
    if (kind === "video" && options?.streamVideo) element.crossOrigin = "anonymous";
    if ("pause" in element) {
      element.muted = true;
      element.playsInline = true;
      element.preload = "auto";
    }
    await new Promise<void>((resolve, reject) => {
      const finish = (error?: Error) => {
        element.onload = null;
        element.onloadeddata = null;
        element.onerror = null;
        signal?.removeEventListener("abort", abort);
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      };
      const abort = () =>
        finish(new DOMException("Video export cancelled", "AbortError"));
      element.onload = kind === "image" ? () => finish() : null;
      element.onloadeddata = kind === "video" ? () => finish() : null;
      element.onerror = () =>
        finish(new Error(`Video export ${kind} could not be loaded`));
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) {
        abort();
        return;
      }
      element.src = url;
      if ("load" in element) {
        element.load();
      }
    });
    return element;
  };
  try {
    throwIfAborted(signal);
    for (const element of config.elements) {
      if (element.type === "video" && element.src) {
        let video = options?.streamVideo ? sharedVideos.get(element.src) : undefined;
        if (!video) {
          video = (await load(element.src, "video")) as HTMLVideoElement;
          if (options?.streamVideo) sharedVideos.set(element.src, video);
        }
        videoEls.set(element.id, video);
      } else if (element.type === "image" && element.src) {
        imageEls.set(
          element.id,
          (await load(element.src, "image")) as HTMLImageElement
        );
      }
    }
    const bgImage = config.backgroundImage
      ? ((await load(config.backgroundImage, "image")) as HTMLImageElement)
      : null;
    signal?.addEventListener("abort",dispose,{once:true});
    return { videoEls, imageEls, bgImage, gifs, echoReaders, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

type AudioClip = {
  buf: AudioBuffer;
  from: number;
  trimStart: number;
  duration: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
  playbackRate: number;
  envelopeOffset?: number;
  envelopeDuration?: number;
  loop?: boolean;
};

type AudioBufferLoader = (src: string) => Promise<AudioBuffer | null>;

function scheduleAudioClip(ctx: OfflineAudioContext, clip: AudioClip): void {
  const startAt = clip.from;
  const endAt = startAt + clip.duration;
  const gainNode = ctx.createGain();
  if (clip.fadeIn > 0 || clip.fadeOut > 0) {
    const points = 1025;
    const curve = Float32Array.from({ length: points }, (_, index) =>
      audioGainAtFrame({ ...clip, from: 0 }, clip.duration * index / (points - 1))
    );
    gainNode.gain.setValueCurveAtTime(curve, startAt, clip.duration);
  } else {
    gainNode.gain.setValueAtTime(clip.volume, startAt);
  }

  const src = ctx.createBufferSource();
  src.buffer = clip.buf;
  src.loop = clip.loop ?? false;
  src.playbackRate.value = clip.playbackRate;
  src.connect(gainNode);
  gainNode.connect(ctx.destination);
  src.start(startAt, clip.loop ? clip.trimStart % clip.buf.duration : clip.trimStart, clip.duration * clip.playbackRate);
}

function audioTrackToClip(
  at: AudioTrack,
  buf: AudioBuffer,
  fps: number
): AudioClip {
  return {
    buf,
    from: at.from / fps,
    trimStart: (at.trimStart ?? 0) / fps,
    duration: at.duration / fps,
    volume: at.volume ?? 1,
    fadeIn: at.fadeIn / fps,
    fadeOut: at.fadeOut / fps,
    playbackRate: at.playbackRate ?? 1,
    envelopeOffset: at.envelopeOffset === undefined ? undefined : at.envelopeOffset / fps,
    envelopeDuration: at.envelopeDuration === undefined ? undefined : at.envelopeDuration / fps,
    loop: at.loop,
  };
}

async function collectTimelineAudioClips(
  config: VideoStudioConfig,
  loadAudioBuffer: AudioBufferLoader
): Promise<AudioClip[]> {
  const audioClips: AudioClip[] = [];

  for (const at of config.audioTracks ?? []) {
    if (!at.src || (at.volume ?? 1) === 0) {
      continue;
    }
    const buf = await loadAudioBuffer(at.src);
    if (buf) {
      audioClips.push(audioTrackToClip(at, buf, config.fps));
    }
  }

  return audioClips;
}

async function collectVideoAudioClips(
  config: VideoStudioConfig,
  loadAudioBuffer: AudioBufferLoader
): Promise<AudioClip[]> {
  const audioClips: AudioClip[] = [];

  for (const el of config.elements) {
    if (el.type !== "video" || !el.src || (el.volume ?? 1) === 0) {
      continue;
    }
    const buf = await loadAudioBuffer(el.src);
    if (!buf) {
      continue;
    }
    audioClips.push({
      buf,
      from: el.from / config.fps,
      trimStart: (el.trimStart ?? 0) / config.fps,
      duration:
        (getVideoElementPresentation(el, el.from, config.fps, config).endFrame -
          el.from) /
        config.fps,
      volume: el.volume ?? 1,
      fadeIn: 0,
      fadeOut: 0,
      playbackRate: el.playbackRate ?? 1,
    });
  }

  return audioClips;
}

async function renderMixedAudio(
  config: VideoStudioConfig,
  options?: WebMExportOptions
): Promise<AudioBuffer | null> {
  const durationSec = exportFrameCount(config, options) / config.fps;
  const sampleRate = AUDIO_SAMPLE_RATE;
  const ctx = new OfflineAudioContext(
    AUDIO_CHANNEL_COUNT,
    Math.max(1, Math.ceil(durationSec * sampleRate)),
    sampleRate
  );
  const loadAudioBuffer = createAudioBufferLoader(ctx, options?.signal);
  const audioClips = [
    ...(await collectTimelineAudioClips(config, loadAudioBuffer)),
    ...(await collectVideoAudioClips(config, loadAudioBuffer)),
  ];

  if (audioClips.length === 0) {
    if (options?.requireAudio) {
      throw new Error("Source audio could not be decoded");
    }
    return null;
  }

  throwIfAborted(options?.signal);
  for (const clip of audioClips) {
    scheduleAudioClip(ctx, clip);
  }
  const rendered = await ctx.startRendering();
  throwIfAborted(options?.signal);
  return rendered;
}

class WebMEncoderUnavailableError extends Error {}

async function exportToWebMWithWebCodecs(
  config: VideoStudioConfig,
  onProgress: (p: number) => void,
  options?: WebMExportOptions,
  format: "webm" | "mp4" | "wav" = "webm",
  quality = 1,
  output?: { width: number; height: number; fps: number },
  sink?: VideoExportSink
): Promise<Blob> {
  throwIfAborted(options?.signal);
  if (format !== "wav" && typeof VideoEncoder === "undefined") {
    throw new WebMEncoderUnavailableError(
      "WebCodecs video encoding is unavailable"
    );
  }

  const mediabunny = await import("mediabunny");
  const {
    Output,
    WebMOutputFormat,
    BufferTarget,
    CanvasSource,
    AudioBufferSource,
    canEncodeVideo,
    canEncodeAudio,
  } = mediabunny;

  const fps = output?.fps ?? config.fps;
  const width = output?.width ?? config.width;
  const height = output?.height ?? config.height;
  const totalFrames = Math.ceil(exportFrameCount(config, options) * fps / config.fps);
  const bitrate = Math.round(getVideoBitrate({ width, height, fps }) * quality);
  const codec = format === "wav" ? null : format === "mp4" ? (await canEncodeVideo("avc", { width, height, bitrate }) ? "avc" : null) : await chooseSupportedVideoCodec((candidate) =>
    canEncodeVideo(candidate, {
      width,
      height,
      bitrate,
      latencyMode: "quality",
      hardwareAcceleration: "no-preference",
    })
  );
  if (format !== "wav" && !codec) {
    throw new WebMEncoderUnavailableError(
      `No supported ${format.toUpperCase()} video encoder is available`
    );
  }

  const workCanvas = document.createElement("canvas");
  workCanvas.width = width;
  workCanvas.height = height;
  const workCtx = exportCanvasContext(workCanvas, format, window.location.protocol, config.elements);
  if (!workCtx) {
    throw new Error("Canvas 2D context unavailable");
  }
  if (width !== config.width || height !== config.height) {
    workCtx.scale(width / config.width, height / config.height);
  }

  const assets = await loadMediaAssets(config, options?.signal, { streamVideo: options?.streamVideo });
  let mixer: Awaited<ReturnType<typeof createChunkedAudioMixer>> | undefined;
  let alignedAudio: Awaited<ReturnType<typeof import("./lib/mp4-audio-source").createMp4AudioSource>> | undefined;
  try {
    if (options?.streamVideo && hasAudibleSources(config)) mixer = await createChunkedAudioMixer(config, options?.signal);
    const mixedAudio = options?.streamVideo ? null : await renderMixedAudio(config, options).catch(
      (error: unknown) => {
        throwIfAborted(options?.signal);
        if (options?.requireAudio) {
          throw new WebMExportAudioError(error);
        }
        throw error;
      }
    );
    throwIfAborted(options?.signal);
    onProgress(EXPORT_MEDIA_LOAD_PROGRESS);

    const target = sink
      ? new mediabunny.StreamTarget(createVideoExportWritable(sink), { chunked: true, chunkSize: 1024 * 1024 })
      : new BufferTarget();
    const output = new Output({
      format: format === "mp4" ? new mediabunny.Mp4OutputFormat({ fastStart: "fragmented" }) : format === "wav" ? new mediabunny.WavOutputFormat() : new WebMOutputFormat(),
      target,
    });
    const videoSource = codec ? new CanvasSource(workCanvas, {
      codec,
      bitrate,
      keyFrameInterval: KEYFRAME_INTERVAL_SECONDS,
      latencyMode: "quality",
      hardwareAcceleration: "no-preference",
      alpha: "discard",
    }) : null;
    if (videoSource) output.addVideoTrack(videoSource, { frameRate: fps });

    let audioSource: Pick<InstanceType<typeof AudioBufferSource>, "add"> | null = null;
    const audioCodec = format === "mp4" ? "aac" : format === "wav" ? "pcm-s16" : "opus";
    if (
      (mixedAudio || mixer) &&
      (await canEncodeAudio(audioCodec, {
        numberOfChannels: mixedAudio?.numberOfChannels ?? AUDIO_CHANNEL_COUNT,
        sampleRate: mixedAudio?.sampleRate ?? AUDIO_SAMPLE_RATE,
        bitrate: OPUS_BITRATE,
      }))
    ) {
      if (audioCodec === "aac" && typeof AudioEncoder === "function") {
        const {createMp4AudioSource} = await import("./lib/mp4-audio-source");
        const sampleRate = mixedAudio?.sampleRate ?? AUDIO_SAMPLE_RATE;
        alignedAudio = await createMp4AudioSource(mediabunny, {
          sampleRate, numberOfChannels: mixedAudio?.numberOfChannels ?? AUDIO_CHANNEL_COUNT, bitrate: OPUS_BITRATE,
        }, Math.round(totalFrames * sampleRate / fps), options?.signal);
        output.addAudioTrack(alignedAudio.source);
        audioSource = alignedAudio;
      } else {
        const audio = new AudioBufferSource({codec: audioCodec, bitrate: OPUS_BITRATE});
        output.addAudioTrack(audio);
        audioSource = audio;
      }
    }
    if ((options?.requireAudio || format === "wav") && !audioSource) {
      await output.cancel();
      throw new WebMExportAudioError(
        new Error(`Source audio cannot be encoded into ${format.toUpperCase()}`)
      );
    }
    let finalized = false;
    const cancelEncoding = () => { if (output.state === "started") void output.cancel().catch(() => {}); };
    options?.signal?.addEventListener("abort", cancelEncoding, {once: true});
    try {
      throwIfAborted(options?.signal);
      await output.start();
      if (audioSource && mixedAudio) {
        await audioSource.add(mixedAudio).catch((error: unknown) => {
          throwIfAborted(options?.signal);
          throw new WebMExportAudioError(error);
        });
      }

      const keyFrameIntervalFrames = Math.max(
        1,
        Math.round(fps * KEYFRAME_INTERVAL_SECONDS)
      );
      const framesPerWindow = mixer ? Math.max(1, Math.round(fps / 2)) : totalFrames;
      for (let startFrame = 0; startFrame < totalFrames; startFrame += framesPerWindow) {
        const endFrame = Math.min(totalFrames, startFrame + framesPerWindow);
        if (mixer && audioSource) {
          throwIfAborted(options?.signal);
          await audioSource.add(await mixer.render(startFrame / fps, endFrame / fps));
        }
        for (let frame = startFrame; videoSource && frame < endFrame; frame++) {
          throwIfAborted(options?.signal);
          await drawCompositeFrame(workCtx, Math.min(exportFrameCount(config, options) - 1, Math.floor(frame * config.fps / fps)), config, assets);
          throwIfAborted(options?.signal);
          const { timestamp, duration } = getFrameTiming(frame, fps);
          await videoSource.add(timestamp, duration, { keyFrame: frame % keyFrameIntervalFrames === 0 });
        }
        onProgress(EXPORT_MEDIA_LOAD_PROGRESS + (endFrame / totalFrames) * EXPORT_FRAME_PROGRESS);
      }

      throwIfAborted(options?.signal);
      await alignedAudio?.finish();
      await output.finalize();
      finalized = true;
    } finally {
      options?.signal?.removeEventListener("abort", cancelEncoding);
      if (!finalized && output.state !== "canceled") {
        await output.cancel();
      }
    }
    if (sink) return new Blob([], { type: format === "wav" ? "audio/wav" : `video/${format}` });
    if (!(target instanceof BufferTarget) || !target.buffer) {
      throw new Error("WebM encoder produced no data");
    }
    return new Blob([target.buffer], { type: format === "wav" ? "audio/wav" : `video/${format}` });
  } finally {
    await alignedAudio?.dispose();
    mixer?.dispose();
    assets.dispose();
  }
}

async function exportToWebMWithMediaRecorder(
  config: VideoStudioConfig,
  onProgress: (p: number) => void,
  options?: WebMExportOptions
): Promise<Blob> {
  throwIfAborted(options?.signal);
  const totalFrames = exportFrameCount(config, options);
  const fps = config.fps;

  const workCanvas = document.createElement("canvas");
  workCanvas.width = config.width;
  workCanvas.height = config.height;
  const workCtx = workCanvas.getContext("2d");
  if (!workCtx) {
    throw new Error("Canvas 2D context unavailable");
  }

  const assets = await loadMediaAssets(config, options?.signal);
  const bitmaps: ImageBitmap[] = [];
  try {
    for (let frame = 0; frame < totalFrames; frame++) {
      throwIfAborted(options?.signal);
      await drawCompositeFrame(workCtx, frame, config, assets);
      throwIfAborted(options?.signal);
      bitmaps.push(await createImageBitmap(workCanvas));
      onProgress(((frame + 1) / totalFrames) * FALLBACK_RENDER_PROGRESS);
    }
  } catch (error) {
    for (const bitmap of bitmaps) {
      bitmap.close();
    }
    throw error;
  } finally {
    assets.dispose();
  }

  const captureCanvas = document.createElement("canvas");
  captureCanvas.width = config.width;
  captureCanvas.height = config.height;
  const captureCtx = captureCanvas.getContext("2d");
  if (!captureCtx) {
    throw new Error("Canvas 2D context unavailable");
  }

  const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
    ? "video/webm;codecs=vp9"
    : "video/webm";
  const stream = captureCanvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: getVideoBitrate(config),
  });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) {
      chunks.push(e.data);
    }
  };
  recorder.start();

  await new Promise<void>((resolve, reject) => {
    let i = 0;
    const advance = () => {
      if (options?.signal?.aborted) {
        reject(new DOMException("Video export cancelled", "AbortError"));
        return;
      }
      if (i >= bitmaps.length) {
        resolve();
        return;
      }
      const bitmap = bitmaps[i];
      if (!bitmap) {
        resolve();
        return;
      }
      captureCtx.drawImage(bitmap, 0, 0);
      i++;
      onProgress(
        FALLBACK_RENDER_PROGRESS +
          (i / bitmaps.length) * FALLBACK_ENCODE_PROGRESS
      );
      setTimeout(advance, MS_PER_SECOND / fps);
    };
    advance();
  })
    .catch((error: unknown) => {
      if (recorder.state !== "inactive") {
        recorder.stop();
      }
      for (const track of stream.getTracks()) {
        track.stop();
      }
      throw error;
    })
    .finally(() => {
      for (const bitmap of bitmaps) {
        bitmap.close();
      }
    });

  return new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => {
      for (const track of stream.getTracks()) {
        track.stop();
      }
      if (chunks.length === 0) {
        reject(new Error("MediaRecorder produced no data"));
      } else {
        resolve(new Blob(chunks, { type: mimeType }));
      }
    };
    recorder.stop();
  });
}

export async function exportToWebM(
  config: VideoStudioConfig,
  onProgress: (p: number) => void,
  options?: WebMExportOptions
): Promise<Blob> {
  throwIfAborted(options?.signal);
  const mutedConfig = withMutedTrackVolumes(config);
  const hasAudioCandidates = hasAudibleSources(mutedConfig);
  const exportConfig = await prepareVideoExportAudio(
    mutedConfig,
    options?.signal
  );
  const exportOptions = hasAudioCandidates
    ? { ...options, requireAudio: hasAudibleSources(exportConfig) }
    : options;
  try {
    return await exportToWebMWithWebCodecs(
      exportConfig,
      onProgress,
      exportOptions
    );
  } catch (error) {
    throwIfAborted(options?.signal);
    if (!(error instanceof WebMEncoderUnavailableError)) {
      throw error;
    }
    if (exportOptions?.requireAudio) {
      throw new WebMExportAudioError(error);
    }
    return exportToWebMWithMediaRecorder(
      exportConfig,
      onProgress,
      exportOptions
    );
  }
}

/** Export using the same frame compositor and audio mix as WebM. */
type VideoExportSettings = { format: "webm" | "mp4" | "wav" | "mp3"; audio?:AudioFileOptions; quality?: number; output?: { width: number; height: number; fps: number }; signal?: AbortSignal; onProgress?: (progress: number) => void };

export async function exportVideo(
  config: VideoStudioConfig,
  settings: VideoExportSettings
): Promise<Blob> {
  const progress = settings.onProgress ?? (() => undefined);
  const muted = withMutedTrackVolumes(config);
  if(settings.format==="wav"||settings.format==="mp3")return encodeAudioFile(await prepareVideoExportAudio(muted,settings.signal,{streamVideo:true}),settings.format,settings);
  const blocked=visibleHtmlLayers(config,settings.output?.fps);if(blocked.length)throw new Error("Video export cannot render html: "+blocked.join(", "));
  const prepared = await prepareVideoExportAudio(muted, settings.signal, { streamVideo: true });
  try {
    return await exportToWebMWithWebCodecs(prepared, progress, { signal: settings.signal, requireAudio: hasAudibleSources(prepared), streamVideo: true }, settings.format, settings.quality, settings.output);
  } catch (error) {
    if (error instanceof WebMEncoderUnavailableError) {
      throw new Error(`${settings.format.toUpperCase()} encoding is unavailable`, { cause: error });
    }
    throw error;
  }
}

/** Encode directly to a backpressured destination; the caller commits the sink. */
export async function exportVideoToStream(config: VideoStudioConfig, settings: VideoExportSettings, sink: VideoExportSink): Promise<void> {
  try {
    if(settings.format==="mp3"||settings.format==="wav"){
      await encodeAudioFile(await prepareVideoExportAudio(withMutedTrackVolumes(config),settings.signal,{streamVideo:true}),settings.format,settings,sink);
      return;
    }
    const blocked=visibleHtmlLayers(config,settings.output?.fps);if(blocked.length)throw new Error("Video export cannot render html: "+blocked.join(", "));
    const prepared = await prepareVideoExportAudio(withMutedTrackVolumes(config), settings.signal, { streamVideo: true });
    await exportToWebMWithWebCodecs(prepared, settings.onProgress ?? (() => undefined), { signal: settings.signal, requireAudio: hasAudibleSources(prepared), streamVideo: true }, settings.format, settings.quality, settings.output, sink);
  } catch (error) {
    await sink.abort();
    if (error instanceof WebMEncoderUnavailableError) throw new Error(`${settings.format.toUpperCase()} encoding is unavailable`, { cause: error });
    throw error;
  }
}
