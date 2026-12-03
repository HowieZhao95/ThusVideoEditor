import { corsMediaUrl } from "./cors-media-url";
/** Reuse a decoded source for every timeline reference in this export. */
export function createAudioBufferLoader(
  ctx: OfflineAudioContext,
  signal?: AbortSignal
) {
  const cache = new Map<string, Promise<AudioBuffer>>();
  return (src: string): Promise<AudioBuffer> => {
    if (signal?.aborted) {
      return Promise.reject(
        new DOMException("Video export cancelled", "AbortError")
      );
    }
    let result = cache.get(src);
    if (!result) {
      result = (async () => {
        const response = await fetch(corsMediaUrl(src), { cache: "force-cache", signal });
        if (!response.ok) {
          throw new Error("Video source audio could not be loaded");
        }
        const bytes = await response.arrayBuffer();
        if (signal?.aborted) {
          throw new DOMException("Video export cancelled", "AbortError");
        }
        const decoded = ctx.decodeAudioData(bytes);
        if (!signal) {
          return decoded;
        }
        return new Promise<AudioBuffer>((resolve, reject) => {
          const abort = () => {
            signal.removeEventListener("abort", abort);
            reject(new DOMException("Video export cancelled", "AbortError"));
          };
          signal.addEventListener("abort", abort, { once: true });
          if (signal.aborted) {
            abort();
          }
          decoded.then(
            (value) => {
              signal.removeEventListener("abort", abort);
              resolve(value);
            },
            (error: unknown) => {
              signal.removeEventListener("abort", abort);
              reject(error);
            }
          );
        });
      })();
      cache.set(src, result);
    }
    return result;
  };
}
