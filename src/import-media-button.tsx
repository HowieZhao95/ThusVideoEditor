"use client";

import { CircleAlert, Plus, Loader2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useEditorState } from "./hooks/useEditorState";
import { getPlaybackClockFrame } from "./hooks/usePlaybackClock";
import {
  readTimelineMedia,
  type TimelineImport,
} from "./lib/import-timeline-media";
import { useVideoEditorI18n } from "./useVideoEditorI18n";

export type MediaUpload = (file: File, signal?: AbortSignal) => Promise<string | null>;
type ImportFailure = { file: File; reason: "importEmptyFile" | "importUnreadable" | "importStorageFailed" };

export function useMediaImport(upload?: MediaUpload) {
  const t = useVideoEditorI18n();
  const { state, dispatch } = useEditorState();
  const picker = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [active, setActive] = useState(false);
  const [failed, setFailed] = useState<ImportFailure[]>([]);
  const choose = () => picker.current?.click();
  useEffect(() => () => controller.current?.abort(), []);

  const append = async (files: File[]) => {
    if (!upload || !files.length || controller.current) return;
    const request = new AbortController();
    controller.current = request;
    setActive(true);
    setFailed([]);
    const atFrame = state.isPlaying
      ? getPlaybackClockFrame()
      : state.currentFrame;
    const ready: TimelineImport[] = [];
    const errors: ImportFailure[] = [];
    try {
      for (const file of files) {
        let reason: ImportFailure["reason"] = "importUnreadable";
        try {
          const media = await readTimelineMedia(file, request.signal);
          reason = "importStorageFailed";
          const src = await upload(file, request.signal);
          if (!src) throw new Error("VIDEO_IMPORT_UPLOAD_FAILED");
          ready.push({
            ...media,
            id: crypto.randomUUID(),
            name: file.name,
            src,
          });
        } catch {
          if (request.signal.aborted) return;
          errors.push({ file, reason: file.size ? reason : "importEmptyFile" });
        }
        if (request.signal.aborted) return;
      }
      if (ready.length)
        dispatch({
          type: "IMPORT_MEDIA",
          items: ready,
          atFrame,
          trackId: state.selectedTrackId,
        });
      setFailed(errors);
    } finally {
      if (controller.current === request) {
        controller.current = null;
        if (!request.signal.aborted) setActive(false);
      }
    }
  };
  const trigger = (
    <div className="tve-import flex items-center gap-1">
      <input
        ref={picker}
        type="file"
        aria-label={t("importMedia")}
        accept="video/*,audio/*,image/*"
        multiple
        hidden
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          void append(files);
        }}
      />
      <button
        type="button"
        disabled={active}
        aria-label={t("importMedia")}
        title={t("importMedia")}
        onClick={choose}
        className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-xs font-medium hover:bg-accent focus-visible:bg-accent disabled:opacity-60"
      >
        {active ? (
          <Loader2
            size={14}
            className="animate-spin motion-reduce:animate-none"
          />
        ) : (
          <Plus size={14} />
        )}
        <span>{t("importShort")}</span>
      </button>
      {active && (
        <button
          type="button"
          aria-label={t("cancelImport")}
          title={t("cancelImport")}
          className="rounded p-1 hover:bg-accent focus-visible:bg-accent"
          onClick={() => {
            controller.current?.abort();
            controller.current = null;
            setActive(false);
          }}
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
  const feedback = failed.length > 0 ? (
    <div className="tve-import tve-import-feedback">
      <div className="tve-import-title">
        <CircleAlert size={14} />
        <strong>{t("importFailed")}</strong>
        <button type="button" className="tve-icon" aria-label={t("dismissImportError")} onClick={() => setFailed([])}>
          <X size={14} />
        </button>
      </div>
      <ul role="alert">
        {failed.map(({ file, reason }, i) => (
          <li key={i}>
            <bdi title={file.name}>{file.name}</bdi>
            <span>{t(reason)}</span>
          </li>
        ))}
      </ul>
      <div className="tve-import-recovery">
        <button type="button" onClick={choose}>{t("chooseMediaAgain")}</button>
        <button
          type="button"
          onClick={() => void append(failed.map(({ file }) => file))}
          title={failed.map(({ file }) => file.name).join("\n")}
        >
          {t("retryMediaImport", { count: failed.length })}
        </button>
      </div>
    </div>
  ) : null;
  return { append, active, trigger, feedback, choose, button: <>{trigger}{feedback}</> };
}

export function ImportMediaButton({ upload }: { upload: MediaUpload }) {
  return useMediaImport(upload).button;
}
