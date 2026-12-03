"use client";

import { useScopedI18n as useScopedI18nBase } from "./i18n";
import { useEffect, useState } from "react";
import { useEditorState } from "./hooks/useEditorState";
import type { Element, SubtitleStyle } from "./types";

const useScopedI18n = useScopedI18nBase as (
  scope: string
) => (key: string) => string;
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
export function SubtitleStyleControls({ element }: { element: TextElement }) {
  const { state, dispatch } = useEditorState();
  const t = useScopedI18n("editor");
  const [draft, setDraft] = useState<SubtitleStyle>(
    () => state.config.subtitleStyle ?? initialStyle(element)
  );
  useEffect(
    () => setDraft(state.config.subtitleStyle ?? initialStyle(element)),
    [element.id, state.config.subtitleStyle, element]
  );
  const fields = [
    ["fontFamily", "timeline.subtitleFontFamily", "text"],
    ["fontSize", "timeline.subtitleFontSize", "number"],
    ["color", "timeline.subtitleColor", "text"],
    ["x", "timeline.subtitleX", "number"],
    ["y", "timeline.subtitleY", "number"],
    ["strokeColor", "timeline.subtitleStrokeColor", "text"],
    ["strokeWidth", "timeline.subtitleStrokeWidth", "number"],
    ["backgroundColor", "timeline.subtitleBackgroundColor", "text"],
  ] as const;
  return (
    <section className="space-y-2 px-3 py-2 text-xs">
      <button
        className="rounded border border-border px-2 py-1 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() =>
          dispatch({
            type: "UPDATE_ELEMENT",
            elementId: element.id,
            patch: {
              role: element.role === "subtitle" ? undefined : "subtitle",
            },
          })
        }
        type="button"
      >
        {t(
          element.role === "subtitle"
            ? "timeline.markTitle"
            : "timeline.markSubtitle"
        )}
      </button>
      {element.role === "subtitle" && (
        <>
          <div className="grid grid-cols-2 gap-1">
            {(
              [
                ["fontFamily", "timeline.subtitleLineFont", "text"],
                ["strokeColor", "timeline.subtitleLineStrokeColor", "text"],
                ["strokeWidth", "timeline.subtitleLineStrokeWidth", "number"],
                ["backgroundColor", "timeline.subtitleLineBackground", "text"],
              ] as const
            ).map(([key, label, type]) => (
              <label className="text-muted-foreground" key={key}>
                {t(label)}
                <input
                  aria-label={t(label)}
                  className="w-full rounded border border-border bg-background px-1 text-foreground"
                  onChange={(event) =>
                    dispatch({
                      type: "UPDATE_ELEMENT",
                      elementId: element.id,
                      patch: {
                        [key]:
                          type === "number"
                            ? Number(event.target.value)
                            : event.target.value,
                      },
                    })
                  }
                  type={type}
                  value={element[key] ?? (type === "number" ? 0 : "")}
                />
              </label>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-1">
            {fields.map(([key, label, type]) => (
              <label className="text-muted-foreground" key={key}>
                {t(label)}
                <input
                  aria-label={t(label)}
                  className="w-full rounded border border-border bg-background px-1 text-foreground"
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      [key]:
                        type === "number"
                          ? Number(event.target.value)
                          : event.target.value,
                    })
                  }
                  type={type}
                  value={draft[key]}
                />
              </label>
            ))}
          </div>
          <button
            className="rounded border border-border px-2 py-1 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() =>
              dispatch({
                type: "SET_SUBTITLE_STYLE",
                style: draft,
                overwriteOverrides: false,
              })
            }
            type="button"
          >
            {t("timeline.subtitleApplyPreserve")}
          </button>
          <button
            className="rounded border border-border px-2 py-1 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() =>
              dispatch({
                type: "SET_SUBTITLE_STYLE",
                style: draft,
                overwriteOverrides: true,
              })
            }
            type="button"
          >
            {t("timeline.subtitleApplyOverwrite")}
          </button>
        </>
      )}
    </section>
  );
}
