"use client";
import { useEffect, useRef, useState } from "react";
import {
  normalizeMediaReference,
  isStoredMediaReference,
} from "./media-environment";
import { fileFromMediaLink } from "./lib/video-media-references";
import { useVideoEditorI18n } from "./useVideoEditorI18n";

export function AudioSourceField({
  src,
  linked,
  upload,
  onChange,
}: {
  src: string;
  linked: boolean;
  upload?: (file: File, signal?: AbortSignal) => Promise<string | null>;
  onChange: (src: string) => void;
}) {
  const t = useVideoEditorI18n(),
    [draft, setDraft] = useState(src),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    setDraft(src);
    setError(false);
    setBusy(false);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [src]);
  const apply = async () => {
    const input = draft.trim(),
      path = normalizeMediaReference(input);
    if (linked || request.current || input === src) return;
    if (isStoredMediaReference(path)) {
      onChange(path);
      return;
    }
    if (!upload || !/^https?:\/\//i.test(input)) {
      setError(true);
      return;
    }
    const task = new AbortController();
    request.current = task;
    setBusy(true);
    setError(false);
    try {
      const file = await fileFromMediaLink(input, task.signal);
      if (
        file.type &&
        !/^(audio|video)\//i.test(file.type) &&
        file.type !== "application/octet-stream"
      )
        throw new Error("VIDEO_MEDIA_NOT_UPLOADED");
      const result = normalizeMediaReference((await upload(file, task.signal)) ?? "");
      task.signal.throwIfAborted();
      if (!isStoredMediaReference(result))
        throw new Error("VIDEO_MEDIA_NOT_UPLOADED");
      onChange(result);
    } catch {
      if (!task.signal.aborted) setError(true);
    } finally {
      if (request.current === task) {
        setBusy(false);
        request.current = null;
      }
    }
  };
  return (
    <div className="grid gap-1">
      <input
        type="text"
        value={draft}
        readOnly={linked}
        disabled={busy}
        placeholder="https://..."
        aria-label={t("url")}
        onChange={(e) => {
          setDraft(e.target.value);
          setError(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void apply();
          }
        }}
        className="h-7 w-full rounded border border-border-strong bg-surface-raised px-2 font-mono text-xs focus-visible:ring-2 focus-visible:ring-ring"
      />
      {!linked && draft.trim() !== src && (
        <button
          type="button"
          disabled={busy}
          className="rounded border px-2 py-1 text-xs"
          onClick={() => void apply()}
        >
          {t("importMediaLink")}
        </button>
      )}
      {error && (
        <output className="text-xs text-destructive">
          {t("mediaLinkFailed")}
        </output>
      )}
    </div>
  );
}
