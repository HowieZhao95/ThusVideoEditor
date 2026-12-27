"use client";

import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
} from "react";
import { layerName, makeSplitNamer, uniqueName } from "../lib/editor-names";
import { GestureContext, type Gesture } from "../ui/gesture";
import { normalizeMediaReference } from "../media-environment";
import type { VideoEditorCommands } from "../commands";
import { rippleDeleteElement, insertElementBefore } from "../lib/timeline-document-edits";
import { applySubtitleElementPatch } from "../lib/subtitle-style";
import { appendTimelineMedia, type TimelineImport } from "../lib/import-timeline-media";
import { applyClipRetime, insertFreezeFrame, sameTiming, type ApplyClipRetime, type InsertFreezeFrame } from "../lib/clip-time-edits";
import { loudnessSourceKey } from "../lib/clip-loudness";
import { applyMotionPreset, type MotionPreset } from "../lib/motion-presets";
import { addClipCaptions } from "../lib/captions";
import {mapVideoSources,outsideVideoSources,storedVideoReference} from "../lib/video-media-references";
import { applySpeechCuts,type ApplySpeechCuts } from "../lib/speech-timeline-edit";
import {createMulticam,switchMulticam,type CreateMulticam,type SwitchMulticam} from "../lib/multicam-edit";
import {applyAudioTreatment,type AudioTreatmentAction} from "../lib/audio-treatment-edit";
import type { SpeechSegment } from "../speech-segment";
import { editTransformKey, offsetKeyframes, resizeKeyframes, retimeKeyframes, splitKeyframes, stageTransformPatch } from "../lib/transform-keyframes";
import { validMarker } from "../lib/video-markers";
import { updateVideoGroup } from "../lib/group-video-timing";
import {
  getPlaybackClockFrame,
  setPlaybackClockFrame,
} from "./usePlaybackClock";
import {
  DEFAULT_TRACKS,
  type VideoStudioConfig,
  VideoMarkerSchema,
  SourceCropSchema,
  type SourceCrop,
  type KeyframeChannel,
  type VideoMarker,
  SubtitleStyleSchema,
  type SubtitleStyle,
  type Element,
  type VideoElement,
  type AudioTrack,
  type Track,
  type GroupInfo,
  buildElementToGroupMap,
} from "../types";

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

/** Original tldraw-derived position/size for each element (used by "Reset Window") */
export interface OriginalRect {
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
}

export interface EditorState {
  config: VideoStudioConfig;
  /** Only set on a speculative reduction, never persisted. */
  previewing?: boolean;
  selectedElementId: string | null;
  selectedElementIds?: string[];
  selectedAudioTrackId: string | null;
  selectedGroupId: string | null;
  selectedTrackId: string | null;
  currentFrame: number;
  zoomLevel: number;
  /** Whether timeline drag snaps to clip edges / playhead. */
  snapEnabled: boolean;
  isPlaying: boolean;
  history: VideoStudioConfig[];
  historyIndex: number;
  canUndo?: boolean;
  canRedo?: boolean;
  /** Original tldraw-derived rects (used by "Reset Window") */
  _originalRects: Map<string, OriginalRect>;
  /** elementId pending text-edit mode entry (set by Toolbar "Add Text", consumed by CanvasInteractionOverlay) */
  pendingTextEdit: string | null;
  cropEditingId?: string | null;
  cropAspect?: string;
  cutComparison?: { beforeId: string; afterId: string; overlay: boolean; opacity: number } | null;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export type EditorAction =
  | InsertFreezeFrame
  | ApplyClipRetime
  | ApplySpeechCuts
  | CreateMulticam | SwitchMulticam
  | AudioTreatmentAction
  | {type:"REPAIR_VIDEO_SOURCES";replacements:Record<string,string>}
  | {type:"START_NARRATION";elementId:string;request:import("../types").NarrationRequest}
  | {type:"UPDATE_NARRATION";elementId:string;requestId:string;taskId?:string;status?:"pending"|"interrupted"|"failed"}
  | {type:"FINISH_NARRATION";elementId:string;requestId:string;src:string;seconds:number;name:string}
  | {type:"SET_STABILIZATION";elementId:string;expected:VideoElement;fps:number;value?:import("../types").Stabilization}
  | { type: "SET_CONFIG"; config: VideoStudioConfig }
  | { type: "UPDATE_ELEMENT"; elementId: string; patch: Partial<Element>; atFrame?: number }
  | { type: "EDIT_KEYFRAME"; elementId: string; channel: KeyframeChannel; atFrame: number; value?: number }
  | { type: "APPLY_MOTION_PRESET"; elementId: string; preset: MotionPreset }
  | { type: "TRIM_ELEMENT"; elementId: string; from: number; duration: number; trimStart: number; sourceDurationFrames?: number }
  | { type: "ADD_ELEMENT"; element: Element; autoTrack?: boolean }
  | { type: "IMPORT_MEDIA"; items: TimelineImport[]; atFrame: number; trackId: string | null }
  | { type: "NORMALIZE_AUDIO"; clipId: string; expected: string; gain: number; audioId: string }
  | { type: "ADD_RECOGNIZED_CAPTIONS"; clipId: string; src: string; segments: SpeechSegment[]; trackName: string }
  | { type: "SET_SOURCE_CROP"; elementId: string; crop?: SourceCrop }
  | { type: "SET_SUBTITLE_STYLE"; style: SubtitleStyle; overwriteOverrides: boolean }
  | { type: "ADD_MARKER"; marker: VideoMarker }
  | { type: "UPDATE_MARKER"; markerId: string; patch: Partial<VideoMarker> }
  | { type: "DELETE_MARKER"; markerId: string }
  | { type: "DELETE_ELEMENT"; elementId: string }
  | { type: "RIPPLE_DELETE_ELEMENT"; elementId: string }
  | { type: "INSERT_ELEMENT_BEFORE"; elementId: string; beforeId: string | null }
  | { type: "DUPLICATE_ELEMENT"; elementId: string }
  | { type: "SPLIT_ELEMENT"; elementId: string; atFrame: number }
  | { type: "SPLIT_AUDIO_TRACK"; trackId: string; atFrame: number }
  | { type: "REORDER_ELEMENTS"; elementIds: string[] }
  | { type: "DETACH_VIDEO_AUDIO"; elementId: string; audioId: string }
  | { type: "SET_AUDIO_LINK"; elementId: string; linked: boolean }
  | { type: "ADD_AUDIO_TRACK"; track: AudioTrack }
  | { type: "UPDATE_AUDIO_TRACK"; trackId: string; patch: Partial<AudioTrack> }
  | { type: "DELETE_AUDIO_TRACK"; trackId: string }
  | { type: "SET_PLAYBACK_RATE"; rate: number }
  | {
      type: "UPDATE_GLOBAL";
      patch: Partial<
        Pick<
          VideoStudioConfig,
          | "name"
          | "width"
          | "height"
          | "resolution"
          | "aspectRatio"
          | "fps"
          | "duration"
          | "background"
          | "backgroundImage"
        >
      >;
    }
  | { type: "RESIZE_CANVAS"; width: number; height: number; resolution?: string; aspectRatio?: string; scaleContent?: boolean }
  | { type: "SET_FPS"; fps: number }
  | { type: "SELECT_ELEMENT"; elementId: string | null; additive?: boolean }
  | { type: "UPDATE_TRANSFORMS"; changes: {id:string; patch: Partial<OriginalRect>}[]; atFrame:number }
  | { type: "SELECT_AUDIO_TRACK"; trackId: string | null }
  | { type: "SET_FRAME"; frame: number }
  | { type: "SET_ZOOM"; zoomLevel: number }
  | { type: "TOGGLE_SNAP" }
  | { type: "SET_PLAYING"; playing: boolean }
  | { type: "UNDO" }
  | { type: "REDO" }
  // Track-based actions
  | { type: "ADD_TRACK"; track: Track }
  | { type: "DELETE_TRACK"; trackId: string }
  | { type: "UPDATE_TRACK"; trackId: string; patch: Partial<Track> }
  | {
      type: "MOVE_CLIP_TO_TRACK";
      clipId: string;
      clipKind: "element" | "audio";
      trackId: string;
      from?: number;
    }
  | { type: "SELECT_TRACK"; trackId: string | null }
  // Group actions
  | { type: "SELECT_GROUP"; groupId: string | null }
  | { type: "UPDATE_GROUP"; groupId: string; patch: Partial<GroupInfo> }
  | { type: "SPLIT_GROUP"; groupId: string; atFrame: number }
  | { type: "UNGROUP"; groupId: string }
  | { type: "RESET_ELEMENT_POSITION"; elementId: string }
  | { type: "SET_CROP_EDITING"; elementId: string | null }
  | { type: "SET_CROP_ASPECT"; aspect: string }
  | { type: "SET_CUT_COMPARISON"; comparison: { beforeId: string; afterId: string; overlay: boolean; opacity: number } | null }
  | { type: "REQUEST_TEXT_EDIT"; elementId: string }
  | { type: "CLEAR_TEXT_EDIT" }
  /** Live drag update — mutates config directly, does NOT push history.
   *  Caller must follow with UPDATE_ELEMENT on mouseup to commit to history. */
  | { type: "MOVE_ELEMENT_LIVE"; elementId: string; patch: Partial<Element>; atFrame?: number };

// ---------------------------------------------------------------------------
// Track normalization — backfill old configs with DEFAULT_TRACKS + trackId
// ---------------------------------------------------------------------------

/** Check if clip [from, from+duration) overlaps any placed clip on the given track */
function wouldOverlap(
  placed: Array<{ trackId?: string; from: number; duration: number }>,
  trackId: string,
  from: number,
  duration: number,
): boolean {
  const end = from + duration;
  for (const c of placed) {
    if (c.trackId !== trackId) continue;
    if (from < c.from + c.duration && end > c.from) return true;
  }
  return false;
}

function normalizeTracksOnConfig(config: VideoStudioConfig): VideoStudioConfig {
  const hasTracks = config.tracks && config.tracks.length > 0;
  const tracks = (hasTracks ? config.tracks : DEFAULT_TRACKS) as Track[];

  const trackIds = new Set(tracks.map((t) => t.id));
  const videoTrackIds = tracks.filter((t) => t.type === "video").map((t) => t.id);
  const audioTrackIds = tracks.filter((t) => t.type === "audio").map((t) => t.id);

  // Check if normalization is actually needed
  let elementsNeedUpdate = false;
  for (const el of config.elements) {
    if (!el.trackId || !trackIds.has(el.trackId)) {
      elementsNeedUpdate = true;
      break;
    }
  }

  let audioNeedUpdate = false;
  const audioArr = config.audioTracks ?? [];
  for (const at of audioArr) {
    if (!at.trackId || !trackIds.has(at.trackId)) {
      audioNeedUpdate = true;
      break;
    }
  }

  // If everything is already normalized, return original config (preserves reference identity)
  if (hasTracks && !elementsNeedUpdate && !audioNeedUpdate) {
    return config;
  }

  // First-fit assignment with auto-expand: create new tracks when elements don't fit
  const mutableTracks = [...tracks];
  const mutableVideoIds = [...videoTrackIds];
  const mutableAudioIds = [...audioTrackIds];

  const placed: Array<{ trackId: string; from: number; duration: number }> = [];
  // Seed placed with already-assigned elements
  for (const el of config.elements) {
    if (el.trackId && trackIds.has(el.trackId)) {
      placed.push({ trackId: el.trackId, from: el.from, duration: el.duration });
    }
  }

  const elements = elementsNeedUpdate
    ? config.elements.map((el) => {
        if (el.trackId && trackIds.has(el.trackId)) return el;
        // Find first video track where this element doesn't overlap
        let tid: string | null = null;
        for (const vtid of mutableVideoIds) {
          if (!wouldOverlap(placed, vtid, el.from, el.duration)) {
            tid = vtid;
            break;
          }
        }
        // No room → auto-create a new video track
        if (!tid) {
          const n = mutableVideoIds.length + 1;
          tid = `V${n}`;
          mutableVideoIds.push(tid);
          mutableTracks.push({ id: tid, name: `V${n}`, type: "video", locked: false, muted: false });
        }
        placed.push({ trackId: tid, from: el.from, duration: el.duration });
        return { ...el, trackId: tid };
      })
    : config.elements;

  // Same for audio clips
  const placedAudio: Array<{ trackId: string; from: number; duration: number }> = [];
  for (const at of audioArr) {
    if (at.trackId && trackIds.has(at.trackId)) {
      placedAudio.push({ trackId: at.trackId, from: at.from, duration: at.duration });
    }
  }

  const audioTracks = audioNeedUpdate
    ? audioArr.map((at) => {
        if (at.trackId && trackIds.has(at.trackId)) return at;
        let tid: string | null = null;
        for (const atid of mutableAudioIds) {
          if (!wouldOverlap(placedAudio, atid, at.from, at.duration)) {
            tid = atid;
            break;
          }
        }
        if (!tid) {
          const n = mutableAudioIds.length + 1;
          tid = `A${n}`;
          mutableAudioIds.push(tid);
          mutableTracks.push({ id: tid, name: `A${n}`, type: "audio", locked: false, muted: false });
        }
        placedAudio.push({ trackId: tid, from: at.from, duration: at.duration });
        return { ...at, trackId: tid };
      })
    : audioArr;

  // Sort: video tracks first (by name), then audio tracks
  mutableTracks.sort((a, b) => {
    if (a.type !== b.type) return a.type === "video" ? -1 : 1;
    return a.id.localeCompare(b.id, undefined, { numeric: true });
  });

  return { ...config, tracks: mutableTracks, elements, audioTracks };
}

/** Place new audio in an existing lane, or create one in the same document edit. */
function placeAudioTrack(config: VideoStudioConfig, audio: AudioTrack): { tracks: Track[]; audio: AudioTrack } {
  const tracks = config.tracks ?? DEFAULT_TRACKS;
  const occupied = (config.audioTracks ?? []).map((clip) => ({ ...clip, trackId: clip.trackId ?? "A1" }));
  const available = (track: Track) => track.type === "audio" && !track.locked
    && !wouldOverlap(occupied, track.id, audio.from, audio.duration);
  const lane = tracks.find((track) => track.id === audio.trackId && available(track))
    ?? tracks.find(available);
  if (lane) return { tracks, audio: { ...audio, trackId: lane.id } };
  const ids = new Set(tracks.map((track) => track.id));
  let number = 1;
  while (ids.has(`A${number}`)) number++;
  const id = `A${number}`;
  return {
    tracks: [...tracks, { id, name: id, type: "audio", locked: false, muted: false }],
    audio: { ...audio, trackId: id },
  };
}

// ---------------------------------------------------------------------------
// History helpers
// ---------------------------------------------------------------------------

const MAX_HISTORY = 50;

function pushHistory(state: EditorState): EditorState {
  if (state.previewing) return state;
  const newHistory = state.history.slice(0, state.historyIndex);
  newHistory.push(state.config);
  newHistory.push(structuredClone(state.config));
  if (newHistory.length > MAX_HISTORY) newHistory.shift();
  return {
    ...state,
    history: newHistory,
    historyIndex: newHistory.length - 1,
  };
}

// ---------------------------------------------------------------------------
// Reducer
// ---------------------------------------------------------------------------

function updateElements(
  state: EditorState,
  updater: (elements: Element[]) => Element[],
): EditorState {
  const withHistory = pushHistory(state);
  return {
    ...withHistory,
    config: {
      ...withHistory.config,
      elements: updater(withHistory.config.elements),
    },
  };
}

export function editorReducer(
  state: EditorState,
  action: EditorAction,
): EditorState {
  switch (action.type) {
    case "REPAIR_VIDEO_SOURCES": {
      const outside=outsideVideoSources(state.config);
      if(!outside.length||outside.some(url=>!Object.hasOwn(action.replacements,url)||!action.replacements[url]))return state;
      const replacements=new Map(outside.map(url=>[url,storedVideoReference(action.replacements[url])]));
      return {...pushHistory(state),config:mapVideoSources(state.config,value=>replacements.get(value)??value)};
    }
    case "SET_CONFIG":
      return {
        ...pushHistory(state),
        config: normalizeTracksOnConfig(action.config),
        selectedElementId: null, selectedElementIds: undefined,
        selectedAudioTrackId: null,
        selectedGroupId: null,
      };

    case "UPDATE_ELEMENT":
      return updateElements(state, (elements) => elements.map((el) => {
        if (el.id !== action.elementId) return el;
        const patch = action.atFrame === undefined ? action.patch : stageTransformPatch(el, action.patch, action.atFrame);
        const updated = applySubtitleElementPatch(el, patch);
        if (updated.autoName && updated.type === "text" && "content" in patch) {
          updated.name = uniqueName(layerName(updated, el.name), elements.filter(e => e.id !== el.id).map(e => e.name));
        }
        if(updated.type==="text"&&updated.narration&&updated.narration.text!==updated.content)updated.narration={...updated.narration,status:"outdated"};
        if(updated.type==="video" && el.type==="video" && updated.src!==el.src) {
          delete updated.stabilization; delete updated.retimeSource; delete updated.camera;
        }
        if (el.keyframes && patch.from !== undefined && patch.duration !== undefined && patch.from !== el.from && patch.from + patch.duration === el.from + el.duration) {
          updated.keyframes = offsetKeyframes(el.keyframes, el.from - patch.from);
        }
        return updated.type === "video" && updated.linkedAudioId ? { ...updated, volume: 0 } : updated;
      }));

    case "UPDATE_TRANSFORMS": {
      const edits = new Map(action.changes.map(item => [item.id, item.patch]));
      const locked = new Set(state.config.tracks?.filter(t => t.locked).map(t => t.id));
      const allowed = state.config.elements.filter(e => edits.has(e.id) && !locked.has(e.trackId ?? "V1"));
      if (!allowed.length || allowed.length !== edits.size) return state;
      return updateElements(state, items => items.map(el => {
        const patch = edits.get(el.id);
        if (!patch) return el;
        const keyed = el.keyframes && action.atFrame >= el.from && action.atFrame < el.from + el.duration;
        return applySubtitleElementPatch(el, keyed ? stageTransformPatch(el, patch, action.atFrame) : patch);
      }));
    }
    case "EDIT_KEYFRAME": {
      const element = state.config.elements.find((item) => item.id === action.elementId);
      if (!element || state.config.tracks?.some((track) => track.id === (element.trackId ?? "V1") && track.locked)) return state;
      const local = action.atFrame - element.from;
      if (!Number.isInteger(local) || local < 0 || local >= element.duration) return state;
      const { value, channel } = action;
      if (value !== undefined && (!Number.isFinite(value) || (channel === "scale" && value <= 0) || (channel === "opacity" && (value < 0 || value > 1)))) return state;
      const keyframes = editTransformKey(element.keyframes, channel, local, value);
      if (keyframes === element.keyframes) return state;
      return updateElements(state, (elements) => elements.map((item) => item.id === element.id ? { ...item, keyframes } : item));
    }
    case "APPLY_MOTION_PRESET": {
      const element = state.config.elements.find((item) => item.id === action.elementId);
      if (!element || element.duration < 2 || state.config.tracks?.some((track) => track.id === (element.trackId ?? "V1") && track.locked)) return state;
      const keyframes = applyMotionPreset(element, action.preset);
      if (JSON.stringify(keyframes) === JSON.stringify(element.keyframes)) return state;
      return updateElements(state, (elements) => elements.map((item) => item.id === element.id ? { ...item, keyframes } : item));
    }

    case "TRIM_ELEMENT": {
      const clip = state.config.elements.find((element) => element.id === action.elementId);
      if (!clip || clip.type !== "video" || !Number.isFinite(action.from) || !Number.isFinite(action.duration) || !Number.isFinite(action.trimStart) || action.from < 0 || action.duration < 1 || action.trimStart < 0 || state.config.tracks?.some((track) => track.id === (clip.trackId ?? "V1") && track.locked)) return state;
      const sourceEnd = action.sourceDurationFrames ?? clip.trimStart + clip.duration * clip.playbackRate;
      if (!Number.isFinite(sourceEnd) || action.trimStart >= sourceEnd) return state;
      const duration = Math.min(Math.floor(action.duration), Math.floor((sourceEnd - action.trimStart) / clip.playbackRate));
      const from = Math.round(action.from);
      if (duration < 1 || (clip.from === from && clip.duration === duration && clip.trimStart === action.trimStart)) return state;
      const collision = state.config.elements.some((other) => other.id !== clip.id && (other.trackId ?? "V1") === (clip.trackId ?? "V1") && from < other.from + other.duration && from + duration > other.from);
      if (collision) return state;
      const shift = (clip.trimStart - action.trimStart) / clip.playbackRate;
      const motion = clip.keyframes && shift ? { keyframes: offsetKeyframes(clip.keyframes, Math.round(shift)) } : {};
      return updateElements(state, (elements) => elements.map((element) => element.id === clip.id ? { ...clip, from, duration, trimStart: action.trimStart, ...motion } : element));
    }

    case "INSERT_FREEZE_FRAME": {
      const config = insertFreezeFrame(state.config,action);
      return config === state.config ? state : { ...pushHistory(state), config, selectedElementId: action.id, selectedAudioTrackId: null, selectedGroupId: null };
    }
    case "APPLY_CLIP_RETIME": {
      const config=applyClipRetime(state.config,action);
      return config===state.config ? state : {...pushHistory(state),config};
    }
    case "APPLY_SPEECH_CUTS": {
      const config=applySpeechCuts(state.config,action);
      return config===state.config?state:{...pushHistory(state),config};
    }
    case "CREATE_MULTICAM":
    case "SWITCH_MULTICAM": {
      const config=action.type==="CREATE_MULTICAM"?createMulticam(state.config,action,placeAudioTrack):switchMulticam(state.config,action);
      if(config===state.config)return state;
      const selected=action.type==="CREATE_MULTICAM"?action.masterId:config.elements.find(e=>e.type==="video"&&e.camera?.groupId===action.groupId&&e.from<=action.atFrame&&e.from+e.duration>action.atFrame)?.id;
      return {...pushHistory(state),config,selectedElementId:selected??null,selectedAudioTrackId:null,selectedGroupId:null};
    }
    case "APPLY_AUDIO_TREATMENT":
    case "RESTORE_AUDIO_TREATMENT": {
      const config=applyAudioTreatment(state.config,action,placeAudioTrack);
      return config===state.config?state:{...pushHistory(state),config};
    }
    case "START_NARRATION":
    case "UPDATE_NARRATION":
    case "FINISH_NARRATION": {
      const line=state.config.elements.find(item=>item.id===action.elementId);
      if(line?.type!=="text"||state.config.tracks?.some(t=>t.id===line.trackId&&t.locked))return state;
      const request=action.type==="START_NARRATION"?action.request:line.narration;
      if(!request||request.text!==line.content||(action.type!=="START_NARRATION"&&request.id!==action.requestId))return state;
      if(action.type==="START_NARRATION")return updateElements(state,els=>els.map(e=>e.id===line.id?{...line,narration:request}:e));
      if(action.type==="UPDATE_NARRATION"){
        const next={...request,...(action.taskId&&{taskId:action.taskId}),...(action.status&&{status:action.status})};
        if(JSON.stringify(next)===JSON.stringify(request))return state;
        return updateElements(state,els=>els.map(e=>e.id===line.id?{...line,narration:next}:e));
      }
      if(request.status!=="pending"||!action.src||!Number.isFinite(action.seconds)||action.seconds<=0)return state;
      const existing=state.config.audioTracks?.find(audio=>audio.id===request.audioId);
      if(existing&&state.config.tracks?.some(t=>t.id===existing.trackId&&t.locked))return state;
      const rest=state.config.audioTracks?.filter(audio=>audio.id!==request.audioId)??[];
      const audio:AudioTrack={id:request.audioId,name:action.name,src:action.src,from:line.from,duration:Math.max(1,Math.round(action.seconds*state.config.fps)),
        trimStart:0,playbackRate:1,volume:existing?.volume??1,fadeIn:existing?.fadeIn??0,fadeOut:existing?.fadeOut??0,trackId:existing?.trackId};
      const placed=placeAudioTrack({...state.config,audioTracks:rest},audio);
      return {...pushHistory(state),config:{...state.config,tracks:placed.tracks,audioTracks:[...rest,placed.audio],
        elements:state.config.elements.map(e=>e.id===line.id?{...line,narration:{...request,status:"ready"}}:e)}};
    }
    case "SET_STABILIZATION": {
      const clip=state.config.elements.find(e=>e.id===action.elementId);
      if(clip?.type!=="video"||state.config.fps!==action.fps||!sameTiming(clip,action.expected)||state.config.tracks?.some(t=>t.id===clip.trackId&&t.locked))return state;
      return updateElements(state,elements=>elements.map(e=>e.id===clip.id?{...e,stabilization:action.value}:e));
    }
    case "IMPORT_MEDIA": {
      const config = appendTimelineMedia(state.config, action.items, action.atFrame, action.trackId);
      if (config === state.config) return state;
      const first = action.items[0];
      return { ...pushHistory(state), config, selectedGroupId: null, selectedElementIds: undefined,
        selectedAudioTrackId: first.kind === "audio" ? first.id : null, selectedElementId: first.kind === "audio" ? null : first.id };
    }
    case "ADD_ELEMENT": {
      // Auto-assign trackId to first video track if missing
      let element = action.element;
      if (action.autoTrack) {
        // Keep titles and shapes above footage, even if all existing lanes are occupied.
        const tracks = state.config.tracks ?? DEFAULT_TRACKS;
        const top = tracks.find(track => track.type === "video");
        if (top && !top.locked && !wouldOverlap([...state.config.elements, ...(state.config.groups ?? [])],
          top.id, element.from, element.duration)) {
          element = { ...element, trackId: top.id };
        } else {
          let n = 1;
          while (tracks.some(t => t.id === "V" + n)) n++;
          const lane: Track = {id:"V"+n, name:"V"+n, type:"video", locked:false, muted:false};
          const next = updateElements(state, els => [...els, {...element,trackId:lane.id}]);
          return {...next, config:{...next.config, tracks:[lane,...tracks]}, selectedElementId:element.id,
            selectedElementIds:undefined, selectedAudioTrackId:null, selectedGroupId:null};
        }
      }
      if (!element.trackId) {
        const tracks = state.config.tracks ?? DEFAULT_TRACKS;
        const firstVideo = tracks.find((t) => t.type === "video");
        if (firstVideo) {
          element = { ...element, trackId: firstVideo.id } as Element;
        }
      }
      return {
        ...updateElements(state, (elements) => [...elements, element]),
        selectedElementId: element.id, selectedElementIds: undefined, selectedAudioTrackId: null, selectedGroupId: null,
      };
    }

    case "SET_SUBTITLE_STYLE": {
      const parsed = SubtitleStyleSchema.safeParse(action.style);
      if (!parsed.success) return state;
      const elements = action.overwriteOverrides ? state.config.elements.map((element) => {
        if (element.type !== "text" || element.role !== "subtitle" || !element.subtitleStyleOverride) return element;
        const { subtitleStyleOverride: _previous, ...rest } = element;
        return rest;
      }) : state.config.elements;
      return { ...pushHistory(state), config: { ...state.config, subtitleStyle: parsed.data, elements } };
    }

    case "SET_SOURCE_CROP": {
      const clip = state.config.elements.find((element) => element.id === action.elementId);
      if (!clip || (clip.type !== "video" && clip.type !== "image") || state.config.tracks?.some((track) => track.id === (clip.trackId ?? "V1") && track.locked)) return state;
      if (action.crop && !SourceCropSchema.safeParse(action.crop).success) return state;
      if (JSON.stringify(clip.sourceCrop) === JSON.stringify(action.crop)) return state;
      return updateElements(state, (elements) => elements.map((element) => {
        if (element.id !== clip.id || (element.type !== "video" && element.type !== "image")) return element;
        const { sourceCrop: _previous, ...rest } = element;
        return action.crop ? { ...rest, sourceCrop: action.crop } : rest;
      }));
    }

    case "ADD_MARKER": {
      const marker = VideoMarkerSchema.safeParse(action.marker);
      if (!marker.success || !validMarker(state.config, marker.data) || state.config.markers?.some((item) => item.id === marker.data.id)) return state;
      return {
        ...pushHistory(state),
        config: { ...state.config, markers: [...(state.config.markers ?? []), marker.data] },
      };
    }
    case "UPDATE_MARKER": {
      const existing = state.config.markers?.find((item) => item.id === action.markerId);
      if (!existing || (action.patch.kind && action.patch.kind !== existing.kind)) return state;
      const marker = VideoMarkerSchema.safeParse({ ...existing, ...action.patch, id: existing.id, kind: existing.kind });
      if (!marker.success || !validMarker(state.config, marker.data)) return state;
      return {
        ...pushHistory(state),
        config: { ...state.config, markers: state.config.markers?.map((item) => item.id === existing.id ? marker.data : item) },
      };
    }
    case "DELETE_MARKER": {
      if (!state.config.markers?.some((item) => item.id === action.markerId)) return state;
      return {
        ...pushHistory(state),
        config: { ...state.config, markers: state.config.markers.filter((item) => item.id !== action.markerId) },
      };
    }

    case "DELETE_ELEMENT": {
      const video = state.config.elements.find((element) => element.id === action.elementId);
      const audio = video?.type === "video" && video.linkedAudioId ? state.config.audioTracks?.find((clip) => clip.id === video.linkedAudioId) : undefined;
      if (video && state.config.tracks?.some((track) => track.id === video.trackId && track.locked)) return state;
      if (audio && video?.type === "video" && video.audioLinked !== false && state.config.tracks?.some((track) => track.id === audio.trackId && track.locked)) return state;
      const next = updateElements(state, (elements) =>
        elements.filter((el) => el.id !== action.elementId),
      );
      return {
        ...next,
        config: { ...next.config,
          audioTracks: audio && video?.type === "video" && video.audioLinked !== false ? next.config.audioTracks?.filter((clip) => clip.id !== audio.id) : next.config.audioTracks?.map((clip) => clip.id === audio?.id ? { ...clip, linkedVideoId: undefined } : clip),
          ...(next.config.markers ? { markers: next.config.markers.filter((marker) => marker.kind !== "clip" || (marker.clipId !== action.elementId && (video?.type !== "video" || video.audioLinked === false || marker.clipId !== audio?.id))) } : {}) },
        selectedElementId:
          state.selectedElementId === action.elementId
            ? null
            : state.selectedElementId,
      };
    }

    case "RIPPLE_DELETE_ELEMENT": {
      const config = rippleDeleteElement(state.config, action.elementId);
      if (!config) return state;
      return { ...pushHistory(state), config, selectedElementId: state.selectedElementId === action.elementId ? null : state.selectedElementId };
    }

    case "INSERT_ELEMENT_BEFORE": {
      const config = insertElementBefore(state.config, action.elementId, action.beforeId);
      if (!config) return state;
      return { ...pushHistory(state), config, selectedElementId: action.elementId };
    }

    case "DUPLICATE_ELEMENT": {
      const { config } = state;
      const el = config.elements.find((e) => e.id === action.elementId);
      if (!el || config.tracks?.some((lane) => lane.id === el.trackId && lane.locked)) return state;
      // Use the first gap that fits without moving a neighbouring clip.
      let from = el.from + el.duration;
      const lane = [...config.elements, ...(config.groups ?? [])]
        .filter((clip) => (clip.trackId ?? "V1") === (el.trackId ?? "V1"))
        .sort((a, b) => a.from - b.from);
      for (const other of lane) {
        if (other.from >= from + el.duration) break;
        from = Math.max(from, other.from + other.duration);
      }
      const copy: Element = {
        ...el,
        id: `${el.id}-dup-${Date.now()}`,
        name: uniqueName(el.name, config.elements.map((e) => e.name)),
        from,
      };
      let next = config;
      if (copy.type === "video" && copy.linkedAudioId) {
        // The duplicate must never edit or delete the original's linked audio.
        const source = config.audioTracks?.find((clip) => clip.id === copy.linkedAudioId);
        if (source && copy.audioLinked !== false) {
          const placed = placeAudioTrack(config, {
            ...source,
            id: copy.id + "-audio",
            linkedVideoId: copy.id,
            from: Math.max(0, from + source.from - el.from),
            name: uniqueName(source.name, (config.audioTracks ?? []).map((clip) => clip.name)),
            ...(source.audioTreatment && { audioTreatment: { ...source.audioTreatment, siblingId: undefined } }),
          });
          copy.linkedAudioId = placed.audio.id;
          next = { ...config, tracks: placed.tracks, audioTracks: [...(config.audioTracks ?? []), placed.audio] };
        } else {
          delete copy.linkedAudioId;
          delete copy.audioLinked;
        }
      }
      return {
        ...pushHistory(state),
        config: { ...next, elements: [...config.elements, copy] },
        selectedElementId: copy.id, selectedElementIds: undefined,
        selectedGroupId: null, selectedAudioTrackId: null, cropEditingId: null,
      };
    }

    case "SPLIT_ELEMENT": {
      const linkedVideo = state.config.elements.find((element) => element.id === action.elementId);
      const linkedAudio = linkedVideo?.type === "video" && linkedVideo.audioLinked !== false && linkedVideo.linkedAudioId ? state.config.audioTracks?.find((audio) => audio.id === linkedVideo.linkedAudioId) : undefined;
      if (linkedVideo?.type === "video" && linkedAudio && state.config.tracks?.some((track) => (track.id === linkedVideo.trackId || track.id === linkedAudio.trackId) && track.locked)) return state;
      if (linkedVideo?.type === "video" && linkedAudio && (action.atFrame <= linkedAudio.from || action.atFrame >= linkedAudio.from + linkedAudio.duration)) return state;
      if (linkedVideo?.type === "video" && linkedAudio && action.atFrame > linkedVideo.from && action.atFrame < linkedVideo.from + linkedVideo.duration && action.atFrame > linkedAudio.from && action.atFrame < linkedAudio.from + linkedAudio.duration) {
        const detached = { ...state, config: { ...state.config, elements: state.config.elements.map((element) => element.id === linkedVideo.id ? { ...linkedVideo, audioLinked: false } : element) } };
        const splitVideo = editorReducer(detached, action);
        const secondVideo = splitVideo.config.elements.find((element) => element.id !== linkedVideo.id && !state.config.elements.some((old) => old.id === element.id));
        const splitAudio = editorReducer(splitVideo, { type: "SPLIT_AUDIO_TRACK", trackId: linkedAudio.id, atFrame: action.atFrame });
        const secondAudio = splitAudio.config.audioTracks?.find((audio) => audio.id !== linkedAudio.id && !state.config.audioTracks?.some((old) => old.id === audio.id));
        if (!secondVideo || !secondAudio) return state;
        const config = { ...splitAudio.config,
          elements: splitAudio.config.elements.map((element) => element.id === linkedVideo.id ? { ...element, audioLinked: true } : element.id === secondVideo.id ? { ...element, audioLinked: true, linkedAudioId: secondAudio.id } : element),
          audioTracks: splitAudio.config.audioTracks?.map((audio) => audio.id === secondAudio.id ? { ...audio, linkedVideoId: secondVideo.id } : audio),
        };
        const history = state.history.slice(0, state.historyIndex + 1);
        history[state.historyIndex] = structuredClone(state.config);
        history.push(structuredClone(config));
        if (history.length > MAX_HISTORY) history.shift();
        return { ...splitAudio, config, history, historyIndex: history.length - 1 };
      }
      let newSecondId = "";
      let cutSource = 0;
      let sourceBased = false;
      const next = updateElements(state, (elements) => {
        const idx = elements.findIndex((el) => el.id === action.elementId);
        if (idx === -1) return elements;
        const el = elements[idx];
        const relativeFrame = action.atFrame - el.from;
        if (relativeFrame <= 0 || relativeFrame >= el.duration)
          return elements;

        const first = { ...el, duration: relativeFrame, exit: undefined };
        newSecondId = `${el.id}-split-${Date.now()}`;
        sourceBased = el.type === "video";
        cutSource = el.type === "video" ? el.trimStart + relativeFrame * el.playbackRate : relativeFrame;
        const second: Record<string, unknown> = {
          ...el,
          id: newSecondId,
          ...makeSplitNamer(state.config)(el),
          from: action.atFrame,
          duration: el.duration - relativeFrame,
          enter: undefined,
          transition: undefined,
        };
        if (el.keyframes) [first.keyframes, second.keyframes] = splitKeyframes(el.keyframes, relativeFrame);

        // Video: adjust trimStart for correct playback offset
        if (el.type === "video") {
          const v = el as VideoElement;
          second.trimStart = (v.trimStart ?? 0) + relativeFrame * (v.playbackRate ?? 1);
          if (v.audioLinked === false) { second.linkedAudioId = undefined; second.audioLinked = undefined; }
        }

        const result = [...elements];
        result.splice(idx, 1, first as Element, second as Element);
        return result;
      });
      return { ...next, config: newSecondId && next.config.markers ? { ...next.config, markers: next.config.markers.map((marker) => marker.kind === "clip" && marker.clipId === action.elementId && marker.sourceFrame >= cutSource ? { ...marker, clipId: newSecondId, sourceFrame: sourceBased ? marker.sourceFrame : marker.sourceFrame - cutSource } : marker) } : next.config, selectedElementId: newSecondId || next.selectedElementId };
    }

    case "SPLIT_AUDIO_TRACK": {
      const linkedAudio = state.config.audioTracks?.find((audio) => audio.id === action.trackId);
      const linkedVideo = linkedAudio?.linkedVideoId ? state.config.elements.find((element) => element.id === linkedAudio.linkedVideoId) : undefined;
      if (linkedVideo?.type === "video" && linkedVideo.audioLinked !== false && linkedVideo.linkedAudioId === linkedAudio?.id) {
        if (action.atFrame <= linkedVideo.from || action.atFrame >= linkedVideo.from + linkedVideo.duration) return state;
        return editorReducer(state, { type: "SPLIT_ELEMENT", elementId: linkedVideo.id, atFrame: action.atFrame });
      }
      const withHistory = pushHistory(state);
      const audioTracks = withHistory.config.audioTracks ?? [];
      const idx = audioTracks.findIndex((t) => t.id === action.trackId);
      if (idx === -1) return state;
      const at = audioTracks[idx];
      const relativeFrame = action.atFrame - at.from;
      if (relativeFrame <= 0 || relativeFrame >= at.duration) return state;
      const first = { ...at, duration: relativeFrame, envelopeOffset: at.envelopeOffset ?? 0, envelopeDuration: at.envelopeDuration ?? at.duration };
      const newId = `${at.id}-split-${Date.now()}`;
      const second = {
        ...at,
        id: newId,
        linkedVideoId: linkedVideo?.type === "video" && linkedVideo.audioLinked === false ? undefined : at.linkedVideoId,
        ...makeSplitNamer(state.config)(at),
        from: action.atFrame,
        duration: at.duration - relativeFrame,
        // Advance trimStart so the second half continues from the cut point
        trimStart: (at.trimStart ?? 0) + relativeFrame * (at.playbackRate ?? 1),
        envelopeOffset: (at.envelopeOffset ?? 0) + relativeFrame,
        envelopeDuration: at.envelopeDuration ?? at.duration,
      };
      const result = [...audioTracks];
      result.splice(idx, 1, first, second);
      return {
        ...withHistory,
        config: { ...withHistory.config, audioTracks: result,
          ...(withHistory.config.markers ? { markers: withHistory.config.markers.map((marker) => marker.kind === "clip" && marker.clipId === at.id && marker.sourceFrame >= second.trimStart ? { ...marker, clipId: newId } : marker) } : {}),
        },
        selectedAudioTrackId: newId,
      };
    }

    case "REORDER_ELEMENTS":
      return updateElements(state, (elements) => {
        const map = new Map(elements.map((el) => [el.id, el]));
        return action.elementIds
          .map((id) => map.get(id))
          .filter(Boolean) as Element[];
      });

    case "ADD_RECOGNIZED_CAPTIONS": {
      const config = addClipCaptions(state.config, action.clipId, action.src, action.segments, action.trackName);
      return config === state.config ? state : { ...pushHistory(state), config };
    }
    case "NORMALIZE_AUDIO": {
      const audio = state.config.audioTracks?.find((item) => item.id === action.clipId);
      const video = state.config.elements.find((item) => item.type === "video" && item.id === action.clipId);
      const clip = audio ?? (video?.type === "video" ? video : undefined);
      if (!clip || loudnessSourceKey(clip, state.config.fps) !== action.expected ||
        state.config.tracks?.some((item) => item.id === clip.trackId && item.locked) ||
        !Number.isFinite(action.gain) || action.gain <= 0 || action.gain > 10 ** (12 / 20)) return state;
      if (audio) return editorReducer(state, { type: "UPDATE_AUDIO_TRACK", trackId: audio.id, patch: { volume: action.gain } });
      if (video?.type !== "video" || video.linkedAudioId) return state;
      if (action.gain <= 1) return editorReducer(state, { type: "UPDATE_ELEMENT", elementId: video.id, patch: { volume: action.gain } });
      const detached = editorReducer(state, { type: "DETACH_VIDEO_AUDIO", elementId: video.id, audioId: action.audioId });
      if (detached === state) return state;
      return { ...detached, selectedAudioTrackId: state.selectedAudioTrackId, selectedElementId: state.selectedElementId,
        config: { ...detached.config, audioTracks: detached.config.audioTracks?.map((track) =>
        track.id === action.audioId ? { ...track, volume: action.gain } : track) } };
    }
    case "SET_AUDIO_LINK": {
      const video = state.config.elements.find((element) => element.id === action.elementId);
      if (!video || video.type !== "video" || !video.linkedAudioId) return state;
      return updateElements(state, (elements) => elements.map((element) => element.id === video.id ? { ...video, audioLinked: action.linked } : element));
    }

    case "DETACH_VIDEO_AUDIO": {
      const video = state.config.elements.find((element) => element.id === action.elementId);
      if (!video || video.type !== "video" || !video.src || video.linkedAudioId || (state.config.audioTracks ?? []).some((audio) => audio.id === action.audioId)) return state;
      const audio: AudioTrack = {
        id: action.audioId, linkedVideoId: video.id, name: video.name, src: video.src,
        from: video.from, duration: video.duration, trimStart: video.trimStart,
        playbackRate: video.playbackRate, preservePitch: video.preservePitch, volume: video.volume, fadeIn: 0, fadeOut: 0,
        trackId: state.config.tracks?.find((track) => track.type === "audio")?.id,
      };
      const placed = placeAudioTrack(state.config, audio);
      const next = pushHistory(state);
      return { ...next, config: { ...next.config, tracks: placed.tracks, elements: next.config.elements.map((element) => element.id === video.id ? { ...video, volume: 0, linkedAudioId: audio.id, audioLinked: true } : element), audioTracks: [...(next.config.audioTracks ?? []), placed.audio] }, selectedAudioTrackId: audio.id, selectedElementId: null };
    }

    case "ADD_AUDIO_TRACK": {
      const placed = placeAudioTrack(state.config, action.track);
      const track = placed.audio;
      const withHistory = pushHistory(state);
      return {
        ...withHistory,
        config: {
          ...withHistory.config,
          tracks: placed.tracks,
          audioTracks: [
            ...(withHistory.config.audioTracks ?? []),
            track,
          ],
        },
        selectedAudioTrackId: track.id, selectedElementId:null, selectedElementIds:undefined, selectedGroupId:null,
      };
    }

    case "UPDATE_AUDIO_TRACK": {
      const tracks = state.config.audioTracks ?? [];
      const target = tracks.find((track) => track.id === action.trackId);
      if (!target) return state;
      const patch = action.patch;
      const changedSource = patch.src !== undefined && normalizeMediaReference(patch.src) !== normalizeMediaReference(target.src);
      const withHistory = pushHistory(state);
      const audioTracks = tracks.map((track): AudioTrack => {
        if (track.id !== target.id) {
          const treatment = track.audioTreatment;
          if (!changedSource || !treatment || treatment.siblingId !== target.id || target.audioTreatment?.siblingId !== track.id) return track;
          return { ...track, audioTreatment: { ...treatment, mode: treatment.mode === "both" ? "vocals" : treatment.mode, siblingId: undefined } };
        }
        const updated = { ...track, ...patch };
        if (changedSource) {
          delete updated.audioTreatment;
          delete updated.retimeSource;
        }
        if (patch.fadeIn !== undefined || patch.fadeOut !== undefined) {
          delete updated.envelopeOffset;
          delete updated.envelopeDuration;
        } else if (patch.duration !== undefined) {
          updated.envelopeOffset = (track.envelopeOffset ?? 0) + (updated.from - track.from);
          updated.envelopeDuration = track.envelopeDuration ?? track.duration;
        }
        return updated;
      });
      return { ...withHistory, config: { ...withHistory.config, audioTracks } };
    }

    case "DELETE_AUDIO_TRACK": {
      const audio = state.config.audioTracks?.find((clip) => clip.id === action.trackId);
      const video = audio?.linkedVideoId ? state.config.elements.find((element) => element.id === audio.linkedVideoId) : undefined;
      if (video?.type === "video" && video.linkedAudioId === audio?.id && video.audioLinked !== false) return editorReducer(state, { type: "DELETE_ELEMENT", elementId: video.id });
      const withHistory = pushHistory(state);
      return {
        ...withHistory,
        config: {
          ...withHistory.config,
          elements: video?.type === "video" && video.linkedAudioId === audio?.id ? withHistory.config.elements.map((element) => element.id === video.id ? { ...video, linkedAudioId: undefined, audioLinked: undefined } : element) : withHistory.config.elements,
          audioTracks: (withHistory.config.audioTracks ?? []).filter(
            (t) => t.id !== action.trackId,
          ),
          ...(withHistory.config.markers ? { markers: withHistory.config.markers.filter((marker) => marker.kind !== "clip" || marker.clipId !== action.trackId) } : {}),
        },
        selectedAudioTrackId:
          state.selectedAudioTrackId === action.trackId
            ? null
            : state.selectedAudioTrackId,
      };
    }

    case "SET_PLAYBACK_RATE": {
      const withHistory = pushHistory(state);
      return {
        ...withHistory,
        config: { ...withHistory.config, playbackRate: action.rate },
      };
    }

    case "UPDATE_GLOBAL": {
      const withHistory = pushHistory(state);
      return {
        ...withHistory,
        config: { ...withHistory.config, ...action.patch },
      };
    }

    case "RESIZE_CANVAS": {
      // Resize the output canvas. With scaleContent, also scale every element
      // proportionally (resolution change → same composition, more pixels).
      // Without it, only the frame changes (aspect-ratio change).
      const oldW = state.config.width || action.width;
      const oldH = state.config.height || action.height;
      const sx = action.width / oldW;
      const sy = action.height / oldH;
      const su = Math.min(sx, sy); // uniform scale for font sizes
      // Aspect-ratio changes reshape the whole frame and must NOT touch the
      // elements (the user re-frames content for the new canvas). Only a
      // resolution change (scaleContent) scales the composition uniformly so it
      // looks identical at the new pixel density.
      if (!action.scaleContent || (sx === 1 && sy === 1)) {
        return {
          ...pushHistory(state),
          config: {
            ...state.config,
            width: action.width,
            height: action.height,
            resolution: action.resolution,
            aspectRatio: action.aspectRatio,
          },
        };
      }
      const scaleEl = (el: Element): Element => {
        const next: Record<string, unknown> = {
          ...el,
          x: Math.round(el.x * sx),
          y: Math.round(el.y * sy),
          width: Math.round(el.width * sx),
          height: Math.round(el.height * sy),
        };
        if (el.keyframes) next.keyframes = resizeKeyframes(el.keyframes, sx, sy);
        if (el.type === "text") next.fontSize = Math.max(1, Math.round((el.fontSize ?? 48) * su));
        return next as Element;
      };
      const withHistory = pushHistory(state);
      return {
        ...withHistory,
        config: {
          ...withHistory.config,
          width: action.width,
          height: action.height,
          resolution: action.resolution,
          aspectRatio: action.aspectRatio,
          elements: withHistory.config.elements.map(scaleEl),
        },
      };
    }

    case "SET_FPS": {
      const oldFps = state.config.fps || action.fps;
      const r = oldFps > 0 ? action.fps / oldFps : 1;
      const withHistory = pushHistory(state);
      if (r === 1) {
        return { ...withHistory, config: { ...withHistory.config, fps: action.fps } };
      }
      // Remap every frame-based value so real-time durations are preserved.
      const rf = (n: number) => Math.round(n * r);
      const remapEl = (el: Element): Element => {
        const next: Record<string, unknown> = {
          ...el,
          from: Math.max(0, rf(el.from)),
          duration: Math.max(1, rf(el.duration)),
        };
        if (el.keyframes) next.keyframes = retimeKeyframes(el.keyframes, r);
        if ("trimStart" in el) next.trimStart = Math.max(0, rf((el as VideoElement).trimStart ?? 0));
        if (el.enter) next.enter = { ...el.enter, duration: Math.max(0, rf(el.enter.duration)), delay: Math.max(0, rf(el.enter.delay)) };
        if (el.exit) next.exit = { ...el.exit, duration: Math.max(0, rf(el.exit.duration)), delay: Math.max(0, rf(el.exit.delay)) };
        if (el.transition) next.transition = { ...el.transition, duration: Math.max(1, rf(el.transition.duration)), ...(el.transition.holdDuration === undefined ? {} : { holdDuration: Math.max(0, rf(el.transition.holdDuration)) }) };
        return next as Element;
      };
      const remapAudio = (a: AudioTrack): AudioTrack => ({
        ...a,
        from: Math.max(0, rf(a.from)),
        duration: Math.max(1, rf(a.duration)),
        trimStart: Math.max(0, rf(a.trimStart ?? 0)),
        fadeIn: Math.max(0, rf(a.fadeIn ?? 0)),
        fadeOut: Math.max(0, rf(a.fadeOut ?? 0)),
      });
      const remapGroup = (g: GroupInfo): GroupInfo => ({
        ...g,
        from: Math.max(0, rf(g.from)),
        duration: Math.max(1, rf(g.duration)),
      });
      const c = withHistory.config;
      return {
        ...withHistory,
        currentFrame: Math.max(0, rf(state.currentFrame)),
        config: {
          ...c,
          fps: action.fps,
          duration: c.duration ? Math.max(1, rf(c.duration)) : c.duration,
          elements: c.elements.map(remapEl),
          audioTracks: (c.audioTracks ?? []).map(remapAudio),
          groups: (c.groups ?? []).map(remapGroup),
          ...(c.markers ? { markers: c.markers.map((marker) => marker.kind === "project" ? { ...marker, frame: rf(marker.frame) } : { ...marker, sourceFrame: rf(marker.sourceFrame) }) } : {}),
        },
      };
    }

    case "SELECT_ELEMENT": {
      // If the element belongs to a group, auto-select the group
      const elGroupMap = buildElementToGroupMap(state.config.groups);
      const ownerGroup = action.elementId ? elGroupMap.get(action.elementId) : undefined;
      if (action.additive && action.elementId && state.selectedElementId && !state.selectedGroupId && !ownerGroup) {
        const ids = new Set(state.selectedElementIds ?? [state.selectedElementId]);
        if (ids.has(action.elementId)) ids.delete(action.elementId);
        else ids.add(action.elementId);
        return {...state, selectedElementId:[...ids].at(-1) ?? null, selectedElementIds:ids.size > 1 ? [...ids] : undefined,
          cropEditingId:null, cutComparison:null};
      }
      return {
        ...state,
        selectedElementId: action.elementId,
        selectedElementIds: undefined,
        cutComparison:null,
        ...(action.elementId !== state.selectedElementId ? { cropEditingId: null, cropAspect: "free" } : {}),
        selectedAudioTrackId: null,
        selectedGroupId: ownerGroup?.id ?? null,
      };
    }

    case "SELECT_AUDIO_TRACK":
      return {
        ...state,
        selectedAudioTrackId: action.trackId, cropEditingId:null, cutComparison:null,
        selectedElementId: null, selectedElementIds: undefined,
        selectedGroupId: null,
      };

    case "SET_FRAME":
      // Keep the transient playback clock aligned so the next play resumes
      // from the scrub position (idempotent module-store write).
      setPlaybackClockFrame(action.frame);
      return { ...state, currentFrame: action.frame };

    case "SET_ZOOM":
      return { ...state, zoomLevel: action.zoomLevel };
    case "TOGGLE_SNAP":
      return { ...state, snapEnabled: !state.snapEnabled };

    case "SET_PLAYING": {
      // Playback frames live in the transient clock (the Player self-plays —
      // see usePlaybackClock). Pausing commits the clock's position into React
      // state in the same update; starting aligns the clock with the playhead.
      if (!action.playing && state.isPlaying) {
        return {
          ...state,
          isPlaying: false,
          currentFrame: getPlaybackClockFrame(),
        };
      }
      if (action.playing && !state.isPlaying) {
        setPlaybackClockFrame(state.currentFrame);
      }
      return { ...state, isPlaying: action.playing, ...(action.playing ? { cropEditingId: null } : {}) };
    }

    case "UNDO": {
      if (state.historyIndex <= 0) return state;
      const newIndex = state.historyIndex - 1;
      return {
        ...state,
        config: structuredClone(state.history[newIndex]),
        history: state.history.map((entry, i) => i === state.historyIndex ? state.config : entry),
        historyIndex: newIndex,
      };
    }

    case "REDO": {
      if (state.historyIndex >= state.history.length - 1) return state;
      const newIndex = state.historyIndex + 1;
      return {
        ...state,
        config: structuredClone(state.history[newIndex]),
        historyIndex: newIndex,
      };
    }

    // ---- Track-based actions ----

    case "ADD_TRACK": {
      const withHistory = pushHistory(state);
      const currentTracks = withHistory.config.tracks ?? [...DEFAULT_TRACKS];
      return {
        ...withHistory,
        config: {
          ...withHistory.config,
          tracks: [...currentTracks, action.track],
        },
      };
    }

    case "DELETE_TRACK": {
      const withHistory = pushHistory(state);
      const removed = new Set([
        ...withHistory.config.elements.filter((el) => (el.trackId ?? "V1") === action.trackId).map((el) => el.id),
        ...(withHistory.config.audioTracks ?? []).filter((at) => (at.trackId ?? "A1") === action.trackId).map((at) => at.id),
      ]);
      return {
        ...withHistory,
        config: {
          ...withHistory.config,
          tracks: (withHistory.config.tracks ?? []).filter(
            (t) => t.id !== action.trackId,
          ),
          elements: withHistory.config.elements.filter(
            (el) => (el.trackId ?? "V1") !== action.trackId,
          ),
          groups: (withHistory.config.groups ?? []).filter(
            (g) => g.trackId !== action.trackId,
          ),
          audioTracks: (withHistory.config.audioTracks ?? []).filter(
            (at) => (at.trackId ?? "A1") !== action.trackId,
          ),
          ...(withHistory.config.markers ? { markers: withHistory.config.markers.filter((marker) => marker.kind !== "clip" || !removed.has(marker.clipId)) } : {}),
        },
        selectedTrackId:
          state.selectedTrackId === action.trackId
            ? null
            : state.selectedTrackId,
        selectedGroupId:
          state.selectedGroupId &&
          (withHistory.config.groups ?? []).find(
            (g) => g.id === state.selectedGroupId,
          )?.trackId === action.trackId
            ? null
            : state.selectedGroupId,
      };
    }

    case "UPDATE_TRACK": {
      const withHistory = pushHistory(state);
      const editing = state.config.elements.find((el) => el.id === state.cropEditingId);
      return {
        ...withHistory,
        ...((action.patch.locked || action.patch.hidden) && editing?.trackId === action.trackId ?
            { cropEditingId: null } : {}),
        config: {
          ...withHistory.config,
          tracks: (withHistory.config.tracks ?? []).map((t) =>
            t.id === action.trackId ? { ...t, ...action.patch } : t,
          ),
        },
      };
    }

    case "MOVE_CLIP_TO_TRACK": {
      const video = action.clipKind === "element" ? state.config.elements.find((element) => element.id === action.clipId && element.type === "video") : state.config.elements.find((element) => element.type === "video" && element.linkedAudioId === action.clipId);
      const audio = video?.type === "video" && video.linkedAudioId ? state.config.audioTracks?.find((clip) => clip.id === video.linkedAudioId) : undefined;
      const moving = action.clipKind === "element" ? video : audio;
      if (video && video.type === "video" && video.audioLinked !== false && audio && moving && action.from !== undefined) {
        const delta = action.from - moving.from;
        const partner = action.clipKind === "element" ? audio : video;
        if (partner.from + delta < 0 || state.config.tracks?.some((track) => (track.id === partner.trackId || track.id === action.trackId) && track.locked)) return state;
        const others = action.clipKind === "element" ? (state.config.audioTracks ?? []) : state.config.elements;
        const overlaps = (a: { from: number; duration: number }, b: { from: number; duration: number }) => a.from < b.from + b.duration && b.from < a.from + a.duration;
        if (others.some((other) => other.id !== partner.id && (other.trackId ?? "") === (partner.trackId ?? "") && overlaps({ ...partner, from: partner.from + delta }, other) && !overlaps(partner, other))) return state;
        const next = pushHistory(state);
        return { ...next, config: { ...next.config,
          elements: next.config.elements.map((element) => element.id === video.id ? { ...element, from: element.from + delta, ...(action.clipKind === "element" ? { trackId: action.trackId } : {}) } : element),
          audioTracks: next.config.audioTracks?.map((clip) => clip.id === audio.id ? { ...clip, from: clip.from + delta, ...(action.clipKind === "audio" ? { trackId: action.trackId } : {}) } : clip),
        } };
      }
      const withHistory = pushHistory(state);
      if (action.clipKind === "element") {
        return {
          ...withHistory,
          config: {
            ...withHistory.config,
            elements: withHistory.config.elements.map((el) =>
              el.id === action.clipId
                ? ({
                    ...el,
                    trackId: action.trackId,
                    ...(action.from != null ? { from: action.from } : {}),
                  } as Element)
                : el,
            ),
          },
        };
      }
      // audio clip
      return {
        ...withHistory,
        config: {
          ...withHistory.config,
          audioTracks: (withHistory.config.audioTracks ?? []).map((at) =>
            at.id === action.clipId
              ? {
                  ...at,
                  trackId: action.trackId,
                  ...(action.from != null ? { from: action.from } : {}),
                }
              : at,
          ),
        },
      };
    }

    case "SELECT_TRACK":
      return { ...state, selectedTrackId: action.trackId };

    // ---- Group actions ----

    case "SELECT_GROUP":
      return {
        ...state,
        selectedGroupId: action.groupId,
        selectedElementId: null, selectedElementIds: undefined,
        selectedAudioTrackId: null,
      };

    case "UPDATE_GROUP": {
      const withHistory = pushHistory(state);
      return {
        ...withHistory,
        config: updateVideoGroup(withHistory.config, action.groupId, action.patch),
      };
    }

    case "SPLIT_GROUP": {
      const withHistory = pushHistory(state);
      const groups = withHistory.config.groups ?? [];
      const groupIdx = groups.findIndex((g) => g.id === action.groupId);
      if (groupIdx === -1) return state;

      const group = groups[groupIdx];
      const relFrame = action.atFrame - group.from;
      if (relFrame <= 0 || relFrame >= group.duration) return state;

      // First group: original up to split point
      const first: GroupInfo = {
        ...group,
        duration: relFrame,
        exit: undefined,
      };

      // Second group: clone all children with new IDs
      const now = Date.now();
      const newGroupId = `${group.id}-split-${now}`;
      const childIdMap = new Map<string, string>();
      for (const cid of group.childIds) {
        childIdMap.set(cid, `${cid}-split-${now}`);
      }

      const splitName = makeSplitNamer(withHistory.config);
      const second: GroupInfo = {
        ...group,
        id: newGroupId,
        ...splitName(group),
        childIds: group.childIds.map((cid) => childIdMap.get(cid)!),
        from: action.atFrame,
        duration: group.duration - relFrame,
        enter: undefined,
        transition: undefined,
        trackId: group.trackId,
      };

      // Clone child elements for the second group
      const newElements: Element[] = [];
      const updatedElements: Element[] = [];
      for (const el of withHistory.config.elements) {
        const newId = childIdMap.get(el.id);
        if (newId) {
          const curves = el.keyframes && splitKeyframes(el.keyframes, action.atFrame - el.from);
          updatedElements.push({ ...el, duration: relFrame, ...(curves && { keyframes: curves[0] }) });
          newElements.push({
            ...el,
            id: newId,
            ...splitName(el),
            from: action.atFrame,
            duration: group.duration - relFrame,
            ...(curves && { keyframes: curves[1] }),
            ...(el.type === "video" ? { trimStart: (el.trimStart ?? 0) + relFrame * (el.playbackRate ?? 1) } : {}),
          } as Element);
        } else updatedElements.push(el);
      }

      const newGroups = [...groups];
      newGroups.splice(groupIdx, 1, first, second);

      return {
        ...withHistory,
        config: {
          ...withHistory.config,
          groups: newGroups,
          elements: [...updatedElements, ...newElements],
        },
        selectedGroupId: newGroupId,
      };
    }

    case "UNGROUP": {
      const withHistory = pushHistory(state);
      const groups = withHistory.config.groups ?? [];
      const group = groups.find((g) => g.id === action.groupId);
      if (!group) return state;

      // Remove the group, children become independent
      return {
        ...withHistory,
        config: {
          ...withHistory.config,
          groups: groups.filter((g) => g.id !== action.groupId),
        },
        selectedGroupId: null,
      };
    }

    case "RESET_ELEMENT_POSITION": {
      const orig = state._originalRects.get(action.elementId);
      if (!orig) return state;
      return updateElements(state, (elements) =>
        elements.map((el) =>
          el.id === action.elementId
            ? ({ ...el, x: orig.x, y: orig.y, width: orig.width, height: orig.height, opacity: orig.opacity } as Element)
            : el,
        ),
      );
    }

    case "SET_CUT_COMPARISON":
      return { ...state, cutComparison: action.comparison };

    case "SET_CROP_ASPECT":
      return { ...state, cropAspect: action.aspect };

    case "SET_CROP_EDITING":
      return {
        ...state, cropEditingId: action.elementId,
        ...(action.elementId && state.isPlaying ? { isPlaying: false, currentFrame: getPlaybackClockFrame() } : {}),
      };

    case "REQUEST_TEXT_EDIT":
      return { ...state, pendingTextEdit: action.elementId };

    case "CLEAR_TEXT_EDIT":
      return { ...state, pendingTextEdit: null };

    case "MOVE_ELEMENT_LIVE": {
      // Update config in-place without touching history — caller commits on mouseup.
      return {
        ...state,
        config: {
          ...state.config,
          elements: state.config.elements.map((el) =>
            el.id === action.elementId ? applySubtitleElementPatch(el, action.atFrame === undefined ? action.patch : stageTransformPatch(el, action.patch, action.atFrame)) : el,
          ),
        },
      };
    }

    default:
      return state;
  }
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

interface EditorContextValue {
  state: EditorState;
  dispatch: Dispatch<EditorAction>;
}

const EditorContext = createContext<EditorContextValue | null>(null);

export function useEditorState(): EditorContextValue {
  const ctx = useContext(EditorContext);
  if (!ctx) {
    throw new Error("useEditorState must be used within EditorProvider");
  }
  return ctx;
}

export function useEditorDispatch(): Dispatch<EditorAction> {
  return useEditorState().dispatch;
}

export function useSelectedElement(): Element | null {
  const { state } = useEditorState();
  if (!state.selectedElementId) return null;
  return (
    state.config.elements.find((el) => el.id === state.selectedElementId) ??
    null
  );
}

export function useSelectedGroup(): GroupInfo | null {
  const { state } = useEditorState();
  if (!state.selectedGroupId) return null;
  return (
    (state.config.groups ?? []).find((g) => g.id === state.selectedGroupId) ??
    null
  );
}

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

export function createInitialState(config: VideoStudioConfig): EditorState {
  const normalized = normalizeTracksOnConfig(config);
  const originalRects = new Map<string, OriginalRect>();
  for (const el of normalized.elements) {
    originalRects.set(el.id, { x: el.x, y: el.y, width: el.width, height: el.height, opacity: el.opacity });
  }
  return {
    config: normalized,
    selectedElementId: null, selectedElementIds: undefined,
    selectedAudioTrackId: null,
    selectedGroupId: null,
    selectedTrackId: null,
    currentFrame: 0,
    zoomLevel: 4,
    snapEnabled: true,
    isPlaying: false,
    history: [structuredClone(config)],
    historyIndex: 0,
    _originalRects: originalRects,
    pendingTextEdit: null,
    cropEditingId: null,
    cropAspect: "free",
    cutComparison: null,
  };
}

/**
 * Uncontrolled provider — owns the config in memory. Used by the standalone
 * editor (test playground). The production composition flow uses
 * ControlledEditorProvider instead.
 */
export function EditorProvider({
  initialConfig,
  children,
}: {
  initialConfig: VideoStudioConfig;
  children: ReactNode;
}) {
  const [state, dispatch] = useReducer(
    editorReducer,
    initialConfig,
    createInitialState,
  );

  return createElement(EditSession, { state, dispatch }, children);
}

// ---------------------------------------------------------------------------
// Controlled provider — canvas-backed mode (single source of truth = tldraw)
// ---------------------------------------------------------------------------

/** Actions that mutate the video document → routed to the canvas commands. */
const DOCUMENT_ACTIONS = new Set<EditorAction["type"]>([
  "SET_CONFIG",
  "REPAIR_VIDEO_SOURCES",
  "UPDATE_ELEMENT",
  "EDIT_KEYFRAME",
  "UPDATE_TRANSFORMS",
  "APPLY_MOTION_PRESET",
  "TRIM_ELEMENT",
  "ADD_ELEMENT",
  "IMPORT_MEDIA",
  "INSERT_FREEZE_FRAME",
  "APPLY_CLIP_RETIME",
  "APPLY_SPEECH_CUTS",
  "CREATE_MULTICAM","SWITCH_MULTICAM",
  "APPLY_AUDIO_TREATMENT","RESTORE_AUDIO_TREATMENT",
  "START_NARRATION","UPDATE_NARRATION","FINISH_NARRATION",
  "SET_STABILIZATION",
  "NORMALIZE_AUDIO",
  "ADD_RECOGNIZED_CAPTIONS",
  "SET_SOURCE_CROP",
  "SET_SUBTITLE_STYLE",
  "ADD_MARKER",
  "UPDATE_MARKER",
  "DELETE_MARKER",
  "DELETE_ELEMENT",
  "RIPPLE_DELETE_ELEMENT",
  "INSERT_ELEMENT_BEFORE",
  "DUPLICATE_ELEMENT",
  "SPLIT_ELEMENT",
  "SPLIT_AUDIO_TRACK",
  "REORDER_ELEMENTS",
  "DETACH_VIDEO_AUDIO",
  "SET_AUDIO_LINK",
  "ADD_AUDIO_TRACK",
  "UPDATE_AUDIO_TRACK",
  "DELETE_AUDIO_TRACK",
  "SET_PLAYBACK_RATE",
  "UPDATE_GLOBAL",
  "RESIZE_CANVAS",
  "SET_FPS",
  "MOVE_ELEMENT_LIVE",
  "ADD_TRACK",
  "DELETE_TRACK",
  "UPDATE_TRACK",
  "MOVE_CLIP_TO_TRACK",
  "UPDATE_GROUP",
  "SPLIT_GROUP",
  "UNGROUP",
  "UNDO",
  "REDO",
]);

/** Whether the surrounding editor is canvas-backed (controlled). Panels use
 * this to hide canvas-native styling controls (text/shape appearance is
 * edited directly on the canvas in that mode). */
/** Whether the surrounding editor is canvas-backed (controlled). Panels use
 * this to hide canvas-native styling controls (text/shape appearance is
 * edited directly on the canvas in that mode). */
const CanvasBackedContext = createContext(false);

export function useIsCanvasBacked(): boolean {
  return useContext(CanvasBackedContext);
}

// Capture only the callback of the active input. Other events (playback, imports,
// host edits) continue through the real dispatch and never join the gesture.
function EditSession({ state, dispatch, children }: EditorContextValue & { children?: ReactNode }) {
  type Draft = { owner: symbol; action: EditorAction };
  const collecting = useRef<EditorAction[] | null>(null);
  const pending = useRef<Draft | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const send = useCallback<Dispatch<EditorAction>>((action) => {
    if (collecting.current) collecting.current.push(action);
    else dispatch(action);
  }, [dispatch]);
  const gesture = useMemo<Gesture>(() => ({
    preview(owner, edit) {
      const actions: EditorAction[] = [];
      collecting.current = actions;
      try { edit(); } finally { collecting.current = null; }
      if (!actions.length) return false; // Local form state, such as a curve draft.
      if (actions.length > 1) throw new Error("A parameter must emit one atomic action");
      pending.current = { owner, action: actions[0] };
      setDraft(pending.current);
      return true;
    },
    end(owner, commit) {
      const current = pending.current;
      if (current?.owner !== owner) return;
      pending.current = null;
      setDraft(null);
      if (commit) dispatch(current.action);
    },
  }), [dispatch]);
  const visible = useMemo(() => {
    if (!draft) return state;
    return editorReducer({ ...state, previewing: true }, draft.action);
  }, [draft, state]);
  return createElement(GestureContext.Provider, { value: gesture },
    createElement(EditorContext.Provider, { value: { state: visible, dispatch: send } }, children));
}


/**
 * Controlled provider for canvas-backed video editing.
 *
 * `config` is a READ-ONLY projection of the current tldraw document.
 * Document-mutating actions are routed to `commands`; only UI state (selection, playhead,
 * zoom, playing) lives here. There is deliberately no sync/merge machinery —
 * edits round-trip through the tldraw store and come back via the projection.
 */
export function ControlledEditorProvider({
  config,
  commands,
  children,
}: {
  config: VideoStudioConfig;
  commands: VideoEditorCommands;
  children: ReactNode;
}) {
  const [uiState, setUiState] = useState<EditorState>(() =>
    createInitialState(config),
  );

  const configRef = useRef(config);
  configRef.current = config;
  const uiStateRef = useRef(uiState);
  uiStateRef.current = uiState;

  // First-seen rects per element (powers "Reset Window").
  const originalRectsRef = useRef(uiState._originalRects);
  useEffect(() => {
    const rects = originalRectsRef.current;
    const liveIds = new Set<string>();
    for (const el of config.elements) {
      liveIds.add(el.id);
      if (!rects.has(el.id)) {
        rects.set(el.id, {
          x: el.x,
          y: el.y,
          width: el.width,
          height: el.height,
          opacity: el.opacity,
        });
      }
    }
    for (const id of rects.keys()) {
      if (!liveIds.has(id)) rects.delete(id);
    }
  }, [config]);

  const dispatch = useCallback(
    (action: EditorAction) => {
      if (action.type === "RESET_ELEMENT_POSITION") {
        const orig = originalRectsRef.current.get(action.elementId);
        if (orig) {
          commands.apply({
            type: "UPDATE_ELEMENT",
            elementId: action.elementId,
            patch: { ...orig },
          });
        }
        return;
      }
      if (DOCUMENT_ACTIONS.has(action.type)) {
        const next = commands.apply(action, {
          ...uiStateRef.current,
          _originalRects: originalRectsRef.current,
        });
        if (next) {
          uiStateRef.current = next;
          setUiState(next);
        }
        return;
      }
      // UI-only action — run through the shared reducer with the live
      // projected config so selection logic (e.g. group resolution) works.
      // Advance the ref before React renders so consecutive actions compose.
      const next = editorReducer({ ...uiStateRef.current, config: configRef.current }, action);
      uiStateRef.current = next;
      setUiState(next);
    },
    [commands],
  );

  // Compose: projected config + local UI state, dropping stale selections.
  const state = useMemo<EditorState>(() => {
    const elementIds = new Set(config.elements.map((el) => el.id));
    const groupIds = new Set((config.groups ?? []).map((g) => g.id));
    const audioIds = new Set((config.audioTracks ?? []).map((a) => a.id));
    return {
      ...uiState,
      config,
      selectedElementIds: uiState.selectedElementIds?.filter(id => elementIds.has(id)),
      canUndo: commands.canUndo?.(),
      canRedo: commands.canRedo?.(),
      selectedElementId:
        uiState.selectedElementId && elementIds.has(uiState.selectedElementId)
          ? uiState.selectedElementId
          : null,
      selectedGroupId:
        uiState.selectedGroupId && groupIds.has(uiState.selectedGroupId)
          ? uiState.selectedGroupId
          : null,
      selectedAudioTrackId:
        uiState.selectedAudioTrackId &&
        audioIds.has(uiState.selectedAudioTrackId)
          ? uiState.selectedAudioTrackId
          : null,
      _originalRects: originalRectsRef.current,
    };
  }, [uiState, config, commands]);

  return createElement(
    CanvasBackedContext.Provider,
    { value: commands.presentation !== "composition" },
    createElement(EditSession, { state, dispatch }, children),
  );
}

export { createSavedConfigVideoCommands } from "../lib/saved-config-video-commands";
