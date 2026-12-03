/** Bounded in-memory results and shared, cancellable in-flight work. */
export const DERIVED_MEDIA_CACHE_CAPACITY = 32;
export class DerivedMediaCache<T> {
  private readonly results = new Map<string, T>();
  private readonly pending = new Map<
    string,
    { controller: AbortController; users: number; promise: Promise<T> }
  >();
  acquire(key: string, load: (signal: AbortSignal) => Promise<T>) {
    const cached = this.results.get(key);
    if (cached !== undefined) {
      this.results.delete(key);
      this.results.set(key, cached);
      return {
        promise: Promise.resolve(cached),
        release: () => {
          /* Cached values hold no live resource. */
        },
      };
    }
    let entry = this.pending.get(key);
    if (!entry) {
      const controller = new AbortController();
      const next: {
        controller: AbortController;
        users: number;
        promise: Promise<T>;
      } = {
        controller,
        users: 0,
        promise: load(controller.signal)
          .then((result) => {
            if (!controller.signal.aborted) {
              this.results.set(key, result);
              while (this.results.size > DERIVED_MEDIA_CACHE_CAPACITY) {
                const oldest = this.results.keys().next().value;
                if (oldest === undefined) {
                  break;
                }
                this.results.delete(oldest);
              }
            }
            return result;
          })
          .finally(() => {
            if (this.pending.get(key) === next) {
              this.pending.delete(key);
            }
          }),
      };
      this.pending.set(key, next);
      entry = next;
    }
    entry.users++;
    let released = false;
    const current = entry;
    return {
      promise: current.promise,
      release: () => {
        if (released) {
          return;
        }
        released = true;
        if (--current.users === 0 && this.pending.get(key) === current) {
          this.pending.delete(key);
          current.controller.abort();
        }
      },
    };
  }
}
