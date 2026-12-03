"use client";

import {
  isStoredMediaReference,
  normalizeMediaReference,
  resolveMediaReference,
} from "./media-environment";
import { AudioLines, Check, Pause, Play, Search } from "lucide-react";
import { RadioGroup } from "radix-ui";
import { useEffect, useRef, useState } from "react";
import useSWR, { SWRConfig } from "swr";
import useSWRInfinite from "swr/infinite";
import { cn } from "./ui/classnames";
import { Button } from "./ui/button";
import { AudioWaveformViz } from "./AudioWaveformViz";
import { useVideoEditorI18n } from "./useVideoEditorI18n";
import {
  type SoundCollection, type SoundItem, type SoundPage, type SoundAssetReader,
  formatSoundDuration, mergeSoundPage,
} from "./sound-assets";

export type PickedSound = { name: string; src: string; seconds: number };

type PickerProps = {
  library: SoundAssetReader;
  onInsert: (sound: PickedSound) => void;
};
const cacheOptions = {
  provider: () => new Map(),
  revalidateOnFocus: false,
  shouldRetryOnError: false,
};

async function readCollections(library: SoundAssetReader, query: string) {
  let result: SoundCollection[] = [];
  let cursor: string | undefined;
  do {
    const page = await library.collections(query, cursor);
    result = mergeSoundPage(result, page.collections);
    cursor = page.nextCursor;
  } while (cursor);
  return result
    .sort((a, b) =>
      a.title.localeCompare(b.title, undefined, { numeric: true }),
    );
}

function SoundList({
  library,
  collectionId,
  query,
  loadingCollections,
  onInsert,
}: PickerProps & {
  collectionId?: string;
  query: string;
  loadingCollections: boolean;
}) {
  const t = useVideoEditorI18n();
  const pages = useSWRInfinite<SoundPage>(
    (index, previous: SoundPage | null) => {
      if (!collectionId || (index > 0 && !previous?.nextCursor)) return null;
      return [library.items, collectionId, query, previous?.nextCursor];
    },
    ([, id, term, cursor]: [
      SoundAssetReader["items"],
      string,
      string,
      string | undefined,
    ]) => library.items(id, term, cursor),
    { revalidateFirstPage: false },
  );
  const items = (pages.data ?? [])
    .reduce<SoundItem[]>((all, page) => mergeSoundPage(all, page.items), [])
    .filter(item => item.src && isStoredMediaReference(normalizeMediaReference(item.src)));
  const [selected, setSelected] = useState<SoundItem | null>(null);
  const [measured, setMeasured] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const request = useRef(0);
  useEffect(() => {
    const player = audio.current;
    return () => {
      request.current++;
      player?.pause();
      player?.removeAttribute("src");
      player?.load();
    };
  }, []);

  function audition(item: SoundItem) {
    const player = audio.current;
    if (!player) return;
    const current = ++request.current;
    setFailed(false);
    if (item.id === selected?.id && playing) {
      player.pause();
      setPlaying(false);
      return;
    }
    if (item.id !== selected?.id) {
      player.pause();
      setSelected(item);
      setMeasured(null);
      player.src = resolveMediaReference(normalizeMediaReference(item.src));
    }
    setPlaying(true);
    // Start inside this user gesture, as in the library card, including on Safari.
    void player.play().catch(() => {
      if (request.current !== current) return;
      setPlaying(false);
      setFailed(true);
    });
  }

  // The library's duration column is rounded to whole seconds. Older uploads
  // without precise audio metadata use the selected file's playback duration.
  const knownSeconds = selected?.seconds;
  const seconds =
    knownSeconds && Number.isFinite(knownSeconds) && knownSeconds > 0
      ? knownSeconds
      : measured;
  const name = selected?.title ?? "";
  const loading =
    loadingCollections || (Boolean(collectionId) && pages.isLoading);
  const more = pages.data?.at(-1)?.nextCursor;
  return (
    <div className="flex min-h-0 min-w-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        <RadioGroup.Root
          aria-label={t("soundLibrary")}
          orientation="vertical"
          value={selected?.id ?? ""}
        >
          {items.map((item) => {
            const { title, label = title, detail } = item;
            const duration = item.seconds ?? item.displaySeconds ?? null;
            const active = item.id === selected?.id;
            return (
              <RadioGroup.Item
                key={item.id}
                value={item.id}
                title={title}
                aria-label={title}
                onClick={() => audition(item)}
                className={cn(
                  "flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring",
                  active && "bg-primary/10 text-primary",
                )}
              >
                {active ? (
                  <Check className="size-4 shrink-0" aria-hidden />
                ) : (
                  <AudioLines
                    className="size-4 shrink-0 text-surface-muted-foreground"
                    aria-hidden
                  />
                )}
                <span className="min-w-0 flex-1 py-2">
                  <span className="block truncate">{label}</span>
                  {detail && (
                    <span className="block truncate text-xs text-surface-muted-foreground">
                      {detail}
                    </span>
                  )}
                </span>
                {duration !== null && duration > 0 && (
                  <span className="shrink-0 text-xs tabular-nums text-surface-muted-foreground">
                    {formatSoundDuration(duration)}
                  </span>
                )}
              </RadioGroup.Item>
            );
          })}
        </RadioGroup.Root>
        {loading && (
          <p
            role="status"
            className="p-4 text-sm text-surface-muted-foreground"
          >
            {t("loadingSounds")}
          </p>
        )}
        {!loading && !pages.error && items.length === 0 && (
          <div role="status" className="grid h-full place-items-center">
            <p className="p-4 text-sm text-muted-foreground">{t("noMatchingSounds")}</p>
          </div>
        )}
        {pages.error && (
          <p role="alert" className="p-3 text-sm">
            {t("soundError")}{" "}
            <Button
              type="button"
              variant="ghost"
              onClick={() => void pages.mutate()}
            >
              {t("retrySounds")}
            </Button>
          </p>
        )}
        {more && !pages.error && (
          <Button
            type="button"
            variant="ghost"
            className="my-1 w-full"
            disabled={pages.isValidating}
            onClick={() => void pages.setSize((n) => n + 1)}
          >
            {t("loadMore")}
          </Button>
        )}
      </div>
      <div className="flex min-h-20 shrink-0 flex-wrap items-center gap-3 border-t border-surface-divider bg-surface-panel px-4 py-3">
        {/* biome-ignore lint/a11y/useMediaCaption: Audition of a selected sound effect. */}
        <audio
          ref={audio}
          preload="none"
          onEnded={() => setPlaying(false)}
          onError={() => {
            if (audio.current?.currentSrc) {
              setPlaying(false);
              setFailed(true);
            }
          }}
          onLoadedMetadata={(event) => {
            const el = event.currentTarget;
            if (
              el.currentSrc === el.src &&
              Number.isFinite(el.duration) &&
              el.duration > 0
            )
              setMeasured(el.duration);
          }}
        />
        {selected ? (
          <div className="flex min-w-28 flex-1 items-center gap-2.5">
            <button
              type="button"
              aria-label={playing ? t("pauseSoundPreview") : t("soundPreview")}
              onClick={() => audition(selected)}
              className="grid size-10 shrink-0 place-items-center rounded-full bg-surface-raised text-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            >
              {playing ? (
                <Pause className="size-4" />
              ) : (
                <Play className="size-4" />
              )}
            </button>
            <div className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium" title={name}>
                {name}
              </span>
              <div className="relative h-4 overflow-hidden text-primary">
                <AudioWaveformViz
                  clipId={`sfx-${selected.id}`}
                  src={resolveMediaReference(normalizeMediaReference(selected.src))}
                  color="currentColor"
                />
              </div>
            </div>
          </div>
        ) : (
          <span className="flex-1 text-sm text-surface-muted-foreground">
            {t("chooseSoundToPreview")}
          </span>
        )}
        <Button
          type="button"
          disabled={!selected || !seconds}
          onClick={() => {
            if (selected && seconds)
              onInsert({
                name,
                src: normalizeMediaReference(selected.src),
                seconds,
              });
          }}
        >
          {t("addSoundAtPlayhead")}
        </Button>
        {failed && (
          <p role="alert" className="w-full text-sm text-destructive">
            {t("soundError")}
          </p>
        )}
      </div>
    </div>
  );
}

function SoundBrowser({ library, onInsert }: PickerProps) {
  const t = useVideoEditorI18n();
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [choice, setChoice] = useState<string>();
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    search.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(input.trim()), 200);
    return () => clearTimeout(timer);
  }, [input]);
  const result = useSWR([library.collections, query], () =>
    readCollections(library, query),
  );
  const collections = result.data ?? [];
  const active = collections.find((c) => c.id === choice) ?? collections[0];
  const pending = result.isLoading || input.trim() !== query;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <label className="mx-5 mb-4 flex h-10 shrink-0 items-center gap-2 rounded-lg border border-border-strong bg-surface-raised px-3 focus-within:ring-2 focus-within:ring-ring">
        <Search aria-hidden className="size-4 text-surface-muted-foreground" />
        <input
          ref={search}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-surface-muted-foreground"
          type="search"
          aria-label={t("soundSearch")}
          placeholder={t("soundSearch")}
          value={input}
          onChange={(event) => setInput(event.target.value)}
        />
      </label>
      {result.error ? (
        <div role="alert" className="grid flex-1 place-items-center">
          <div className="space-y-2 text-center text-sm"><p>{t("soundError")}</p><Button type="button" onClick={() => void result.mutate()}>{t("retrySounds")}</Button></div>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] border-t border-surface-divider sm:grid-cols-[12.5rem_minmax(0,1fr)] sm:grid-rows-1">
          <aside
            aria-label={t("soundCollections")}
            className="hidden min-h-0 overflow-y-auto border-r border-surface-divider bg-surface-panel px-2 py-3 sm:block"
          >
            <p className="px-2.5 pb-2 text-xs font-medium text-surface-muted-foreground">
              {t("soundCollections")}
            </p>
            <RadioGroup.Root
              aria-label={t("soundCollections")}
              orientation="vertical"
              value={active?.id ?? ""}
              onValueChange={setChoice}
            >
              {collections.map((collection) => {
                const title = collection.title;
                const [group, ...range] =
                  library.source === "platform" ? title.split(" · ") : [title];
                return (
                  <RadioGroup.Item
                    key={collection.id}
                    value={collection.id}
                    title={title}
                    aria-label={title}
                    className="flex min-h-11 w-full items-center gap-2 rounded-md border-s-2 border-transparent px-2.5 py-2 text-left text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring data-[state=checked]:border-primary data-[state=checked]:bg-accent data-[state=checked]:font-medium"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">
                        {range.length ? group?.replace(/^\d+\s+/, "") : group}
                      </span>
                      {range.length > 0 && (
                        <span className="block truncate text-xs font-normal text-surface-muted-foreground">
                          {range.join(" · ")}
                        </span>
                      )}
                    </span>
                    <span className="text-xs tabular-nums text-surface-muted-foreground">
                      {collection.totalCount}
                    </span>
                  </RadioGroup.Item>
                );
              })}
            </RadioGroup.Root>
          </aside>
          <select
            aria-label={t("soundCollections")}
            value={active?.id ?? ""}
            onChange={(event) => setChoice(event.target.value)}
            className="mx-4 my-2 min-h-10 min-w-0 rounded-lg border border-border-strong bg-surface-raised px-2 text-sm sm:hidden"
          >
            {collections.map((collection) => (
              <option key={collection.id} value={collection.id}>
                {collection.title}
              </option>
            ))}
          </select>
          <SoundList
            key={JSON.stringify([active?.id, query, pending])}
            library={library}
            query={query}
            collectionId={pending ? undefined : active?.id}
            loadingCollections={pending}
            onInsert={onInsert}
          />
        </div>
      )}
    </div>
  );
}

export function SoundAssetPicker(props: PickerProps) {
  return (
    <SWRConfig value={cacheOptions}>
      <SoundBrowser {...props} />
    </SWRConfig>
  );
}
