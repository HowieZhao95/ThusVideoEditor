import { expect, it, vi } from "vitest";
import { exportCanvasContext } from "../src/lib/export-canvas-context";

it.each([
  ["mp4", "https:", "blob:https://example.test/local-clip", true],
  ["mp4", "app:", "media/clip.mp4", true],
  ["mp4", "https:", "https://example.test/clip.mp4", false],
  ["webm", "https:", "blob:https://example.test/local-clip", false],
] as const)("creates the correct %s export surface for %s %s", (format, protocol, source, cpu) => {
  const getContext = vi.fn();
  exportCanvasContext({ getContext } as unknown as HTMLCanvasElement, format, protocol, [{ type: "video", src: source }]);
  expect(getContext.mock.calls).toEqual([cpu ? ["2d", { willReadFrequently: true }] : ["2d"]]);
});
