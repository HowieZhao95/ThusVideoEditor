"use client";

import { useScopedI18n as useScopedI18nBase } from "./i18n";
import { useState } from "react";
import { useSourceDimensions } from "./hooks/use-source-dimensions";
import { useEditorState } from "./hooks/useEditorState";
import type { Element, SourceCrop } from "./types";

const useScopedI18n = useScopedI18nBase as (
  scope: string
) => (key: string) => string;
const FULL: SourceCrop = { x: 0, y: 0, width: 1, height: 1 };
const FIELDS = ["x", "y", "width", "height"] as const;

export function SourceCropControls({
  element,
}: {
  element: Extract<Element, { type: "video" | "image" }>;
}) {
  const { state, dispatch } = useEditorState();
  const t = useScopedI18n("editor.timeline");
  const size = useSourceDimensions(element.src, element.type);
  const [aspect, setAspect] = useState("free");
  const crop = element.sourceCrop ?? FULL;
  const changeField = (field: (typeof FIELDS)[number], value: number) => {
    if (!Number.isFinite(value)) {
      return;
    }
    const number = Math.max(0, Math.min(1, value / 100));
    const next = { ...crop, [field]: number };
    if (field === "x") {
      next.x = Math.min(number, 1 - next.width);
    }
    if (field === "y") {
      next.y = Math.min(number, 1 - next.height);
    }
    if (field === "width") {
      const ratio = aspect === "free" ? null : crop.width / crop.height;
      next.width = Math.max(
        0.01,
        Math.min(number, 1 - next.x, ratio ? (1 - next.y) * ratio : 1)
      );
      if (ratio) {
        next.height = next.width / ratio;
      }
    }
    if (field === "height") {
      const ratio = aspect === "free" ? null : crop.width / crop.height;
      next.height = Math.max(
        0.01,
        Math.min(number, 1 - next.y, ratio ? (1 - next.x) / ratio : 1)
      );
      if (ratio) {
        next.width = next.height * ratio;
      }
    }
    dispatch({ type: "SET_SOURCE_CROP", elementId: element.id, crop: next });
  };
  const changeAspect = (value: string) => {
    setAspect(value);
    dispatch({ type: "SET_CROP_ASPECT", aspect: value });
    if (value === "free" || !size) {
      return;
    }
    const [w, h] = value.split(":").map(Number);
    const ratio = (w / h) * (size.height / size.width);
    const width = Math.min(1, ratio);
    const height = Math.min(1, 1 / ratio);
    dispatch({
      type: "SET_SOURCE_CROP",
      elementId: element.id,
      crop: { x: (1 - width) / 2, y: (1 - height) / 2, width, height },
    });
  };
  return (
    <div className="space-y-2 px-3 py-2">
      <button
        aria-pressed={state.cropEditingId === element.id}
        className="rounded border border-border px-2 py-1 text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-primary aria-pressed:text-primary-foreground"
        onClick={() =>
          dispatch({
            type: "SET_CROP_EDITING",
            elementId: state.cropEditingId === element.id ? null : element.id,
          })
        }
        type="button"
      >
        {t("sourceCrop")}
      </button>
      <select
        aria-label={t("sourceCropAspect")}
        className="rounded border border-border bg-background text-xs"
        disabled={!size}
        onChange={(event) => changeAspect(event.target.value)}
        value={aspect}
      >
        <option value="free">{t("sourceCropFree")}</option>
        <option value="1:1">1:1</option>
        <option value="16:9">16:9</option>
        <option value="9:16">9:16</option>
      </select>
      <div className="grid grid-cols-2 gap-1">
        {FIELDS.map((field) => {
          const key = {
            x: "sourceCropX",
            y: "sourceCropY",
            width: "sourceCropWidth",
            height: "sourceCropHeight",
          }[field];
          return (
            <label className="text-muted-foreground text-xs" key={field}>
              {t(key)}{" "}
              <input
                aria-label={t(key)}
                className="w-16 rounded border border-border bg-background px-1 text-foreground"
                max={100}
                min={0}
                onChange={(event) =>
                  changeField(field, Number(event.target.value))
                }
                step={1}
                type="number"
                value={Math.round(crop[field] * 10_000) / 100}
              />
            </label>
          );
        })}
      </div>
      <button
        className="rounded border border-border px-2 py-1 text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => {
          setAspect("free");
          dispatch({ type: "SET_CROP_ASPECT", aspect: "free" });
          dispatch({ type: "SET_SOURCE_CROP", elementId: element.id });
        }}
        type="button"
      >
        {t("resetSourceCrop")}
      </button>
    </div>
  );
}
