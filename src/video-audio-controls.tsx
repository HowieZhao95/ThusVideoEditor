"use client";
import { useState } from "react";
import type { EditorAction } from "./hooks/useEditorState";
import { sourceHasAudio } from "./lib/source-audio";
import type { VideoElement } from "./types";

export function VideoAudioControls({
  element,
  dispatch,
  t,
}: {
  element: VideoElement;
  dispatch: (action: EditorAction) => void;
  t: (key: string) => string;
}) {
  const [status, setStatus] = useState<
    "idle" | "checking" | "silent" | "error"
  >("idle");
  const detach = async () => {
    setStatus("checking");
    try {
      if (!(await sourceHasAudio(element.src))) {
        setStatus("silent");
        return;
      }
      dispatch({
        type: "DETACH_VIDEO_AUDIO",
        elementId: element.id,
        audioId: crypto.randomUUID(),
      });
      setStatus("idle");
    } catch {
      setStatus("error");
    }
  };
  return (
    <div className="space-y-1 px-3 py-2">
      {!element.linkedAudioId && (
        <label className="flex items-center gap-2 text-xs">
          <input
            checked={element.preservePitch ?? false}
            onChange={(event) =>
              dispatch({
                type: "UPDATE_ELEMENT",
                elementId: element.id,
                patch: { preservePitch: event.target.checked },
              })
            }
            type="checkbox"
          />
          {t("timeline.preservePitch")}
        </label>
      )}
      {element.linkedAudioId ? (
        <button
          className="rounded border border-border px-2 py-1 text-xs focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() =>
            dispatch({
              type: "SET_AUDIO_LINK",
              elementId: element.id,
              linked: element.audioLinked === false,
            })
          }
          type="button"
        >
          {t(
            element.audioLinked === false
              ? "timeline.linkAudio"
              : "timeline.unlinkAudio"
          )}
        </button>
      ) : (
        <button
          className="rounded border border-border px-2 py-1 text-xs focus-visible:ring-2 focus-visible:ring-ring"
          disabled={status === "checking"}
          onClick={detach}
          type="button"
        >
          {t("timeline.detachAudio")}
        </button>
      )}
      {status === "silent" && (
        <output className="text-muted-foreground text-xs">
          {t("timeline.noSourceAudio")}
        </output>
      )}
      {status === "error" && (
        <output className="text-muted-foreground text-xs">
          {t("timeline.sourceMetadataUnavailable")}
        </output>
      )}
    </div>
  );
}
