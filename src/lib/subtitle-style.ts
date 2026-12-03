import type { Element, SubtitleStyle } from "../types";

/** Render-time projection; ordinary titles and saved line overrides stay intact. */
export function resolveSubtitleElement(
  element: Element,
  style: SubtitleStyle | undefined
): Element {
  if (element.type !== "text" || element.role !== "subtitle" || !style) {
    return element;
  }
  return { ...element, ...style, ...element.subtitleStyleOverride };
}

const STYLE_KEYS = [
  "fontFamily",
  "fontSize",
  "color",
  "x",
  "y",
  "strokeColor",
  "strokeWidth",
  "backgroundColor",
] as const;

/** Preserve explicit line edits before or after a global style is applied. */
export function applySubtitleElementPatch(
  element: Element,
  patch: Partial<Element>
): Element {
  const updated = { ...element, ...patch } as Element;
  if (
    element.type !== "text" ||
    element.role !== "subtitle" ||
    updated.type !== "text"
  ) {
    return updated;
  }
  const values = Object.fromEntries(
    STYLE_KEYS.filter((key) => key in patch).map((key) => [
      key,
      (patch as Record<string, unknown>)[key],
    ])
  ) as Partial<SubtitleStyle>;
  if (!Object.keys(values).length) {
    return updated;
  }
  return {
    ...updated,
    subtitleStyleOverride: { ...element.subtitleStyleOverride, ...values },
  };
}
