"use client";

import { Plus, Trash2 } from "lucide-react";
import { useEditorState } from "./hooks/useEditorState";
import {
  ELEMENT_TYPE_COLORS,
  AUDIO_TRACK_COLOR,
  DEFAULT_TRACKS,
  type Track,
} from "./types";

export function LayerPanel() {
  const { state, dispatch } = useEditorState();
  const tracks: Track[] = state.config.tracks ?? [...DEFAULT_TRACKS];
  const elements = state.config.elements;
  const audioClips = state.config.audioTracks ?? [];

  return (
    <div className="h-full flex flex-col bg-neutral-900/70 backdrop-blur-xl border-r border-white/[0.06]">
      {/* Header */}
      <div className="flex items-center justify-between p-3 border-b border-white/[0.06]">
        <span className="text-[11px] font-medium uppercase tracking-wider text-white/40">
          Layers
        </span>
        <span className="text-[10px] text-white/20">
          {elements.length + audioClips.length}
        </span>
      </div>

      {/* Track groups */}
      <div className="flex-1 overflow-y-auto py-1">
        {tracks.map((track) => {
          const isAudio = track.type === "audio";
          const trackColor = isAudio ? AUDIO_TRACK_COLOR : "#6366f1";
          const trackElements = isAudio
            ? []
            : [...elements]
                .filter((el) => el.trackId === track.id)
                .reverse();
          const trackAudio = isAudio
            ? [...audioClips]
                .filter((at) => at.trackId === track.id)
                .reverse()
            : [];
          const clipCount = trackElements.length + trackAudio.length;

          return (
            <div key={track.id} className="mb-1">
              {/* Track header */}
              <div className="flex items-center gap-1.5 px-2.5 py-1 text-[10px] text-white/30 uppercase tracking-wider">
                <div
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: trackColor }}
                />
                <span className="flex-1">{track.name}</span>
                <span className="text-white/15">{clipCount}</span>
              </div>

              {/* Video element clips */}
              {trackElements.map((el) => {
                const isSelected = state.selectedElementId === el.id;
                const color = ELEMENT_TYPE_COLORS[el.type];

                return (
                  <div
                    key={el.id}
                    role="button"
                    tabIndex={0}
                    onClick={() =>
                      dispatch({ type: "SELECT_ELEMENT", elementId: el.id })
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        dispatch({ type: "SELECT_ELEMENT", elementId: el.id });
                      }
                    }}
                    className={`group flex items-center gap-2 w-full px-2.5 py-1.5 mx-1.5 rounded-md cursor-pointer select-none transition-colors duration-150 hover:bg-white/[0.06] ${
                      isSelected
                        ? "bg-white/[0.10] ring-1.5 ring-white/60"
                        : ""
                    }`}
                    style={{ width: "calc(100% - 12px)" }}
                  >
                    <div
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: color }}
                    />
                    <span
                      className={`flex-1 text-sm truncate text-left ${
                        isSelected
                          ? "text-white/90"
                          : "text-white/60 group-hover:text-white/80"
                      }`}
                    >
                      {el.name}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        dispatch({ type: "DELETE_ELEMENT", elementId: el.id });
                      }}
                      className="h-5 w-5 shrink-0 rounded text-white/30 hover:text-red-400 opacity-0 group-hover:opacity-100 transition-all duration-150 flex items-center justify-center"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}

              {/* Audio clips */}
              {trackAudio.map((at) => {
                const isSelected = state.selectedAudioTrackId === at.id;

                return (
                  <div
                    key={at.id}
                    role="button"
                    tabIndex={0}
                    onClick={() =>
                      dispatch({
                        type: "SELECT_AUDIO_TRACK",
                        trackId: at.id,
                      })
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        dispatch({
                          type: "SELECT_AUDIO_TRACK",
                          trackId: at.id,
                        });
                      }
                    }}
                    className={`group flex items-center gap-2 w-full px-2.5 py-1.5 mx-1.5 rounded-md cursor-pointer select-none transition-colors duration-150 hover:bg-white/[0.06] ${
                      isSelected
                        ? "bg-white/[0.10] ring-1.5 ring-white/60"
                        : ""
                    }`}
                    style={{ width: "calc(100% - 12px)" }}
                  >
                    <div
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: AUDIO_TRACK_COLOR }}
                    />
                    <span
                      className={`flex-1 text-sm truncate text-left ${
                        isSelected
                          ? "text-white/90"
                          : "text-white/60 group-hover:text-white/80"
                      }`}
                    >
                      {at.name}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        dispatch({
                          type: "DELETE_AUDIO_TRACK",
                          trackId: at.id,
                        });
                      }}
                      className="h-5 w-5 shrink-0 rounded text-white/30 hover:text-red-400 opacity-0 group-hover:opacity-100 transition-all duration-150 flex items-center justify-center"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      {/* Add button */}
      <div className="p-1.5">
        <button
          type="button"
          onClick={() => {
            const id = `text-${Date.now()}`;
            dispatch({
              type: "ADD_ELEMENT",
              element: {
                id,
                type: "text",
                name: "Text",
                from: state.currentFrame,
                duration: 60,
                x: 10,
                y: 30,
                width: 80,
                height: 40,
                opacity: 1,
                content: "New Text",
                fontSize: 48,
                fontFamily: "Inter",
                fontWeight: 700,
                color: "#ffffff",
                textAlign: "center",
              },
            });
          }}
          className="w-full h-8 rounded-md border border-dashed border-white/[0.1] hover:border-white/[0.2] hover:bg-white/[0.04] text-white/30 hover:text-white/50 text-xs transition-all duration-200 flex items-center justify-center gap-1"
        >
          <Plus className="h-3 w-3" />
          Add Element
        </button>
      </div>
    </div>
  );
}
