import { expect, it, vi } from "vitest";
import { createPreviewProxyPool } from "../src/lib/video-preview-proxy-pool";

it("shares a source proxy and releases it only after the last clip", async () => {
  const dispose = vi.fn(async () => {});
  const generate = vi.fn(async () => ({ path: "proxy", dispose }));
  const pool = createPreviewProxyPool(generate);
  const first = pool.acquire("source");
  const second = pool.acquire("source");
  expect(await first.ready).toMatchObject({ path: "proxy" });
  expect(await second.ready).toMatchObject({ path: "proxy" });
  expect(generate).toHaveBeenCalledOnce();
  await first.release();
  expect(dispose).not.toHaveBeenCalled();
  await second.release();
  expect(dispose).toHaveBeenCalledOnce();
});

it("cancels an unfinished proxy when its last consumer leaves", async () => {
  let signal!: AbortSignal;
  const pool = createPreviewProxyPool(async (_source, abortSignal) => {
    signal = abortSignal;
    await new Promise<void>((_, reject) => abortSignal.addEventListener("abort", () => reject(new DOMException("Cancelled", "AbortError")), { once: true }));
    return { path: "unreachable", dispose: async () => {} };
  });
  const lease = pool.acquire("source");
  const ready = lease.ready.catch(() => undefined);
  await lease.release();
  await ready;
  expect(signal.aborted).toBe(true);
});
