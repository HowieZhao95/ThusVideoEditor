"use client";
import { useContext, useEffect, useRef, useState } from "react";
import { RotateCcw, X } from "lucide-react";
import { normalizeMediaReference } from "./media-environment";
import { useEditorState } from "./hooks/useEditorState";
import { ClipMediaHostContext } from "./clip-time-controls";
import {
  applyClipRetime,
  type ApplyClipRetime,
  type RetimeOutput,
} from "./lib/clip-time-edits";
import { curveRate, setSpeedCurve, sourceForClip } from "./lib/speed-curve";
import { useVideoEditorI18n } from "./useVideoEditorI18n";
import type { RetimeSource, SpeedCurve, VideoElement } from "./types";

const presets = {
  steady: [1, 1],
  fastSlowFast: [2, 0.4, 2],
  slowFastSlow: [0.5, 3, 0.5],
  accelerate: [0.5, 1, 3],
  decelerate: [3, 1, 0.5],
};
const control =
  "h-7 min-w-0 rounded border border-border-strong bg-surface-raised px-1 text-xs tabular-nums";
const button =
  "rounded border border-border-strong px-2 py-1 hover:bg-accent focus-visible:bg-accent disabled:opacity-40";
function resultSpec(
  recipe: RetimeSource,
  fps: number,
  restore: boolean
): RetimeOutput {
  return restore
    ? {
        src: recipe.src,
        duration: Math.max(
          1,
          Math.round((recipe.endSeconds - recipe.startSeconds) * fps)
        ),
        trimStart: recipe.startSeconds * fps,
        loop: recipe.loop,
      }
    : {
        src: recipe.src,
        duration: Math.round(recipe.outputSeconds * fps),
        trimStart: 0,
        retimeSource: recipe,
      };
}

export function SpeedCurveControls({ element }: { element: VideoElement }) {
  const t = useVideoEditorI18n(),
    host = useContext(ClipMediaHostContext);
  const { state, dispatch } = useEditorState(),
    fps = state.config.fps;
  const base = sourceForClip(element, fps);
  const [points, setPoints] = useState<SpeedCurve>(base.points),
    [reverse, setReverse] = useState(base.reverse);
  const [preset, setPreset] = useState("custom"),
    [progress, setProgress] = useState<number | null>(null),
    [error, setError] = useState("");
  const job = useRef<AbortController | null>(null);
  const signature = JSON.stringify([
    element.id,
    element.src,
    element.from,
    element.duration,
    element.trimStart,
    element.playbackRate,
    element.preservePitch,
    element.linkedAudioId,
    element.audioLinked,
    fps,
    base,
  ]);
  const sourceRef = useRef(base);
  sourceRef.current = base;
  useEffect(() => {
    setPoints(sourceRef.current.points);
    setReverse(sourceRef.current.reverse);
    setPreset("custom");
    setError("");
    setProgress(null);
    return () => {
      job.current?.abort();
      job.current = null;
    };
  }, [signature]);
  const recipe = setSpeedCurve(base, points, reverse, fps);
  const busy = progress !== null;
  const editPoint = (
    index: number,
    key: "position" | "rate",
    value: number
  ) => {
    if (!Number.isFinite(value)) return;
    const min =
      key === "rate" ? 0.25 : (points[index - 1]?.position ?? 0) + 0.005;
    const max = key === "rate" ? 4 : (points[index + 1]?.position ?? 1) - 0.005;
    setPreset("custom");
    setPoints(
      points.map((p, i) =>
        i === index ? { ...p, [key]: Math.max(min, Math.min(max, value)) } : p
      )
    );
  };
  const addPoint = () => {
    let index = 1;
    for (let i = 2; i < points.length; i++)
      if (
        points[i].position - points[i - 1].position >
        points[index].position - points[index - 1].position
      )
        index = i;
    const position = (points[index - 1].position + points[index].position) / 2;
    setPreset("custom");
    setPoints([
      ...points.slice(0, index),
      { position, rate: curveRate(points, position) },
      ...points.slice(index),
    ]);
  };
  const apply = async (restore: boolean) => {
    if (job.current || !host.upload) return;
    const pair =
      element.audioLinked !== false
        ? state.config.audioTracks?.find((a) => a.id === element.linkedAudioId)
        : undefined;
    const audioRecipe = pair
      ? setSpeedCurve(sourceForClip(pair, fps), points, reverse, fps)
      : undefined;
    const reuse =
      audioRecipe &&
      normalizeMediaReference(audioRecipe.src) ===
        normalizeMediaReference(recipe.src) &&
      audioRecipe.startSeconds === recipe.startSeconds &&
      audioRecipe.endSeconds === recipe.endSeconds &&
      audioRecipe.loop === recipe.loop &&
      pair?.preservePitch === element.preservePitch;
    const edit: ApplyClipRetime = {
      type: "APPLY_CLIP_RETIME",
      elementId: element.id,
      expected: element,
      fps,
      output: resultSpec(recipe, fps, restore),
      ...(pair && audioRecipe
        ? {
            linked: {
              expected: pair,
              output: resultSpec(audioRecipe, fps, restore),
            },
          }
        : {}),
    };
    if (applyClipRetime(state.config, edit) === state.config) {
      setError(t("timeEditConflict"));
      return;
    }
    if (restore) {
      dispatch(edit);
      return;
    }
    const controller = new AbortController();
    job.current = controller;
    setProgress(0);
    setError("");
    try {
      if (state.isPlaying) dispatch({ type: "SET_PLAYING", playing: false });
      const { renderRetimedMedia } = await import("./lib/render-retimed-media");
      const delivery = { upload: host.upload, openStream: host.openStream };
      const share = pair && !reuse ? 0.8 : 1;
      edit.output = await renderRetimedMedia(recipe, fps, delivery, {
        signal: controller.signal,
        preservePitch: element.preservePitch,
        onProgress: (p) => {
          if (!controller.signal.aborted) setProgress(p * share);
        },
      });
      if (edit.linked && audioRecipe)
        edit.linked.output = reuse
          ? edit.output
          : await renderRetimedMedia(audioRecipe, fps, delivery, {
              audioOnly: true,
              signal: controller.signal,
              preservePitch: pair?.preservePitch,
              onProgress: (p) => {
                if (!controller.signal.aborted)
                  setProgress(share + p * (1 - share));
              },
            });
      controller.signal.throwIfAborted();
      dispatch(edit);
    } catch {
      if (!controller.signal.aborted) setError(t("timeEditFailed"));
    } finally {
      if (job.current === controller) {
        job.current = null;
        setProgress(null);
      }
    }
  };
  return (
    <details className="mx-3 my-1 rounded-md border border-surface-divider px-2 py-1.5 text-xs">
      <summary className="cursor-pointer font-medium">
        {t("speedCurve")}
      </summary>
      <fieldset disabled={busy} className="mt-2 grid gap-2">
        <select
          aria-label={t("speedPreset")}
          value={preset}
          className={control}
          onChange={(e) => {
            const key = e.target.value as keyof typeof presets;
            if (!presets[key]) return;
            setPreset(key);
            setPoints(
              presets[key].map((rate, i, all) => ({
                position: i / (all.length - 1),
                rate,
              }))
            );
          }}
        >
          <option value="custom">{t("customSpeed")}</option>
          {(Object.keys(presets) as (keyof typeof presets)[]).map((key) => (
            <option key={key} value={key}>
              {t(`speed_${key}`)}
            </option>
          ))}
        </select>
        <svg
          aria-hidden="true"
          viewBox="0 0 220 70"
          className="w-full rounded bg-surface-panel"
        >
          <path
            d="M 5 52.8 H 215 M 5 8 V 64"
            fill="none"
            stroke="var(--border)"
          />
          <polyline
            points={points
              .map(
                (p) =>
                  `${5 + 210 * p.position},${64 - ((p.rate - 0.25) * 56) / 3.75}`
              )
              .join(" ")}
            stroke="var(--primary)"
            fill="none"
            strokeWidth={2}
          />
          {points.map((p, i) => (
            <circle
              key={i}
              cx={5 + 210 * p.position}
              cy={64 - ((p.rate - 0.25) * 56) / 3.75}
              r={3}
              fill="var(--primary)"
            />
          ))}
        </svg>
        <div className="grid gap-1">
          {points.map((p, i) => (
            <div key={i} className="flex items-center gap-1">
              <input
                type="number"
                aria-label={`${t("pointPosition")} ${i + 1}`}
                value={Number((100 * p.position).toFixed(2))}
                min={0}
                max={100}
                step={1}
                disabled={i === 0 || i === points.length - 1}
                onChange={(e) =>
                  editPoint(i, "position", e.currentTarget.valueAsNumber / 100)
                }
                className={control + " w-14"}
              />
              <span>%</span>
              <input
                type="number"
                aria-label={`${t("pointSpeed")} ${i + 1}`}
                value={Number(p.rate.toFixed(3))}
                min={0.25}
                max={4}
                step={0.05}
                onChange={(e) =>
                  editPoint(i, "rate", e.currentTarget.valueAsNumber)
                }
                className={control + " w-16"}
              />
              <span>×</span>
              {i > 0 && i < points.length - 1 && (
                <button
                  type="button"
                  className={button}
                  aria-label={t("removeSpeedPoint")}
                  onClick={() => {
                    setPreset("custom");
                    setPoints(points.filter((_, n) => n !== i));
                  }}
                >
                  <X size={12} />
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            className={button}
            disabled={points.length >= 32}
            onClick={addPoint}
          >
            {t("addSpeedPoint")}
          </button>
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={reverse}
              onChange={(e) => setReverse(e.target.checked)}
            />
            {t("reverseClip")}
          </label>
        </div>
        <output
          aria-label={t("retimedDuration")}
          className="tabular-nums text-surface-muted-foreground"
        >
          {t("retimedDuration")} · {recipe.outputSeconds.toFixed(2)}{" "}
          {t("seconds")}
        </output>
        <div className="flex gap-2">
          <button
            type="button"
            className={button}
            disabled={
              !host.upload ||
              state.config.tracks?.some(
                (l) => l.locked && l.id === element.trackId
              )
            }
            onClick={() => void apply(false)}
          >
            {t("applyTimeRemap")}
          </button>
          {element.retimeSource && (
            <button
              type="button"
              className={button}
              title={t("restoreSourceTiming")}
              aria-label={t("restoreSourceTiming")}
              onClick={() => void apply(true)}
            >
              <RotateCcw size={14} />
            </button>
          )}
        </div>
      </fieldset>
      {busy && (
        <div className="flex items-center gap-2">
          <progress
            aria-label={t("applyTimeRemap")}
            value={progress ?? 0}
            max={1}
            className="w-full accent-primary"
          />
          <button
            type="button"
            className={button}
            onClick={() => {
              job.current?.abort();
              job.current = null;
              setProgress(null);
            }}
          >
            {t("cancelImport")}
          </button>
        </div>
      )}
      {error && <output className="text-destructive">{error}</output>}
    </details>
  );
}
