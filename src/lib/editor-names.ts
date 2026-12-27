import type { Element, VideoStudioConfig } from "../types";

export function uniqueName(base: string, names: Iterable<string>) {
  const inUse = new Set(names);
  if (!inUse.has(base)) return base;
  let n = 2;
  while (inUse.has(base + " " + String(n).padStart(2, "0"))) n++;
  return base + " " + String(n).padStart(2, "0");
}

function splitLabelText(base: string, index: number) {
  return /\(\d+\)$/.test(base) ? `${base} · ${String(index).padStart(2, "0")}` : `${base} (${index})`;
}

/** Reserve each new name as the group and its children are split together. */
export function makeSplitNamer(config: VideoStudioConfig) {
  const clips = [...config.elements, ...(config.audioTracks ?? []), ...(config.groups ?? [])];
  const originals = new Map(clips.map(({ id, name }) => [id, name]));
  const taken = new Set(clips.map(({ name }) => name));
  return ({ id, name, splitLabel }: Pick<Element, "id" | "name" | "splitLabel">) => {
    let base = name;
    let index = 2;
    if (splitLabel) {
      // A rename wins, including a custom name ending in parentheses.
      if (name === splitLabelText(splitLabel.base, splitLabel.index)) {
        base = splitLabel.base;
        index = splitLabel.index + 1;
      }
    } else {
      // Older projects have no label metadata. Only unwrap a verified split lineage.
      while (base.endsWith(" (2)")) {
        const parent = id.replace(/-split-\d+$/, "");
        if (parent === id || originals.get(parent) !== base.slice(0, -4)) break;
        id = parent;
        base = base.slice(0, -4);
      }
    }
    while (taken.has(splitLabelText(base, index))) index++;
    const label = splitLabelText(base, index);
    taken.add(label);
    return { name: label, splitLabel: { base, index } };
  };
}

export function sourceName(src: string) {
  const part = src.includes("#")
    ? src.split("#").at(-1)
    : src.startsWith("blob:")
      ? ""
      : src.split("?")[0].split("/").at(-1);
  if (!part || /^[\da-f-]{36}\./i.test(part)) return "";
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export function layerName(el: Element, fallback: string) {
  if (el.type === "text") return el.content.trim().split(/\r?\n/)[0].slice(0, 60) || fallback;
  if (el.type === "image" || el.type === "video") return sourceName(el.src) || fallback;
  return fallback;
}

export function projectName(config: VideoStudioConfig, fallback: string) {
  if (config.name?.trim()) return config.name.trim();
  const title = config.elements.reduce<Element | undefined>(
    (first, e) => (e.type === "text" && !e.role && e.content.trim() && (!first || e.from < first.from) ? e : first),
    undefined
  );
  if (title) return layerName(title, fallback);
  const media = config.elements.find((e) => e.type === "image" || e.type === "video") ?? config.audioTracks?.[0];
  return media?.name.trim().replace(/\.[a-z0-9]{1,8}$/i, "") || fallback;
}

export function exportName(name: string, extension: string) {
  return (
    (name
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
      .trim()
      .replace(/[ .]+$/, "")
      .slice(0, 120) || "video") +
    "." +
    extension
  );
}
