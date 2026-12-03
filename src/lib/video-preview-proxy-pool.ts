export function createPreviewProxyPool(generate: (source: string, signal: AbortSignal) => Promise<{ path: string; hasAudio?: boolean; dispose(): Promise<void> }>) {
  type Entry = { refs: number; controller: AbortController; result: Promise<{ path: string; hasAudio?: boolean; dispose(): Promise<void> }> };
  const entries = new Map<string, Entry>();
  return {
    acquire(source: string) {
      let entry = entries.get(source);
      if (!entry) {
        const controller = new AbortController();
        entry = { refs: 0, controller, result: generate(source, controller.signal) };
        entries.set(source, entry);
        const current = entry;
        void entry.result.catch(() => { if (entries.get(source) === current) entries.delete(source); });
      }
      const current = entry;
      current.refs++;
      let released = false;
      const ready = current.result.then(({ path, hasAudio }) => ({ path, hasAudio }));
      // A consumer may release before it ever awaits the pending proxy.
      void ready.catch(() => undefined);
      return {
        ready,
        async release() {
          if (released) return;
          released = true;
          current.refs--;
          if (current.refs !== 0) return;
          if (entries.get(source) === current) entries.delete(source);
          current.controller.abort();
          await current.result.then((result) => result.dispose(), () => undefined);
        },
      };
    },
  };
}
