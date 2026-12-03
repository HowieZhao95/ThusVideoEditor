import { useEffect, useMemo, useState } from "react";
import { resolveMediaReference } from "../media-environment";
import type { VideoStudioConfig } from "../types";
import type { VideoExportSink } from "../lib/video-export-stream";
import { generatePreviewProxy } from "../lib/video-preview-proxy";
import { createPreviewProxyPool } from "../lib/video-preview-proxy-pool";

const MAX_PROXY_SOURCES = 4;

export function useVideoPreviewProxies(config: VideoStudioConfig, frame: number, open?: () => Promise<VideoExportSink & { finish(): Promise<string> }>): ReadonlyMap<string, { url: string; hasAudio?: boolean }> {
  const session = useMemo(() => {
    if (!open) return null;
    let queue: Promise<void> = Promise.resolve();
    const pool = createPreviewProxyPool((source, signal) => {
      const job = queue.then(async () => {
        signal.throwIfAborted();
        return generatePreviewProxy(source, await open(), signal);
      });
      queue = job.then(() => undefined, () => undefined);
      return job;
    });
    return { pool, leases: new Map<string, ReturnType<typeof pool.acquire>>(), live: true };
  }, [open]);
  const [urlState, setUrlState] = useState<{ session: typeof session; urls: ReadonlyMap<string, { url: string; hasAudio?: boolean }> }>(() => ({ session, urls: new Map() }));
  const setUrls = (update: (previous: ReadonlyMap<string, { url: string; hasAudio?: boolean }>) => ReadonlyMap<string, { url: string; hasAudio?: boolean }>) => {
    setUrlState((previous) => ({ session, urls: update(previous.session === session ? previous.urls : new Map()) }));
  };
  const active = config.elements.filter((element) => element.type === "video" && element.src && frame >= element.from && frame < element.from + element.duration);
  const next = new Map<string, Extract<(typeof config.elements)[number], { type: "video" }>>();
  for (const element of config.elements) {
    if (element.type !== "video" || !element.src || element.from <= frame) continue;
    const key = element.trackId ?? "";
    if (!next.has(key) || element.from < (next.get(key)?.from ?? Infinity)) next.set(key, element);
  }
  const sourceKey = JSON.stringify([...new Set([...active, ...next.values()].map((element) => element.type === "video" ? element.src : ""))]);
  useEffect(() => {
    if (!session) return;
    const sources = JSON.parse(sourceKey) as string[];
    for (const source of sources) {
      if (!source || session.leases.has(source)) continue;
      if (session.leases.size >= MAX_PROXY_SOURCES) {
        const oldest = [...session.leases.keys()].find((key) => !sources.includes(key));
        if (!oldest) continue;
        const lease = session.leases.get(oldest);
        session.leases.delete(oldest);
        void lease?.release();
        setUrls((previous) => { const nextUrls = new Map(previous); nextUrls.delete(oldest); return nextUrls; });
      }
      const lease = session.pool.acquire(source);
      session.leases.set(source, lease);
      void lease.ready.then(({ path, hasAudio }) => {
        if (!session.live || session.leases.get(source) !== lease || path === source) return;
        setUrls((previous) => new Map(previous).set(source, { url: resolveMediaReference(path), hasAudio }));
      }).catch(() => { /* Unsupported or failed proxy keeps the original source. */ });
    }
  }, [session, sourceKey]);
  useEffect(() => {
    if (!session) return;
    session.live = true;
    return () => {
      session.live = false;
      for (const lease of session.leases.values()) void lease.release();
      session.leases.clear();
    };
  }, [session]);
  return session && urlState.session === session ? urlState.urls : new Map();
}
