"use client";

import { useVideoEditorI18n } from "./useVideoEditorI18n";
import { Parameter } from "./ui/parameter";
import { ColorInput } from "./ui/color-input";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useEditorState } from "./hooks/useEditorState";
import type { Element, SubtitleStyle } from "./types";

type TextElement = Extract<Element, { type: "text" }>;
function initialStyle(element: TextElement): SubtitleStyle {
  return {
    fontFamily: element.fontFamily,
    fontSize: element.fontSize,
    color: element.color,
    x: element.x,
    y: element.y,
    strokeColor: element.strokeColor ?? "#000000",
    strokeWidth: element.strokeWidth ?? 0,
    backgroundColor: element.backgroundColor ?? "transparent",
  };
}

// A global style is a draft until explicitly applied. The normal inspector
// edits only the selected line, even when a project-wide style is active.
function CaptionStyle({ element }: { element: TextElement }) {
  const {
    state: { config },
    dispatch,
  } = useEditorState();
  const t = useVideoEditorI18n();
  const [draft, setDraft] = useState<SubtitleStyle>(() => config.subtitleStyle ?? initialStyle(element));
  const [confirm, setConfirm] = useState(false);
  const form = useRef<HTMLFieldSetElement>(null);
  const preserveButton = useRef<HTMLButtonElement>(null);
  const overwriteButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const nextFocus = useRef<typeof cancelButton | null>(null);
  // Swapping the action buttons removes the focused node. Only redirect focus
  // for an explicit choice, never when typing in a field dismisses the prompt.
  useLayoutEffect(() => {
    nextFocus.current?.current?.focus({ preventScroll: true });
    nextFocus.current = null;
  }, [confirm]);
  useLayoutEffect(() => {
    const section = form.current?.closest<HTMLElement>(".tve-block");
    const inspector = section?.closest<HTMLElement>(".tve-inspector-body");
    if (section && inspector) {
      inspector.scrollTop += section.getBoundingClientRect().top - inspector.getBoundingClientRect().top;
    }
  }, []);
  const captions = config.elements.filter((e): e is TextElement => e.type === "text" && e.role === "subtitle");
  const overrides = captions.filter((c) => Object.keys(c.subtitleStyleOverride ?? {}).length).length;
  const locked = captions.some((c) => config.tracks?.some((track) => track.id === c.trackId && track.locked));
  useEffect(() => {
    if (config.subtitleStyle) setDraft(config.subtitleStyle);
    setConfirm(false);
  }, [config.subtitleStyle]);
  const edit = (next: Partial<SubtitleStyle>) => {
    setDraft({ ...draft, ...next });
    setConfirm(false);
  };
  const apply = (overwriteOverrides: boolean) => {
    if (overwriteOverrides) nextFocus.current = preserveButton;
    dispatch({ type: "SET_SUBTITLE_STYLE", style: draft, overwriteOverrides });
    setConfirm(false);
  };
  const cancelOverride = () => {
    nextFocus.current = overwriteButton;
    setConfirm(false);
  };
  const numbers = [
    ["fontSize", "size", 8, 200, 1],
    ["x", "horizontal", -config.width, config.width, 1],
    ["y", "vertical", -config.height, config.height, 1],
    ["strokeWidth", "outline", 0, 20, 0.5],
  ] as const;
  return (
    <fieldset ref={form} className="tve-caption-style" disabled={locked} aria-label={t("allCaptions")}>
      <p>{t("subtitleCount", { count: captions.length, overrides })}</p>
      {locked && <p>{t("lockedEdit")}</p>}
      <label className="tve-row">
        <span>{t("fontFamily")}</span>
        <select className="flex-1" value={draft.fontFamily} onChange={(e) => edit({ fontFamily: e.target.value })}>
          {Array.from(
            new Set([draft.fontFamily, element.fontFamily, "Inter", "Arial", "serif", "sans-serif", "monospace"])
          ).map((font) => (
            <option key={font}>{font}</option>
          ))}
        </select>
      </label>
      {numbers.map(([id, key, min, max, step]) => (
        <div className="tve-row" key={id}>
          <span>{t(key)}</span>
          <Parameter
            step={step}
            value={draft[id]}
            label={t("allCaptions") + " " + t(key)}
            min={min}
            max={max}
            unit="px"
            soft
            onChange={(v) => edit({ [id]: v })}
          />
        </div>
      ))}
      {(
        [
          ["color", "color"],
          ["strokeColor", "outlineColor"],
          ["backgroundColor", "subtitleBackground"],
        ] as const
      ).map(([id, key]) => (
        <div key={id} className="tve-row">
          <span>{t(key)}</span>
          <ColorInput
            label={t(key)}
            allowClear={id === "backgroundColor"}
            value={draft[id]}
            onChange={(v) => edit({ [id]: v })}
          />
        </div>
      ))}
      <div className="tve-caption-actions">
        {confirm && overrides > 0 ? (
          <div
            className="tve-buttons"
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              cancelOverride();
            }}
          >
            <button ref={cancelButton} type="button" onClick={cancelOverride}>
              {t("cancel")}
            </button>
            <button className="tve-warning" type="button" onClick={() => apply(true)}>
              {t("confirmOverride", { count: overrides })}
            </button>
          </div>
        ) : (
          <>
            <button ref={preserveButton} className="tve-primary" type="button" onClick={() => apply(false)}>
              {t("subtitleApplyPreserve")}
            </button>
            {overrides > 0 && (
              <button
                ref={overwriteButton}
                className="tve-link"
                type="button"
                onClick={() => {
                  nextFocus.current = cancelButton;
                  setConfirm(true);
                }}
              >
                {t("subtitleApplyOverwrite")}
              </button>
            )}
          </>
        )}
      </div>
    </fieldset>
  );
}
export function SubtitleStyleControls({ element }: { element: TextElement }) {
  const { dispatch } = useEditorState();
  const t = useVideoEditorI18n();
  const [global, showGlobal] = useState(false);
  const caption = element.role === "subtitle";
  return (
    <div className="tve-block">
      <div className="tve-buttons">
        <button
          type="button"
          onClick={() => {
            showGlobal(false);
            dispatch({
              type: "UPDATE_ELEMENT",
              elementId: element.id,
              patch: { role: caption ? undefined : "subtitle" },
            });
          }}
        >
          {t(caption ? "markTitle" : "markSubtitle")}
        </button>
        {caption && (
          <button type="button" aria-pressed={global} aria-expanded={global} onClick={() => showGlobal(!global)}>
            {t("allCaptions")}
          </button>
        )}
      </div>
      {caption && global && <CaptionStyle element={element} />}
    </div>
  );
}
