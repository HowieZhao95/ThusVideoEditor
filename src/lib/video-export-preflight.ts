import { calculateTotalFrames, type VideoStudioConfig } from "../types";
import { getVideoElementPresentation } from "./video-element-presentation";

export function visibleHtmlLayers(
  config: VideoStudioConfig,
  outputFps = config.fps
): string[] {
  const names: string[] = [];
  for (const element of config.elements) {
    if (
      element.type !== "html" ||
      (element.opacity === 0 &&
        !element.keyframes?.opacity?.some((key) => key.value > 0))
    )
      continue;
    const group = config.groups?.find((g) => g.childIds.includes(element.id));
    const start = Math.max(element.from, group?.from ?? 0);
    const end = Math.min(
      calculateTotalFrames(config),
      group ? group.from + group.duration : Infinity,
      getVideoElementPresentation(element, start, config.fps, config).endFrame
    );
    for (
      let i = Math.ceil((start * outputFps) / config.fps);
      Math.floor((i * config.fps) / outputFps) < end;
      i++
    ) {
      const frame = Math.floor((i * config.fps) / outputFps);
      const state = getVideoElementPresentation(
        element,
        frame,
        config.fps,
        config
      );
      if (state.visible && state.opacity > 0) {
        names.push(element.name);
        break;
      }
    }
  }
  return names;
}
