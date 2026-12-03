"use client";

import { useScopedI18n } from "./i18n";
import { AudioLines, ChevronRight, X } from "lucide-react";
import { lazy, Suspense } from "react";
import { useEffect, useRef, useState } from "react";
import type { SoundAssetReader } from "./sound-assets";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "./ui/dialog";
import type { EditorAction } from "./hooks/useEditorState";
import { readTimelineMedia } from "./lib/import-timeline-media";
import { storedVideoReference } from "./lib/video-media-references";
import { AudioTrackSchema } from "./types";
import { useVideoEditorI18n } from "./useVideoEditorI18n";

function LoadingSounds() {
  const t = useVideoEditorI18n();
  return (
    <p
      role="status"
      className="px-5 py-3 text-sm text-surface-muted-foreground"
    >
      {t("loadingSounds")}
    </p>
  );
}

const SoundAssetPicker = lazy(() =>
  import("./SoundAssetPicker").then(({ SoundAssetPicker }) => ({ default: SoundAssetPicker })),
);

type Props = {
  library?: SoundAssetReader;
  upload?: (file: File, signal?: AbortSignal) => Promise<string | null>;
  getFrame?: () => number;
  dispatch: (action: EditorAction) => void;
  frame: number;
  fps: number;
  isPlaying?: boolean;
};

export function SoundLibrary({
  library,
  upload,
  dispatch,
  frame,
  fps,
  getFrame,
  isPlaying,
}: Props) {
  const t = useVideoEditorI18n();
  const common = useScopedI18n("common");
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  function add(name: string, src: string, seconds: number, from: number) {
    dispatch({
      type: "ADD_AUDIO_TRACK",
      track: AudioTrackSchema.parse({
        id: crypto.randomUUID(),
        name,
        src: storedVideoReference(src),
        from,
        duration: Math.max(1, Math.round(seconds * fps)),
      }),
    });
  }
  const entry =
    "mx-3 my-3 flex min-h-11 w-[calc(100%-1.5rem)] items-center gap-2.5 rounded-lg border border-border-strong bg-surface-raised px-3 text-left text-sm font-medium text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring";
  if (!library) {
    if (!upload) return null;
    return (
      <>
        <label
          className={`${entry} cursor-pointer focus-within:ring-2 focus-within:ring-ring`}
        >
          <AudioLines aria-hidden className="size-4 shrink-0" />
          {t("soundUpload")}
          <input
            type="file"
            accept="audio/*"
            className="sr-only"
            onChange={async (event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (!file) return;
              pending.current?.abort();
              const controller = new AbortController();
              pending.current = controller;
              const from = getFrame?.() ?? frame;
              setFailed(false);
              try {
                const { kind, seconds } = await readTimelineMedia(
                  file,
                  controller.signal,
                );
                if (kind !== "audio")
                  throw new Error("VIDEO_IMPORT_UNSUPPORTED");
                const src = await upload(file, controller.signal);
                controller.signal.throwIfAborted();
                if (!src) throw new Error("AUDIO_UPLOAD_FAILED");
                add(file.name, src, seconds, from);
              } catch {
                if (!controller.signal.aborted) setFailed(true);
              }
            }}
          />
        </label>
        {failed && (
          <p role="alert" className="px-3 text-xs text-destructive">
            {t("soundError")}
          </p>
        )}
      </>
    );
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next && isPlaying)
          dispatch({ type: "SET_PLAYING", playing: false });
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <button type="button" className={entry}>
          <AudioLines className="size-4 shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 flex-1">{t("browseLibrarySounds")}</span>
          <ChevronRight
            className="size-4 text-surface-muted-foreground"
            aria-hidden
          />
        </button>
      </DialogTrigger>
      {open && (
        <DialogContent
          showCloseButton={false}
          aria-modal="true"
          aria-describedby={undefined}
          className="flex h-[min(36rem,88dvh)] min-h-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-[46rem]"
        >
          <div className="flex shrink-0 items-center justify-between gap-4 px-5 py-3">
            <DialogTitle>{t("soundLibrary")}</DialogTitle>
            <DialogClose asChild>
              <button
                type="button"
                aria-label={common("close")}
                className="grid size-9 place-items-center rounded-full text-surface-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-4" />
              </button>
            </DialogClose>
          </div>
          <Suspense fallback={<LoadingSounds />}>
          <SoundAssetPicker
            library={library}
            onInsert={({ name, src, seconds }) => {
              add(name, src, seconds, getFrame?.() ?? frame);
              setOpen(false);
            }}
          />
          </Suspense>
        </DialogContent>
      )}
    </Dialog>
  );
}
