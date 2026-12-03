"use client";

import { Volume2, VolumeX } from "lucide-react";
import type { AudioTrack } from "./types";
import { AUDIO_TRACK_COLOR, TRACK_HEIGHT } from "./types";
import { useEditorState } from "./hooks/useEditorState";

interface AudioTrackRowProps {
  track: AudioTrack;
  zoomLevel: number;
  scrollLeft: number;
  onStartDrag: (trackId: string, type: "move" | "resize-left" | "resize-right", x: number) => void;
}

export function AudioTrackRow({
  track,
  zoomLevel,
  scrollLeft,
}: AudioTrackRowProps) {
  const { state, dispatch } = useEditorState();
  const isSelected = state.selectedAudioTrackId === track.id;

  const left = track.from * zoomLevel - scrollLeft;
  const width = track.duration * zoomLevel;

  return (
    <div
      className="flex items-center border-b border-white/[0.03] hover:bg-white/[0.02]"
      style={{ height: TRACK_HEIGHT }}
    >
      {/* Track label */}
      <div className="flex items-center gap-1.5 w-32 shrink-0 px-2 text-xs text-white/40 truncate border-r border-white/[0.04]">
        <div
          className="w-2 h-2 rounded-full shrink-0"
          style={{ backgroundColor: AUDIO_TRACK_COLOR }}
        />
        <span className="truncate">{track.name}</span>
        <button
          type="button"
          onClick={() =>
            dispatch({
              type: "UPDATE_AUDIO_TRACK",
              trackId: track.id,
              patch: { volume: track.volume === 0 ? 1 : 0 },
            })
          }
          className="ml-auto shrink-0 text-white/30 hover:text-white/60"
        >
          {track.volume === 0 ? (
            <VolumeX className="h-3 w-3" />
          ) : (
            <Volume2 className="h-3 w-3" />
          )}
        </button>
      </div>

      {/* Track content */}
      <div className="flex-1 relative h-full">
        <button
          type="button"
          className={`absolute h-5 top-1 rounded-[4px] cursor-grab active:cursor-grabbing transition-shadow duration-150 hover:brightness-110 ${
            isSelected ? "ring-2 ring-white/90 shadow-[0_0_8px_rgba(255,255,255,0.3)]" : ""
          }`}
          style={{
            left: Math.max(0, left),
            width: Math.max(4, width),
            background: `linear-gradient(to right, ${AUDIO_TRACK_COLOR}cc, ${AUDIO_TRACK_COLOR}99)`,
            border: `1px solid ${AUDIO_TRACK_COLOR}33`,
          }}
          onClick={() =>
            dispatch({ type: "SELECT_AUDIO_TRACK", trackId: track.id })
          }
        >
          {/* Fade in indicator */}
          {track.fadeIn > 0 && (
            <div
              className="absolute left-0 top-0 bottom-0 opacity-30"
              style={{
                width: track.fadeIn * zoomLevel,
                background: `linear-gradient(to right, transparent, ${AUDIO_TRACK_COLOR})`,
              }}
            />
          )}
          {/* Fade out indicator */}
          {track.fadeOut > 0 && (
            <div
              className="absolute right-0 top-0 bottom-0 opacity-30"
              style={{
                width: track.fadeOut * zoomLevel,
                background: `linear-gradient(to left, transparent, ${AUDIO_TRACK_COLOR})`,
              }}
            />
          )}
        </button>
      </div>
    </div>
  );
}
