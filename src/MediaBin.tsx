"use client";
import { useContext, useEffect, useMemo, useState, useRef, type ReactNode } from "react";
import {
  ArrowDownWideNarrow,
  AudioLines,
  Check,
  Film,
  FolderClosed,
  FolderOpen,
  Image,
  Layers,
  LayoutGrid,
  List,
  Music2,
  PanelLeftClose,
  Plus,
  Search,
  Shapes,
  Type,
} from "lucide-react";
import { useEditorState } from "./hooks/useEditorState";
import { useVideoEditorI18n } from "./useVideoEditorI18n";
import { getPlaybackClockFrame } from "./hooks/usePlaybackClock";
import { SoundAssetReaderContext } from "./sound-assets";
import { SoundLibrary } from "./sound-library";
import { formatTimecode } from "./Timecode";
import { LayerPanel } from "./LayerPanel";
import { readTimelineMedia } from "./lib/import-timeline-media";
import { useNewLayer } from "./hooks/useNewLayer";
import { sourceName } from "./lib/editor-names";
import { normalizeMediaReference, resolveMediaReference } from "./media-environment";
import type { VideoStudioConfig } from "./types";
import type { MediaUpload } from "./import-media-button";

export type ProjectFile = { name: string; src: string; file: File };
type Asset = {
  kind: "image" | "video" | "audio";
  name: string;
  src: string;
  file?: File;
  seconds?: number;
  id?: string;
  from?: number;
};

function collectAssets(config: VideoStudioConfig, files?: readonly ProjectFile[]) {
  const assets = new Map<string, Asset>();
  for (const item of files ?? []) {
    const kind =
      item.file.type.startsWith("audio/") || (!item.file.type && /\.(mp3|m4a|ogg|opus|flac|wav)$/i.test(item.name))
        ? "audio"
        : item.file.type.startsWith("image/") ||
            (!item.file.type && /\.(jpg|jpeg|png|webp|gif|avif)$/i.test(item.name))
          ? "image"
          : "video";
    assets.set(normalizeMediaReference(item.src), { ...item, kind });
  }
  for (const clip of [...config.elements, ...(config.audioTracks ?? [])]) {
    if ("type" in clip && clip.type !== "video" && clip.type !== "image") continue;
    if (!clip.src) continue;
    const key = normalizeMediaReference(clip.src);
    const old = assets.get(key);
    if (old?.id) continue;
    assets.set(key, {
      ...old,
      kind: "type" in clip ? clip.type : "audio",
      id: clip.id,
      from: clip.from,
      name: old?.name || sourceName(clip.src) || clip.name,
      src: resolveMediaReference(clip.src),
      seconds: clip.duration / config.fps,
    });
  }
  // IndexedDB keys are UUIDs. Display used sources in timeline order even after a reload.
  return [...assets.values()].sort((a, b) => (a.from ?? Infinity) - (b.from ?? Infinity));
}

function AssetPreview({ asset }: { asset: Asset }) {
  const [duration, setDuration] = useState(asset.seconds);
  return (
    <span className="tve-asset-preview">
      {asset.kind === "image" ? (
        <img src={asset.src} alt="" loading="lazy" />
      ) : asset.kind === "audio" ? (
        <AudioLines size={32} />
      ) : (
        <video
          src={asset.src}
          playsInline
          muted
          preload="metadata"
          onLoadedMetadata={(e) => {
            if (Number.isFinite(e.currentTarget.duration)) setDuration(e.currentTarget.duration);
          }}
        />
      )}
      {asset.id && (
        <i>
          <Check size={11} />
        </i>
      )}
      <small>
        {asset.kind === "image"
          ? asset.name.split(".").pop()?.toUpperCase()
          : duration
            ? String(Math.floor(duration / 60)).padStart(2, "0") +
              ":" +
              String(Math.floor(duration % 60)).padStart(2, "0")
            : null}
      </small>
    </span>
  );
}

export function MediaBin({
  files,
  upload,
  importButton,
  importFeedback,
  onCollapse,
}: {
  files?: readonly ProjectFile[];
  upload?: MediaUpload;
  importButton?: ReactNode;
  importFeedback?: ReactNode;
  onCollapse: () => void;
}) {
  const { state, dispatch } = useEditorState();
  const t = useVideoEditorI18n();
  const library = useContext(SoundAssetReaderContext);
  const create = useNewLayer();
  const [tab, select] = useState("bin");
  const textItems = useMemo(
    () => tab === "textBin" ? state.config.elements.filter((e) => e.type === "text") : [],
    [state.config.elements, tab]
  );
  const captions = useMemo(
    () => textItems.filter((e) => e.role === "subtitle").sort((a, b) => a.from - b.from),
    [textItems]
  );
  const [showCaptions, setShowCaptions] = useState(false);
  const main = useRef<HTMLDivElement>(null);
  const selected = useMemo(
    () => state.config.elements.find((e) => e.id === state.selectedElementId),
    [state.config.elements, state.selectedElementId]
  );
  const isCaption = selected?.type === "text" && selected.role === "subtitle";
  useEffect(() => {
    if (tab === "textBin" && selected?.type === "text") setShowCaptions(isCaption);
  }, [isCaption, tab, selected?.id, selected?.type]);
  const importFailed = !!importFeedback;
  useEffect(() => {
    if (main.current) main.current.scrollTop = 0;
  }, [tab, showCaptions, importFailed]);
  const [search, setSearch] = useState("");
  const query = search.trim().toLocaleLowerCase();
  const captionRows = useMemo(() => {
    if (!showCaptions || tab !== "textBin") return [];
    const matches = query ? captions.filter((line) => line.content.toLocaleLowerCase().includes(query)) : captions;
    return matches.map((line) => (
      <button
        key={line.id}
        type="button"
        aria-pressed={line.id === state.selectedElementId}
        onClick={() => {
          dispatch({ type: "SET_PLAYING", playing: false });
          dispatch({ type: "SET_FRAME", frame: line.from });
          dispatch({ type: "SELECT_ELEMENT", elementId: line.id });
        }}
      >
        <time>{formatTimecode(line.from, state.config.fps)}</time>
        <span>{line.content}</span>
      </button>
    ));
  }, [showCaptions, tab, query, captions, state.selectedElementId, state.config.fps, dispatch]);
  const [list, setList] = useState(false);
  const [sorted, setSorted] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const assets = useMemo(() => collectAssets(state.config, files), [state.config, files]);
  const category = useMemo(
    () => assets.filter((a) => (tab === "audioBin") === (a.kind === "audio")),
    [assets, tab]
  );
  const items = useMemo(() => {
    const visible = query ? category.filter((a) => a.name.toLocaleLowerCase().includes(query)) : category;
    return sorted ? [...visible].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })) : visible;
  }, [category, query, sorted]);
  const insert = async (a: Asset) => {
    if (controller.current) return;
    const op = new AbortController();
    controller.current = op;
    setBusy(true);
    setFailed(false);
    try {
      const { seconds, kind } = a.file ? await readTimelineMedia(a.file, op.signal) : a;
      if (!seconds) throw new Error("Missing source duration");
      dispatch({
        type: "IMPORT_MEDIA",
        items: [{ kind, seconds, src: normalizeMediaReference(a.src), name: a.name, id: crypto.randomUUID() }],
        atFrame: state.currentFrame,
        trackId: state.selectedTrackId,
      });
    } catch {
      if (!op.signal.aborted) setFailed(true);
    } finally {
      controller.current = null;
      setBusy(false);
    }
  };
  const count =
    tab === "layers"
      ? state.config.elements.length + (state.config.audioTracks?.length ?? 0)
      : tab === "textBin"
        ? textItems.length
        : category.length;
  const tabs = [
    ["bin", FolderClosed],
    ["audioBin", Music2],
    ["textBin", Type],
    ["layers", Layers],
  ] as const;
  return (
    <aside className="tve-bin" aria-label={t("bin")}>
      <div className="tve-bin-tabs">
        {tabs.map(([key, Icon]) => (
          <button
            key={key}
            type="button"
            aria-pressed={tab === key}
            onClick={() => {
              select(key);
              setSearch("");
            }}
          >
            <Icon size={18} />
            {t(key)}
          </button>
        ))}
      </div>
      <div ref={main} className="tve-bin-main">
        <div className="tve-bin-heading">
          <strong>
            {tab === "bin" ? (
              <>
                <span className="tve-media-full">{t("projectMedia")}</span>
                <span className="tve-media-short">{t("bin")}</span>
              </>
            ) : (
              t(tab)
            )}
          </strong>
          {!!category.length && (tab === "bin" || tab === "audioBin") && (
            <>
              <button
                type="button"
                className="tve-icon"
                title={t("sortAssets")}
                aria-pressed={sorted}
                onClick={() => setSorted(!sorted)}
              >
                <ArrowDownWideNarrow />
              </button>
              <button
                type="button"
                className="tve-icon"
                title={t("toggleList")}
                aria-pressed={list}
                onClick={() => setList(!list)}
              >
                {list ? <LayoutGrid /> : <List />}
              </button>
            </>
          )}
          <div hidden={tab === "textBin" || tab === "layers"}>{importButton}</div>
        </div>
        {importFeedback}
        {tab === "layers" ? (
          <LayerPanel onAdd={() => create("heading")} />
        ) : tab === "textBin" ? (
          <>
            <div className="tve-segments mb-3">
              <button type="button" aria-pressed={!showCaptions} onClick={() => setShowCaptions(false)}>
                {t("titles")}
              </button>
              <button type="button" aria-pressed={showCaptions} onClick={() => setShowCaptions(true)}>
                {t("caption")} · {captions.length}
              </button>
            </div>
            {!showCaptions ? (
              <div className="tve-styles">
                {(["heading", "subheading", "corner", "caption"] as const).map((id) => (
                  <button type="button" key={id} data-style={id} onClick={() => create(id)}>
                    {t(id)}
                    <Plus size={16} />
                  </button>
                ))}
                <strong>
                  <Shapes size={15} />
                  {t("sectionShape")}
                </strong>
                {(["rectangle", "circle", "line"] as const).map((id) => (
                  <button type="button" key={id} onClick={() => create(id)}>
                    {t(id)}
                    <Plus size={16} />
                  </button>
                ))}
              </div>
            ) : (
              <div className="tve-captions">
                <button type="button" className="tve-new-caption" onClick={() => create("caption")}>
                  <Plus size={14} />
                  {t("addCaption")}
                </button>
                <label className="tve-search">
                  <Search size={14} />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    aria-label={t("subtitleSearch")}
                    placeholder={t("subtitleSearch")}
                  />
                </label>
                {captionRows}
                {!captionRows.length && <p>{t(captions.length ? "noCaptionMatch" : "noCaptions")}</p>}
              </div>
            )}
          </>
        ) : (
          <>
            {!!category.length && (
              <label className="tve-search">
                <Search size={14} />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label={t("searchMedia")}
                  placeholder={t("searchMedia")}
                />
              </label>
            )}
            {tab === "audioBin" && (
              <SoundLibrary
                library={library}
                upload={upload}
                dispatch={dispatch}
                frame={state.currentFrame}
                isPlaying={state.isPlaying}
                fps={state.config.fps}
                getFrame={() => (state.isPlaying ? getPlaybackClockFrame() : state.currentFrame)}
              />
            )}
            {failed && <p role="alert">{t("assetUnavailable")}</p>}
            {!items.length && (
              <div className="tve-bin-empty">
                <FolderOpen size={30} strokeWidth={1.6} />
                {!category.length && <b>{t("emptyBinTitle")}</b>}
                {t(category.length ? "noMediaMatch" : "noAssets")}
              </div>
            )}
            <div className={list ? "tve-assets is-list" : "tve-assets"}>
              {items.map((a) => {
                const Icon = a.kind === "video" ? Film : a.kind === "audio" ? Music2 : Image;
                return (
                  <div className="tve-asset" key={a.src}>
                    <button
                      type="button"
                      title={a.name}
                      aria-pressed={
                        (!!a.id &&
                          (state.selectedElementId === a.id ||
                            state.selectedAudioTrackId === a.id ||
                            (selected && "src" in selected && selected.src === a.src) ||
                            state.selectedElementIds?.includes(a.id))) ||
                        false
                      }
                      onClick={() => {
                        if (!a.id) {
                          void insert(a);
                          return;
                        }
                        dispatch({ type: "SET_PLAYING", playing: false });
                        dispatch({ type: "SET_FRAME", frame: a.from ?? 0 });
                        dispatch(
                          a.kind === "audio"
                            ? { type: "SELECT_AUDIO_TRACK", trackId: a.id }
                            : { type: "SELECT_ELEMENT", elementId: a.id }
                        );
                      }}
                    >
                      <AssetPreview asset={a} />
                      <span className="tve-file-label">
                        <Icon size={13} />
                        <span>{a.name}</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      className="tve-insert"
                      title={t("addToTimeline")}
                      aria-label={t("addToTimeline") + " " + a.name}
                      onClick={() => void insert(a)}
                    >
                      <Plus size={15} />
                    </button>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
      <footer>
        <FolderClosed size={14} />
        <span>{t(tab === "bin" ? "localMedia" : tab)}</span>
        <span>{count === 1 ? t("singleItem") : t("itemCount", { count })}</span>
        <button type="button" className="tve-icon" title={t("hideBin")} onClick={onCollapse}>
          <PanelLeftClose />
        </button>
      </footer>
    </aside>
  );
}
