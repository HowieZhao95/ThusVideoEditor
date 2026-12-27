"use client";
import { Parameter } from "./ui/parameter";

import { useScopedI18n as useScopedI18nBase } from "./i18n";
import { useEffect, useRef, useState } from "react";
import { useEditorState } from "./hooks/useEditorState";
import {
  releaseSourceFrameReader,
  sourceFrameSeekTime,
  sourceVideoDuration,
  stepSourceVideoFrame,
} from "./lib/source-frame-seek";
import { calculateTotalFrames, type VideoElement } from "./types";
import { VideoPreviewRenderer } from "./VideoPreviewRenderer";

const useScopedI18n = useScopedI18nBase as (
  scope: string
) => (key: string) => string;
const NOOP = () => {
  /* Comparison preview does not control playback. */
};

function CutVideo({
  clip,
  frame,
  fps,
  label,
  videoRef,
}: {
  clip: VideoElement;
  frame: number;
  fps: number;
  label: string;
  videoRef: React.RefObject<HTMLVideoElement | null>;
}) {
  const t = useScopedI18n("editor");
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    let active = true;
    const time = Math.max(
      0,
      ((frame - clip.from) * clip.playbackRate + clip.trimStart) / fps
    );
    sourceFrameSeekTime(video, clip.src, time, !!clip.retimeSource)
      .then((resolved) => {
        if (active) {
          setUnavailable(false);
          video.currentTime = resolved;
        }
      })
      .catch(() => {
        if (active) {
          setUnavailable(true);
        }
      });
    return () => {
      active = false;
      releaseSourceFrameReader(video);
    };
  }, [
    clip.src,
    clip.from,
    clip.playbackRate,
    clip.trimStart,
    clip.retimeSource,
    frame,
    fps,
    videoRef,
  ]);
  return (
    <figure className="min-w-0 flex-1">
      <video
        aria-label={label}
        className="aspect-video w-full bg-black object-contain"
        muted
        playsInline
        preload="auto"
        ref={videoRef}
        src={clip.src}
      />
      <figcaption className="text-muted-foreground text-xs">{label}</figcaption>
      {unavailable && (
        <output>{t("timeline.sourceMetadataUnavailable")}</output>
      )}
    </figure>
  );
}

export function SourceCutComparison() {
  const { state, dispatch } = useEditorState();
  const t = useScopedI18n("editor");
  const beforeRef = useRef<HTMLVideoElement>(null);
  const afterRef = useRef<HTMLVideoElement>(null);
  const selected = state.config.elements.find(
    (item) => item.id === state.selectedElementId
  );
  const lane = state.config.elements
    .filter(
      (item): item is VideoElement =>
        item.type === "video" &&
        (item.trackId ?? "V1") === (selected?.trackId ?? "V1")
    )
    .sort((a, b) => a.from - b.from);
  const index = lane.findIndex((item) => item.id === selected?.id);
  const candidateBefore = index > 0 ? lane[index - 1] : lane[index];
  const candidateAfter = index > 0 ? lane[index] : lane[index + 1];
  const pair =
    candidateBefore &&
    candidateAfter &&
    Math.abs(
      candidateBefore.from + candidateBefore.duration - candidateAfter.from
    ) < 1
      ? { before: candidateBefore, after: candidateAfter }
      : null;
  const comparison = state.cutComparison;
  const before = comparison
    ? lane.find((item) => item.id === comparison.beforeId)
    : undefined;
  const after = comparison
    ? lane.find((item) => item.id === comparison.afterId)
    : undefined;
  const step = async (direction: -1 | 1) => {
    const video = afterRef.current;
    if (!(video && after)) {
      return;
    }
    try {
      const seconds = await stepSourceVideoFrame(
        video,
        after.src,
        after.trimStart / state.config.fps,
        direction
      );
      if (seconds === null) {
        return;
      }
      const duration = await sourceVideoDuration(video, after.src);
      dispatch({
        type: "TRIM_ELEMENT",
        elementId: after.id,
        from: after.from,
        duration: after.duration,
        trimStart: seconds * state.config.fps,
        sourceDurationFrames: duration * state.config.fps,
      });
    } catch {
      /* Source unavailable: preserve the document. */
    }
  };
  return (
    <section className="space-y-2 px-3 py-2 text-xs">
      <button
        className="rounded border border-border px-2 py-1 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30"
        disabled={!pair}
        onClick={() => {
          if (!pair) {
            return;
          }
          dispatch({
            type: "SET_CUT_COMPARISON",
            comparison: {
              beforeId: pair.before.id,
              afterId: pair.after.id,
              overlay: false,
              opacity: 0.5,
            },
          });
          dispatch({ type: "SET_FRAME", frame: pair.after.from });
        }}
        type="button"
      >
        {t("timeline.compareCut")}
      </button>
      {before && after && comparison && (
        <>
          <div className="flex gap-2">
            <CutVideo
              clip={before}
              fps={state.config.fps}
              frame={before.from + before.duration - 1}
              label={t("timeline.cutBefore")}
              videoRef={beforeRef}
            />
            <CutVideo
              clip={after}
              fps={state.config.fps}
              frame={after.from}
              label={t("timeline.cutAfter")}
              videoRef={afterRef}
            />
          </div>
          {comparison.overlay && (
            <div className="grid gap-1">
              <span className="text-muted-foreground">{t("timeline.compareOpacity")}</span>
              <Parameter
                label={t("timeline.compareOpacity")}
                min={0}
                max={100}
                unit="%"
                reset={50}
                value={Math.round(comparison.opacity * 100)}
                onChange={(v) =>
                  dispatch({
                    type: "SET_CUT_COMPARISON",
                    comparison: { ...comparison, opacity: v / 100 },
                  })
                }
              />
            </div>
          )}
          <div className="flex flex-wrap gap-1">
            <button
              onClick={() => {
                step(-1);
              }}
              type="button"
            >
              {t("timeline.cutPreviousFrame")}
            </button>
            <button
              onClick={() => {
                step(1);
              }}
              type="button"
            >
              {t("timeline.cutNextFrame")}
            </button>
            <button
              aria-pressed={comparison.overlay}
              onClick={() =>
                dispatch({
                  type: "SET_CUT_COMPARISON",
                  comparison: { ...comparison, overlay: !comparison.overlay },
                })
              }
              type="button"
            >
              {t("timeline.compareOverlay")}
            </button>
            <button
              onClick={() =>
                dispatch({ type: "SET_CUT_COMPARISON", comparison: null })
              }
              type="button"
            >
              {t("timeline.closeComparison")}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

export function SourceCutReference() {
  const { state } = useEditorState();
  const t = useScopedI18n("editor");
  const comparison = state.cutComparison;
  const before = state.config.elements.find(
    (item): item is VideoElement =>
      item.type === "video" && item.id === comparison?.beforeId
  );
  if (!(comparison?.overlay && before)) {
    return null;
  }
  const config = {
    ...state.config,
    background: "transparent",
    backgroundImage: undefined,
    elements: [before],
    audioTracks: [],
  };
  return (
    <fieldset
      aria-label={t("timeline.compareReference")}
      style={{
        position: "absolute",
        inset: 0,
        opacity: comparison.opacity,
        pointerEvents: "none",
        margin: 0,
        padding: 0,
        border: 0,
        minWidth: 0,
      }}
    >
      <VideoPreviewRenderer
        config={config}
        currentFrame={before.from + before.duration - 1}
        isPlaying={false}
        onFrameUpdate={NOOP}
        onPlayingChange={NOOP}
        totalFrames={calculateTotalFrames(config)}
      />
    </fieldset>
  );
}
