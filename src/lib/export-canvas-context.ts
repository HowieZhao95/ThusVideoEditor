/** AVC can stop releasing GPU-backed frames when Chromium draws locally decoded video.
 * Only the detached export canvas needs a CPU-readable surface. */
export function exportCanvasContext(
  canvas: HTMLCanvasElement,
  format: "mp4" | "webm" | "wav",
  protocol: string,
  clips: readonly { type: string; src?: string }[],
) {
  const localVideo = clips.some(clip => clip.type === "video" && clip.src?.startsWith("blob:"));
  return format === "mp4" && (protocol === "app:" || localVideo)
    ? canvas.getContext("2d", { willReadFrequently: true })
    : canvas.getContext("2d");
}
