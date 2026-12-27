"use client";
import { CheckCircle2, Scan } from "lucide-react";
import { Parameter } from "./ui/parameter";
import { useEffect, useRef, useState } from "react";
import { useEditorState } from "./hooks/useEditorState";
import { useVideoEditorI18n } from "./useVideoEditorI18n";
import type { VideoElement, Stabilization } from "./types";

export function StabilizationControls({ element }: { element: VideoElement }) {
  const { dispatch, state } = useEditorState(),
    t = useVideoEditorI18n();
  const [progress, setProgress] = useState<number | null>(null),
    [message, setMessage] = useState("");
  const job = useRef<AbortController | null>(null);
  const locked = state.config.tracks?.some((lane) => lane.id === element.trackId && lane.locked);
  const write = (value: Stabilization | undefined) =>
    dispatch({
      type: "SET_STABILIZATION",
      elementId: element.id,
      expected: element,
      value,
      fps: state.config.fps,
    });
  useEffect(() => {
    setProgress(null);
    setMessage("");
    return () => {
      job.current?.abort();
      job.current = null;
    };
  }, [element.id, element.src, element.trimStart, element.duration, element.playbackRate, state.config.fps, locked]);
  const analyze = async () => {
    if (locked || job.current) return;
    const task = new AbortController();
    job.current = task;
    setProgress(0);
    setMessage("");
    try {
      const { analyzeStabilization } = await import("./lib/analyze-stabilization");
      const result = await analyzeStabilization(element, state.config.fps, task.signal, (p) => {
        if (!task.signal.aborted) setProgress(p);
      });
      task.signal.throwIfAborted();
      write(result);
    } catch (e) {
      if (!task.signal.aborted)
        setMessage(
          t(
            e instanceof Error && e.message === "VIDEO_STABILIZATION_NO_DETAIL"
              ? "stabilizeNoDetail"
              : "timeEditFailed"
          )
        );
    } finally {
      if (job.current === task) {
        job.current = null;
        setProgress(null);
      }
    }
  };
  return (
    <fieldset disabled={locked} className="tve-stabilize">
      <p className="tve-detail-hint">{t("stabilizeHint")}</p>
      {element.stabilization && progress === null && (
        <p className="tve-stable-status">
          <CheckCircle2 size={14} />
          {t("stabilizeApplied")}
        </p>
      )}
      {progress !== null && (
        <div className="grid gap-1">
          <div className="flex justify-between tabular-nums">
            {t("stabilizeWorking")}
            <span>{Math.round(progress * 100)}%</span>
          </div>
          <progress aria-label={t("stabilizeClip")} value={progress} max={1} className="w-full accent-primary" />
        </div>
      )}
      <div className="tve-buttons">
        <button
          type="button"
          className={!element.stabilization && progress === null ? "tve-start" : undefined}
          onClick={() => {
            if (progress === null) {
              void analyze();
              return;
            }
            job.current?.abort();
            job.current = null;
            setProgress(null);
          }}
        >
          {progress === null && <Scan size={14} />}
          {t(progress !== null ? "cancelAnalysis" : element.stabilization ? "stabilizeAgain" : "stabilizeStart")}
        </button>
        {element.stabilization && progress === null && (
          <button
            type="button"
            className="rounded px-1 py-1 hover:bg-accent focus-visible:bg-accent"
            onClick={() => write(undefined)}
          >
            {t("removeStabilization")}
          </button>
        )}
      </div>
      {element.stabilization && progress === null && (
        <div className="grid gap-1">
          <span className="text-muted-foreground">{t("stabilizationStrength")}</span>
          <Parameter
            label={t("stabilizationStrength")}
            min={0}
            max={100}
            unit="%"
            value={Math.round(element.stabilization.strength * 100)}
            onChange={(strength) =>
              element.stabilization && write({ ...element.stabilization, strength: strength / 100 })
            }
          />
        </div>
      )}
      {message && (
        <output role="alert" className="text-destructive">
          {message}
        </output>
      )}
    </fieldset>
  );
}
