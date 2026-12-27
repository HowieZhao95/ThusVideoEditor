"use client";
import { Parameter } from "./ui/parameter";
import { useContext, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Minus, Plus, RotateCcw } from "lucide-react";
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

const graph = { left: 39, right: 296, top: 13, bottom: 130, width: 310, height: 146 };
const graphWidth = graph.right - graph.left;
const graphHeight = graph.bottom - graph.top;
const graphX = (position: number) => graph.left + position * graphWidth;
const graphY = (rate: number) => graph.bottom - (rate - 0.25) / 3.75 * graphHeight;

function CurveChart({ points, active, select, move }: {
  points: SpeedCurve;
  active: number;
  select: (index: number) => void;
  move: (index: number, position: number, rate: number) => void;
}) {
  const t = useVideoEditorI18n();
  const path = points.map(p => graphX(p.position) + "," + graphY(p.rate)).join(" ");
  const x = graphX(points[active].position);
  return (
    <div className="relative w-full rounded-md bg-background">
      <svg aria-hidden="true" viewBox="0 0 310 146" className="w-full">
        {[4, 3, 2, 1, 0.25].map(rate => (
          <g key={rate} transform={"translate(0," + graphY(rate) + ")"}>
            <text x="6" y="4" fontSize="10" fill="currentColor" className="text-muted-foreground">
              {rate}×
            </text>
            <line x1={graph.left} x2={graph.right} stroke="#42434d" strokeDasharray="3 3" />
          </g>
        ))}
        <polygon points={graph.left + ",130 " + path + " " + graph.right + ",130"}
          fill="currentColor" className="text-primary" opacity={0.13} />
        <polyline points={path} stroke="currentColor" className="text-primary" fill="none" strokeWidth={2} />
        <line x1={x} x2={x} y1={graph.top} y2={graph.bottom}
          stroke="currentColor" className="text-primary" strokeDasharray="3 3" />
      </svg>
      {points.map((p, i) => (
        <button
          key={i}
          type="button"
          aria-label={t("curvePoint") + " " + (i + 1)}
          aria-pressed={i === active}
          className="absolute grid size-5 -translate-x-1/2 -translate-y-1/2 touch-none place-items-center rounded-full"
          style={{
            left: graphX(p.position) / graph.width * 100 + "%",
            top: graphY(p.rate) / graph.height * 100 + "%",
          }}
          onClick={() => select(i)}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            select(i);
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            const rect = e.currentTarget.parentElement!.getBoundingClientRect();
            const x = (e.clientX - rect.left) / rect.width * graph.width;
            const y = (e.clientY - rect.top) / rect.height * graph.height;
            const position = (x - graph.left) / graphWidth;
            const rate = 0.25 + (graph.bottom - y) / graphHeight * 3.75;
            move(i, Math.round(position * 1000) / 1000, Math.round(rate * 20) / 20);
          }}
        >
          <span className={i === active
            ? "size-2.5 rounded-full border-2 border-primary bg-white ring-4 ring-primary/25"
            : "size-2 rounded-full bg-primary"} />
        </button>
      ))}
    </div>
  );
}

export function SpeedCurveControls({ element }: { element: VideoElement }) {
  const t = useVideoEditorI18n(),
    host = useContext(ClipMediaHostContext);
  const { state, dispatch } = useEditorState(),
    fps = state.config.fps;
  const base = sourceForClip(element, fps);
  const [points, setPoints] = useState<SpeedCurve>(base.points),
    [reverse, setReverse] = useState(base.reverse);
  const [pointIndex, selectPoint] = useState(0);
  const active = Math.min(pointIndex, points.length - 1);
  const point = points[active];
  const fixed = active === 0 || active === points.length - 1;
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
    selectPoint(Math.floor((sourceRef.current.points.length - 1) / 2));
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
  const editPoint = (index: number, position: number, rate: number) => {
    const lower = (points[index - 1]?.position ?? 0) + 0.005;
    const upper = (points[index + 1]?.position ?? 1) - 0.005;
    const next = {
      position: index === 0 || index === points.length - 1 || lower > upper
        ? points[index].position
        : Math.max(lower, Math.min(upper, position)),
      rate: Math.max(0.25, Math.min(4, rate)),
    };
    setPreset("custom");
    setPoints(points.map((p, i) => i === index ? next : p));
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
    selectPoint(index);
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
    <details
      className="mx-3 my-1 rounded-md border border-surface-divider px-2 py-1.5 text-xs"
      onToggle={(e) => {
        if (e.currentTarget.open) {
          e.currentTarget.scrollIntoView({ block: "start", inline: "nearest" });
        }
      }}
    >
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
            selectPoint(Math.floor((presets[key].length - 1) / 2));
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
        <CurveChart points={points} active={active} select={selectPoint} move={editPoint} />
        <div className="flex items-center gap-1">
          <button type="button" className="tve-icon" title={t("previousPoint")}
            disabled={active === 0} onClick={() => selectPoint(active - 1)}>
            <ChevronLeft />
          </button>
          <span className="tabular-nums">
            {t("curvePoint")} {active + 1} <span className="text-muted-foreground">/ {points.length}</span>
          </span>
          <button type="button" className="tve-icon" title={t("nextPoint")}
            disabled={active === points.length - 1} onClick={() => selectPoint(active + 1)}>
            <ChevronRight />
          </button>
          <div className="ml-auto flex">
            <button type="button" className="tve-icon" title={t("removeSpeedPoint")}
              disabled={fixed} onClick={() => {
                setPreset("custom");
                setPoints(points.filter((_, i) => i !== active));
              }}>
              <Minus />
            </button>
            <button type="button" className="tve-icon" title={t("addSpeedPoint")}
              disabled={points.length >= 32} onClick={addPoint}>
              <Plus />
            </button>
          </div>
        </div>
        <div className="tve-row">
          <span>{t("position")}</span>
          <div>
            <Parameter
              key={active}
              label={t("pointPosition") + " " + (active + 1)}
              value={Number((point.position * 100).toFixed(2))}
              min={fixed ? 0 : Number((100 * points[active - 1].position + 0.5).toFixed(2))}
              max={fixed ? 100 : Number((100 * points[active + 1].position - 0.5).toFixed(2))}
              step={0.01}
              unit="%"
              disabled={fixed}
              onChange={(v) => editPoint(active, v / 100, point.rate)}
            />
          </div>
        </div>
        <div className="tve-row">
          <span>{t("speed")}</span>
          <div>
            <Parameter
              key={active}
              label={t("pointSpeed") + " " + (active + 1)}
              value={Number(point.rate.toFixed(3))}
              min={0.25}
              max={4}
              step={0.05}
              reset={1}
              unit="×"
              onChange={(v) => editPoint(active, point.position, v)}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={reverse}
              onChange={(e) => setReverse(e.target.checked)}
            />
            {t("reverseClip")}
          </label>
          <output
            aria-label={t("retimedDuration")}
            className="tabular-nums text-surface-muted-foreground"
          >
            {t("retimedDuration")} · {recipe.outputSeconds.toFixed(2)}{" "}
            {t("seconds")}
          </output>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            className="flex-1 rounded-md bg-primary px-2 py-2 font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-40"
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
