"use client";

import { ownsEditorKey } from "./lib/editor-shortcuts";
import { Parameter } from "./ui/parameter";
import { useEffect, useRef, useState } from "react";
import { Video } from "lucide-react";
import { uniqueName } from "./lib/editor-names";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { useEditorState } from "./hooks/useEditorState";
import { getPlaybackClockFrame } from "./hooks/usePlaybackClock";
import { sourceHasAudio } from "./lib/source-audio";
import { switchMulticam, type CreateMulticam } from "./lib/multicam-edit";
import { useVideoEditorI18n } from "./useVideoEditorI18n";
import type { VideoElement } from "./types";

const button =
  "rounded border border-border-strong px-2 py-1 hover:bg-accent focus-visible:bg-accent disabled:opacity-40";
export function MulticamControls() {
  const { state, dispatch } = useEditorState(),
    t = useVideoEditorI18n();
  const groups = state.config.multicamGroups ?? [];
  const videos = state.config.elements.filter(
    (e): e is VideoElement =>
      e.type === "video" &&
      !e.camera &&
      !state.config.tracks?.some((l) => l.id === e.trackId && l.locked)
  );
  const [open, setOpen] = useState(false),
    [creating, setCreating] = useState(false),
    [groupId, setGroupId] = useState("");
  const [name, setName] = useState(""),
    [checked, setChecked] = useState<string[]>([]),
    [masterId, setMaster] = useState("");
  const [alignment, setAlignment] = useState("starts"),
    [offsets, setOffsets] = useState<Record<string, number>>({}),
    [aligned, setAligned] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const group = groups.find((g) => g.id === groupId) ?? groups[0];
  const picks = videos.filter((v) => checked.includes(v.id)),
    master = picks.find((v) => v.id === masterId) ?? picks[0],
    fps = state.config.fps;
  const primaryName = master?.name.trim().replace(/\.[a-z0-9]{1,8}$/i, "");
  const suggestedName = uniqueName(
    primaryName ? primaryName + " · " + t("multicam") : t("cameraGroupName"),
    groups.map((g) => g.name)
  );
  const createForm = () => {
    setChecked(videos.map((v) => v.id));
    setMaster(videos[0]?.id ?? "");
    setName("");
    setCreating(true);
    setError("");
    setAlignment("starts");
    setOffsets({});
    setAligned(false);
  };
  const reset = () => {
    request.current?.abort();
    request.current = null;
    setBusy(false);
  };
  useEffect(() => () => request.current?.abort(), []);
  const choose = (id: string) => {
    if (!group) return;
    const atFrame = state.isPlaying
      ? getPlaybackClockFrame()
      : state.currentFrame;
    const edit = {
      type: "SWITCH_MULTICAM" as const,
      groupId: group.id,
      angleId: id,
      atFrame,
      id: crypto.randomUUID(),
    };
    if (switchMulticam(state.config, edit) === state.config) {
      const current = state.config.elements.find(
        (e) =>
          e.type === "video" &&
          e.camera?.groupId === group.id &&
          e.camera.angleId === id &&
          e.from <= atFrame &&
          e.from + e.duration > atFrame
      );
      setError(current ? "" : t("cameraUnavailable"));
      return;
    }
    setError("");
    dispatch(edit);
  };
  const keyboard = useRef(choose);
  keyboard.current = choose;
  useEffect(() => {
    if (!open || creating || !group) return;
    const onKey = (event: KeyboardEvent) => {
      if (
        event.repeat ||
        ownsEditorKey(event) ||
        event.altKey ||
        event.metaKey ||
        event.ctrlKey ||
        !/^[1-9]$/.test(event.key)
      )
        return;
      const angle = group.angles[Number(event.key) - 1];
      if (angle) {
        event.preventDefault();
        keyboard.current(angle.clip.id);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, creating, group]);
  const sync = async () => {
    if (!master || request.current) return;
    const task = new AbortController();
    request.current = task;
    setBusy(true);
    setError("");
    setAligned(false);
    try {
      const { cameraEnvelope, cameraOffset } = await import(
        "./lib/multicam-sync"
      );
      const reference = await cameraEnvelope(master, fps, task.signal),
        found: Record<string, number> = { [master.id]: 0 };
      for (const candidate of picks) {
        if (candidate.id === master.id) continue;
        const result = cameraOffset(
          reference,
          await cameraEnvelope(candidate, fps, task.signal)
        );
        if (!result) throw new Error("CAMERA_SYNC_AMBIGUOUS");
        found[candidate.id] = Math.round(result.offsetSeconds * fps) / fps;
      }
      task.signal.throwIfAborted();
      setOffsets(found);
      setAligned(true);
    } catch {
      if (!task.signal.aborted) setError(t("cameraSyncUnclear"));
    } finally {
      if (request.current === task) {
        request.current = null;
        setBusy(false);
      }
    }
  };
  const create = async () => {
    if (!master || picks.length < 2 || request.current) return;
    const task = new AbortController();
    request.current = task;
    setBusy(true);
    setError("");
    try {
      const id = crypto.randomUUID();
      const hasAudio =
        !!master.linkedAudioId ||
        (master.volume > 0 && (await sourceHasAudio(master.src)));
      task.signal.throwIfAborted();
      const action: CreateMulticam = {
        type: "CREATE_MULTICAM",
        id,
        name: name.trim() || suggestedName,
        masterId: master.id,
        masterHasAudio: hasAudio,
        audioId: crypto.randomUUID(),
        fps,
        angles: picks.map((v) => ({
          expected: v,
          offsetSeconds:
            alignment === "timeline"
              ? (v.from - master.from) / fps
              : alignment === "starts"
                ? 0
                : (offsets[v.id] ?? 0),
        })),
      };
      dispatch(action);
      setGroupId(id);
      setCreating(false);
    } catch {
      if (!task.signal.aborted) setError(t("cameraSyncUnclear"));
    } finally {
      if (request.current === task) {
        request.current = null;
        setBusy(false);
      }
    }
  };
  if (videos.length < 2 && !group) return null;
  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (!value) {
          reset();
          return;
        }
        setError("");
        if (!groups.length) createForm();
        else setCreating(false);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t("multicam")}
          title={t("multicam")}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:bg-accent"
        >
          <Video size={16} /> {t("multicam")}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        className="grid max-h-[min(70vh,520px)] w-72 gap-2.5 overflow-y-auto p-3 text-xs"
      >
        <h3 className="font-medium text-sm">{t("multicam")}</h3>
        {creating || !group ? (
          <fieldset disabled={busy} className="grid min-w-0 gap-2">
            <label className="grid min-w-0 gap-1">
              {t("cameraGroupName")}
              <input
                className={button}
                aria-label={t("cameraGroupName")}
                placeholder={suggestedName}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <div className="max-h-32 space-y-1 overflow-auto">
              {videos.map((v) => (
                <label className="flex items-center gap-2" key={v.id}>
                  <input
                    type="checkbox"
                    checked={checked.includes(v.id)}
                    className="accent-primary"
                    onChange={() => {
                      setAligned(false);
                      setChecked((list) =>
                        list.includes(v.id)
                          ? list.filter((id) => id !== v.id)
                          : [...list, v.id]
                      );
                    }}
                  />
                  <span className="truncate" title={v.name}>{v.name}</span>
                </label>
              ))}
            </div>
            <label className="grid min-w-0 gap-1">
              {t("masterCamera")}
              <select
                className={button + " min-w-0"}
                aria-label={t("masterCamera")}
                value={master?.id ?? ""}
                onChange={(e) => {
                  setMaster(e.target.value);
                  setAligned(false);
                }}
              >
                {picks.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid min-w-0 gap-1">
              {t("syncMethod")}
              <select
                className={button}
                aria-label={t("syncMethod")}
                value={alignment}
                onChange={(e) => {
                  setAlignment(e.target.value);
                  setAligned(false);
                }}
              >
                {["starts", "timeline", "waveform", "manual"].map((key) => (
                  <option key={key} value={key}>
                    {t(`sync_${key}`)}
                  </option>
                ))}
              </select>
            </label>
            {alignment === "waveform" && (
              <button
                className={button}
                type="button"
                disabled={picks.length < 2}
                onClick={() => void sync()}
              >
                {t("alignByAudio")}
              </button>
            )}
            {(alignment === "manual" ||
              (alignment === "waveform" && aligned)) &&
              picks
                .filter((v) => v !== master)
                .map((v) => (
                  <div key={v.id} className="grid min-w-0 gap-1">
                    <span className="flex gap-1">
                      <span className="truncate" title={v.name}>{v.name}</span>
                      <span className="shrink-0 text-muted-foreground">· {t("syncOffset")}</span>
                    </span>
                    <Parameter
                      label={v.name + " " + t("syncOffset")}
                      min={-Math.round(5 * fps)}
                      max={Math.round(5 * fps)}
                      soft
                      reset={0}
                      fps={fps}
                      value={Math.round((offsets[v.id] ?? 0) * fps)}
                      onChange={(frames) =>
                        setOffsets((current) => ({ ...current, [v.id]: frames / fps }))
                      }
                    />
                  </div>
                ))}
            <button
              type="button"
              className={button}
              disabled={
                picks.length < 2 ||
                (alignment === "waveform" && !aligned)
              }
              onClick={() => void create()}
            >
              {t("createMulticam")}
            </button>
            {group && (
              <button type="button" onClick={() => setCreating(false)}>
                {t("backToAngles")}
              </button>
            )}
          </fieldset>
        ) : (
          <>
            <select
              aria-label={t("cameraGroupName")}
              className={button}
              value={group.id}
              onChange={(e) => setGroupId(e.target.value)}
            >
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-1">
              {group.angles.map((angle, i) => (
                <button
                  key={angle.clip.id}
                  type="button"
                  className={button}
                  aria-keyshortcuts={i < 9 ? String(i + 1) : undefined}
                  onClick={() => choose(angle.clip.id)}
                >
                  {i + 1} · {angle.clip.name}
                </button>
              ))}
            </div>
            <span className="text-surface-muted-foreground">
              {t("cameraCutHint")}
            </span>
            {videos.length >= 2 && (
              <button type="button" className={button} onClick={createForm}>
                {t("createMulticam")}
              </button>
            )}
          </>
        )}
        {busy && (
          <button type="button" className={button} onClick={reset}>
            {t("cancelAnalysis")}
          </button>
        )}
        {error && <output className="text-destructive">{error}</output>}
      </PopoverContent>
    </Popover>
  );
}
