import { DEFAULT_TRACKS, VideoStudioConfigSchema, type VideoStudioConfig } from "../src/types";
import { mapVideoSources } from "../src/lib/video-media-references";
import type { SoundAssetReader } from "../src/sound-assets";

interface Asset {
  path: string;
  name: string;
  type: string;
  blob: Blob;
}
interface SavedProject { revision: number; config: VideoStudioConfig }
type SaveState = "saved" | "saving" | "conflict" | "failed";

function request<T>(operation: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    operation.onsuccess = () => resolve(operation.result);
    operation.onerror = () => reject(operation.error);
  });
}
function committed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("Write aborted"));
    transaction.onerror = () => reject(transaction.error);
  });
}

export async function openLocalProject(name = "thus-video-editor", soundCollectionTitle = "Project audio") {
  const opening = indexedDB.open(name, 1);
  opening.onupgradeneeded = () => {
    opening.result.createObjectStore("project");
    opening.result.createObjectStore("assets", { keyPath: "path" });
  };
  const db = await request(opening);
  try {
    const tx = db.transaction(["project", "assets"]);
    const [saved, assets] = await Promise.all([
      request<SavedProject | undefined>(tx.objectStore("project").get("current")),
      request<Asset[]>(tx.objectStore("assets").getAll()),
    ]);
    return new LocalProject(db, saved, assets, soundCollectionTitle);
  } catch (error) { db.close(); throw error; }
}

/** The document and media survive reload. Object URLs live only as long as this instance. */
export class LocalProject {
  readonly sounds: SoundAssetReader;
  config: VideoStudioConfig;
  status: SaveState = "saved";
  private revision: number;
  private history: VideoStudioConfig[];
  private position = 0;
  private lastWrite: Promise<void> = Promise.resolve();
  private listeners = new Set<() => void>();
  private urls = new Map<string, string>();
  private paths = new Map<string, string>();
  private assets = new Map<string, Asset>();
  private closed = false;

  constructor(private db: IDBDatabase, initial: SavedProject | undefined, assets: Asset[], title: string) {
    this.config = VideoStudioConfigSchema.parse(initial?.config ?? { tracks: DEFAULT_TRACKS });
    this.revision = initial?.revision ?? 0;
    this.history = [this.config];
    for (const asset of assets) this.assets.set(asset.path, asset);
    const sounds = (query: string) => [...this.assets.values()].filter(asset =>
      asset.type.startsWith("audio/") && asset.name.toLowerCase().includes(query.toLowerCase()));
    this.sounds = {
      source: "project",
      collections: async query => ({ collections: [{ id: "local", title, totalCount: sounds(query).length }] }),
      items: async (_, query, cursor) => {
        const all = sounds(query);
        const offset = Number(cursor ?? 0);
        return {
          items: all.slice(offset, offset + 50).map(asset => ({ id: asset.path, src: asset.path, title: asset.name })),
          nextCursor: offset + 50 < all.length ? String(offset + 50) : undefined,
        };
      },
    };
    db.onversionchange = () => this.close();
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private emit() { for (const listener of this.listeners) listener(); }
  normalize = (source: string) => this.paths.get(source) ?? source;
  resolve = (path: string) => {
    const asset = this.assets.get(path);
    if (!asset || this.closed) return path;
    let url = this.urls.get(path);
    if (!url) {
      url = URL.createObjectURL(asset.blob) + "#" + encodeURIComponent(asset.name);
      this.urls.set(path, url);
      this.paths.set(url, path);
    }
    return url;
  };

  importFile = async (file: File, signal?: AbortSignal) => {
    signal?.throwIfAborted();
    const extension = file.name.match(/\.[a-z0-9]{1,8}$/i)?.[0].toLowerCase() ?? "";
    const path = "media/" + crypto.randomUUID() + extension;
    const asset = { path, name: file.name, type: file.type, blob: file };
    const tx = this.db.transaction("assets", "readwrite");
    const done = committed(tx);
    const abort = () => tx.abort();
    signal?.addEventListener("abort", abort, { once: true });
    try {
      tx.objectStore("assets").put(asset);
      await done;
      this.assets.set(path, asset);
      return path;
    } finally { signal?.removeEventListener("abort", abort); }
  };

  update = (next: VideoStudioConfig) => {
    const canonical = mapVideoSources(next, this.normalize);
    this.history = [...this.history.slice(0, this.position + 1), canonical].slice(-80);
    this.position = this.history.length - 1;
    this.write(canonical);
  };
  canUndo = () => this.position > 0;
  canRedo = () => this.position + 1 < this.history.length;
  undo = () => { if (this.canUndo()) this.write(this.history[--this.position]); };
  redo = () => { if (this.canRedo()) this.write(this.history[++this.position]); };
  saved = () => this.lastWrite;

  private write(config: VideoStudioConfig) {
    if (this.closed || this.status === "conflict" || this.status === "failed") return;
    this.config = config;
    this.status = "saving";
    const expected = this.revision++;
    const tx = this.db.transaction("project", "readwrite");
    const store = tx.objectStore("project");
    const previous = store.get("current");
    let conflict = false;
    this.lastWrite = committed(tx).then(() => {
      if (this.revision === expected + 1) this.status = "saved";
      this.emit();
    }, (error: unknown) => {
      this.status = conflict || this.status === "conflict" ? "conflict" : "failed";
      this.emit();
      throw error;
    });
    // Save status is surfaced through the UI, even when nobody awaits saved().
    void this.lastWrite.catch(() => {});
    previous.onsuccess = () => {
      if ((previous.result?.revision ?? 0) !== expected) {
        conflict = true;
        tx.abort();
      } else {
        store.put({ revision: expected + 1, config }, "current");
      }
    };
    this.emit();
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
    for (const url of this.urls.values()) URL.revokeObjectURL(url.split("#")[0]);
    this.urls.clear();
    this.paths.clear();
    this.listeners.clear();
  }
}
