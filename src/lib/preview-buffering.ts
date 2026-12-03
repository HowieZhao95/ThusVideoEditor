/** Keep independently playing media together while an active decoder waits for data. */
export function observePreviewBuffering(
  container: HTMLElement,
  onChange: (buffering: boolean) => void
) {
  const waiting = new Map<HTMLMediaElement, string>();
  const pausedMedia = new Map<HTMLMediaElement, string>();
  let waitStartedAt = 0;
  let playedBeforeWait = 0;
  const source = (media: HTMLMediaElement) => media.currentSrc || media.src;
  const active = (media: HTMLMediaElement) =>
    container.contains(media) && media.dataset.previewActive === "true" &&
    !media.ended && !media.error;

  const pauseMedia = (media: HTMLMediaElement) => {
    if (!media.paused && active(media)) {
      pausedMedia.set(media, source(media));
      media.pause();
    }
  };
  const onWaiting = (event: Event) => {
    const media = event.target;
    if (!(media instanceof HTMLMediaElement) || !active(media) ||
        (media.paused && !pausedMedia.has(media)) || media.readyState >= media.HAVE_FUTURE_DATA) return;
    const first = waiting.size === 0;
    waiting.set(media, source(media));
    if (!first) return;
    waitStartedAt = performance.now();
    // A ready decoder can otherwise run a display refresh ahead of the
    // transport. Resume the picture and the independent sound together.
    container.querySelectorAll<HTMLMediaElement>("video,audio").forEach(pauseMedia);
    onChange(true);
  };
  const onPlay = (event: Event) => {
    if (waiting.size && event.target instanceof HTMLMediaElement) pauseMedia(event.target);
  };
  container.addEventListener("waiting", onWaiting, true);
  container.addEventListener("play", onPlay, true);

  return {
    playedMilliseconds(previous: number, now: number) {
      if (!waiting.size) return Math.max(0, now - previous);
      // A decoder can stop between display refreshes. Preserve that played
      // fraction, otherwise repeated short waits move later sound cues.
      playedBeforeWait += Math.max(0, Math.min(now, waitStartedAt) - previous);
      for (const [media, src] of waiting) {
        if (!active(media) || source(media) !== src ||
            (!media.seeking && media.readyState >= media.HAVE_FUTURE_DATA)) {
          waiting.delete(media);
        }
      }
      if (waiting.size) return 0;
      onChange(false);
      for (const [media, src] of pausedMedia) {
        if (media.paused && active(media) && source(media) === src) {
          void media.play().catch(() => {});
        }
      }
      pausedMedia.clear();
      const elapsed = playedBeforeWait;
      playedBeforeWait = 0;
      return elapsed;
    },
    dispose() {
      container.removeEventListener("waiting", onWaiting, true);
      container.removeEventListener("play", onPlay, true);
      if (waiting.size) onChange(false);
      waiting.clear();
      pausedMedia.clear();
    },
  };
}
