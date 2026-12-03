"use client";
import { useEffect, useRef, useState } from "react";
import type { AudioTrack, VideoElement } from "./types";
import { useEditorState } from "./hooks/useEditorState";
import { loudnessSourceKey, measureClipLoudness } from "./lib/clip-loudness";
import { useVideoEditorI18n } from "./useVideoEditorI18n";

export function LoudnessControl({ clip }: { clip: AudioTrack | VideoElement }) {
  const t = useVideoEditorI18n();
  const { state, dispatch } = useEditorState();
  const [target, setTarget] = useState(-16);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  const job = useRef<AbortController | null>(null);
  const key = loudnessSourceKey(clip, state.config.fps);
  useEffect(() => {
    setBusy(false);
    return () => {
      job.current?.abort();
      job.current = null;
    };
  }, [key]);
  const normalize = async () => {
    if (job.current) return;
    const controller = new AbortController();
    job.current = controller;
    setBusy(true);
    setResult("");
    try {
      const level = await measureClipLoudness(
        clip,
        state.config.fps,
        target,
        controller.signal
      );
      if (controller.signal.aborted) return;
      if (!level) {
        setResult(t("silentLoudness"));
        return;
      }
      dispatch({
        type: "NORMALIZE_AUDIO",
        clipId: clip.id,
        expected: key,
        gain: level.gain,
        audioId: crypto.randomUUID(),
      });
      setResult(
        `${level.measured.toFixed(1)} → ${level.achieved.toFixed(1)} LUFS`
      );
    } catch {
      if (!controller.signal.aborted) setResult(t("loudnessUnavailable"));
    } finally {
      if (job.current === controller) {
        job.current = null;
        setBusy(false);
      }
    }
  };
  return (
    <div className="space-y-1 px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label={t("loudnessTarget")}
          value={target}
          disabled={busy}
          onChange={(event) => setTarget(Number(event.target.value))}
          className="h-7 rounded border border-border-strong bg-surface-raised px-1 text-xs"
        >
          {[-14, -16, -23].map((value) => (
            <option key={value} value={value}>
              {value} LUFS
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={
            busy ||
            !clip.src ||
            state.config.tracks?.some(
              (track) => track.locked && track.id === clip.trackId
            )
          }
          className="rounded border border-border-strong px-2 py-1 text-xs hover:bg-accent focus-visible:bg-accent"
          onClick={normalize}
        >
          {t(busy ? "measuringLoudness" : "normalizeLoudness")}
        </button>
      </div>
      {result && (
        <output className="text-xs text-surface-muted-foreground tabular-nums">
          {result}
        </output>
      )}
    </div>
  );
}
