"use client";

import { memo, useState } from "react";
import {
  Captions,
  ChevronDown,
  Component,
  Eye,
  EyeOff,
  Film,
  Group,
  Image,
  Lock,
  LockOpen,
  Music2,
  Plus,
  Search,
  Shapes,
  Trash2,
  Type,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useEditorState, useIsCanvasBacked, type EditorState } from "./hooks/useEditorState";
import { useVideoEditorI18n } from "./useVideoEditorI18n";
import {
  DEFAULT_TRACKS,
  buildElementToGroupMap,
  type AudioTrack,
  type Element,
  type GroupInfo,
  type Track,
} from "./types";

export function LayerIcon({ item }: { item: Element | AudioTrack | GroupInfo }) {
  const Icon =
    "childIds" in item
      ? Group
      : !("type" in item)
        ? Music2
        : item.type === "text"
          ? item.role === "subtitle"
            ? Captions
            : Type
          : item.type === "video"
            ? Film
            : item.type === "image"
              ? Image
              : item.type === "shape"
                ? Shapes
                : Component;
  return <Icon size={14} aria-hidden="true" />;
}

export function TrackSwitches({ track, includeVideoMute = false }: { track: Track; includeVideoMute?: boolean }) {
  const { dispatch } = useEditorState();
  const t = useVideoEditorI18n();
  return (
    <>
      <button
        type="button"
        aria-pressed={track.locked}
        title={t(track.locked ? "unlockTrack" : "lockTrack")}
        onClick={() => dispatch({ type: "UPDATE_TRACK", trackId: track.id, patch: { locked: !track.locked } })}
      >
        {track.locked ? <Lock /> : <LockOpen />}
      </button>
      {track.type === "video" && (
        <button
          type="button"
          title={t(track.hidden ? "showTrack" : "hideTrack")}
          aria-pressed={!!track.hidden}
          onClick={() => dispatch({ type: "UPDATE_TRACK", trackId: track.id, patch: { hidden: !track.hidden } })}
        >
          {track.hidden ? <EyeOff /> : <Eye />}
        </button>
      )}
      {(track.type === "audio" || includeVideoMute) && (
        <button
          type="button"
          title={t(track.muted ? "unmuteTrack" : "muteTrack")}
          aria-pressed={track.muted}
          onClick={() => dispatch({ type: "UPDATE_TRACK", trackId: track.id, patch: { muted: !track.muted } })}
        >
          {track.muted ? <VolumeX /> : <Volume2 />}
        </button>
      )}
    </>
  );
}

type Item = Element | AudioTrack | GroupInfo;

export function LayerPanel({ onAdd }: { onAdd?: () => void }) {
  const { state, dispatch } = useEditorState();
  const t = useVideoEditorI18n();
  const [search, setSearch] = useState("");
  return (
    <div className="tve-layers">
      <label className="tve-search">
        <Search size={14} />
        <input
          type="search"
          aria-label={t("searchLayers")}
          placeholder={t("searchLayers")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
      <LayerList
        search={search}
        dispatch={dispatch}
        config={state.config}
        selectedGroupId={state.selectedGroupId}
        selectedAudioTrackId={state.selectedAudioTrackId}
        selectedElementId={state.selectedElementId}
        selectedElementIds={state.selectedElementIds}
        selectedTrackId={state.selectedTrackId}
      />
      {onAdd && (
        <button type="button" className="tve-layer-add" onClick={onAdd}>
          <Plus size={14} />
          {t("addText")}
        </button>
      )}
    </div>
  );
}

// Keep the add action live while seeking without rebuilding every layer row.
type LayerListProps = Pick<EditorState,
  "config" | "selectedGroupId" | "selectedAudioTrackId" | "selectedElementId" | "selectedElementIds" | "selectedTrackId"
> & { search: string; dispatch: ReturnType<typeof useEditorState>["dispatch"] };

const LayerList = memo(function LayerList(state: LayerListProps) {
  const { config, dispatch, search } = state;
  const canvasBacked = useIsCanvasBacked();
  const t = useVideoEditorI18n();
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const tracks = config.tracks ?? DEFAULT_TRACKS;
  const groupFor = buildElementToGroupMap(config.groups);
  const children = new Map(config.elements.map((item) => [item.id, item]));
  const query = search.trim().toLocaleLowerCase();
  const matches = (item: Item) => item.name.toLocaleLowerCase().includes(query);
  const members = (group: GroupInfo) => group.childIds.flatMap((id) => children.get(id) ?? []);
  const lanes = new Map<string, Item[]>();
  const collect = (item: Item, defaultId: string) => {
    if (query && !matches(item) && !("childIds" in item && members(item).some(matches))) return;
    const lane = item.trackId ?? defaultId;
    const list = lanes.get(lane) ?? [];
    list.push(item);
    lanes.set(lane, list);
  };
  for (const item of config.elements) if (!groupFor.has(item.id)) collect(item, "V1");
  for (const item of config.groups ?? []) collect(item, "V1");
  for (const item of config.audioTracks ?? []) collect(item, "A1");

  const row = (item: Item, track: Track, nested = false): React.ReactNode => {
    const group = "childIds" in item;
    const audio = !group && !("type" in item);
    const selected = group
      ? item.id === state.selectedGroupId
      : audio
        ? item.id === state.selectedAudioTrackId
        : item.id === state.selectedElementId || !!state.selectedElementIds?.includes(item.id);
    const expanded = !!query || !collapsed.has(item.id);
    return (
      <li key={item.id}>
        <div className="tve-layer" data-selected={selected || undefined}>
          {group && (
            <button
              type="button"
              className="tve-icon"
              aria-label={item.name}
              aria-expanded={expanded}
              disabled={!!query}
              onClick={() => {
                const next = new Set(collapsed);
                if (expanded) next.add(item.id);
                else next.delete(item.id);
                setCollapsed(next);
              }}
            >
              <ChevronDown />
            </button>
          )}
          <button
            type="button"
            className="tve-layer-pick"
            title={item.name}
            aria-pressed={selected}
            onClick={(event) => {
              const additive = !canvasBacked && !nested && (event.ctrlKey || event.metaKey || event.shiftKey);
              dispatch({ type: "SET_PLAYING", playing: false });
              if (!additive) dispatch({ type: "SET_FRAME", frame: item.from });
              if (group) dispatch({ type: "SELECT_GROUP", groupId: item.id });
              else if (audio) dispatch({ type: "SELECT_AUDIO_TRACK", trackId: item.id });
              else dispatch({ type: "SELECT_ELEMENT", elementId: item.id, additive });
            }}
          >
            <LayerIcon item={item} />
            <span className="truncate">{item.name}</span>
          </button>
          {!group && !nested && !track.locked && (
            <button
              type="button"
              className="tve-icon tve-layer-delete"
              title={t("delete") + " " + item.name}
              onClick={() =>
                dispatch(
                  audio
                    ? { type: "DELETE_AUDIO_TRACK", trackId: item.id }
                    : { type: "DELETE_ELEMENT", elementId: item.id }
                )
              }
            >
              <Trash2 />
            </button>
          )}
        </div>
        {group && expanded && <ul>{members(item).map((child) => row(child, track, true))}</ul>}
      </li>
    );
  };

  return (
    <>
      {lanes.size === 0 && <p className="tve-bin-empty">{t(query ? "noLayerMatch" : "noLayers")}</p>}
      {tracks.map((track) => {
        const items = lanes.get(track.id);
        if (!items) return null;
        return (
          <section key={track.id} data-track-hidden={track.type === "video" && track.hidden || undefined}>
            <div className="tve-layer-track">
              <button
                type="button"
                className="truncate"
                title={track.name}
                aria-pressed={state.selectedTrackId === track.id}
                onClick={() =>
                  dispatch({ type: "SELECT_TRACK", trackId: state.selectedTrackId === track.id ? null : track.id })
                }
              >
                {track.name}
              </button>
              <span>{items.length}</span>
              <div className="tve-lane-actions">
                <TrackSwitches track={track} includeVideoMute />
              </div>
            </div>
            <ul>{items.reverse().map((item) => row(item, track))}</ul>
          </section>
        );
      })}
    </>
  );
});
