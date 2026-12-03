"use client";

import { Import, Loader2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useEditorState } from "./hooks/useEditorState";
import { getPlaybackClockFrame } from "./hooks/usePlaybackClock";
import {
  readTimelineMedia,
  type TimelineImport,
} from "./lib/import-timeline-media";
import { useVideoEditorI18n } from "./useVideoEditorI18n";

export function ImportMediaButton({
  upload,
}: {
  upload: (file: File, signal?: AbortSignal) => Promise<string | null>;
}) {
  const t = useVideoEditorI18n();
  const { state, dispatch } = useEditorState();
  const picker = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [active, setActive] = useState(false);
  const [failed, setFailed] = useState<File[]>([]);
  useEffect(() => () => controller.current?.abort(), []);

  const append = async (files: File[]) => {
    if (!files.length || controller.current) return;
    const request = new AbortController();
    controller.current = request;
    setActive(true);
    setFailed([]);
    const atFrame = state.isPlaying
      ? getPlaybackClockFrame()
      : state.currentFrame;
    const ready: TimelineImport[] = [];
    const errors: File[] = [];
    try {
      for (const file of files) {
        try {
          const media = await readTimelineMedia(file, request.signal);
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
          errors.push(file);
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
  return (
    <div className="flex items-center gap-1">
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
        onClick={() => picker.current?.click()}
        className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-xs font-medium hover:bg-accent focus-visible:bg-accent disabled:opacity-60"
      >
        {active ? (
          <Loader2
            size={14}
            className="animate-spin motion-reduce:animate-none"
          />
        ) : (
          <Import size={14} />
        )}
        {t("importMedia")}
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
      {failed.length > 0 && (
        <button
          type="button"
          onClick={() => void append(failed)}
          title={failed.map((file) => file.name).join("\n")}
          className="rounded px-2 py-1 text-xs text-destructive hover:bg-accent focus-visible:bg-accent"
        >
          {t("retryMediaImport", { count: failed.length })}
        </button>
      )}
    </div>
  );
}
