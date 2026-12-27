"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Check, RotateCcw } from "lucide-react";
import { Numeric, SegmentedControl } from "./ui/inspector";
import { useScopedI18n as useScopedI18nBase } from "./i18n";
import { useSourceDimensions } from "./hooks/use-source-dimensions";
import { useEditorState } from "./hooks/useEditorState";
import type { Element, SourceCrop } from "./types";

const useScopedI18n = useScopedI18nBase as (scope: string) => (key: string) => string;
const RATIOS = ["16:9", "9:16", "1:1"];
const FULL: SourceCrop = { x: 0, y: 0, width: 1, height: 1 };
const FIELDS = ["x", "y", "width", "height"] as const;

export function SourceCropControls({ element }: { element: Extract<Element, { type: "video" | "image" }> }) {
  const { state, dispatch } = useEditorState();
  const t = useScopedI18n("editor.timeline");
  const size = useSourceDimensions(element.src, element.type);
  const crop = element.sourceCrop ?? FULL;
  // A host may restore only the document on undo. Reconcile the ratio lock
  // with the restored pixels without locking a shape drawn in free mode.
  const [lockRequested, setLockRequested] = useState(() => !!state.cropAspect && state.cropAspect !== "free");
  const aspect =
    !element.sourceCrop || !lockRequested
      ? "free"
      : !size
        ? (state.cropAspect ?? "free")
        : (RATIOS.find((label) => {
            const [w, h] = label.split(":").map(Number);
            return Math.abs((crop.width * size.width) / (crop.height * size.height) - w / h) < 0.0001;
          }) ?? "free");
  useEffect(() => {
    if (size && state.cropEditingId === element.id && state.cropAspect !== aspect)
      dispatch({ type: "SET_CROP_ASPECT", aspect });
  }, [aspect, dispatch, element.id, size, state.cropAspect, state.cropEditingId]);
  const ratio = aspect === "free" ? null : crop.width / crop.height;
  // A locked resize must fit on both axes, including any left/top offsets.
  const limits = {
    x: 1 - crop.width,
    y: 1 - crop.height,
    width: Math.min(1 - crop.x, ratio ? (1 - crop.y) * ratio : 1),
    height: Math.min(1 - crop.y, ratio ? (1 - crop.x) / ratio : 1),
  };
  const changeField = (field: keyof SourceCrop, value: number) => {
    const resizing = field === "width" || field === "height";
    const number = Math.min(limits[field], Math.max(resizing ? 0.01 : 0, value / 100));
    const next = { ...crop, [field]: number };
    if (ratio && field === "width") next.height = Math.min(1 - crop.y, number / ratio);
    if (ratio && field === "height") next.width = Math.min(1 - crop.x, number * ratio);
    dispatch({ type: "SET_SOURCE_CROP", elementId: element.id, crop: next });
  };
  const changeAspect = (value: string) => {
    setLockRequested(value !== "free");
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
  if (state.cropEditingId !== element.id) {
    return (
      <div className="tve-buttons">
        <button type="button" onClick={() => dispatch({ type: "SET_CROP_EDITING", elementId: element.id })}>
          {t("sourceCrop")}
        </button>
      </div>
    );
  }
  const finish = () => dispatch({ type: "SET_CROP_EDITING", elementId: null });
  return (
    <>
      <div className="tve-block tve-crop-panel">
        <div className="tve-detail-head">
          <button className="tve-icon" type="button" title={t("returnPicture")} onClick={finish}>
            <ArrowLeft />
          </button>
          {t("sourceCrop")}
          <button
            className="tve-icon ml-auto"
            type="button"
            title={t("resetSourceCrop")}
            onClick={() => {
              dispatch({ type: "SET_CROP_ASPECT", aspect: "free" });
              dispatch({ type: "SET_SOURCE_CROP", elementId: element.id });
            }}
          >
            <RotateCcw />
          </button>
        </div>
        <fieldset disabled={!size} aria-label={t("sourceCropAspect")}>
          <SegmentedControl
            options={["free", ...RATIOS].map((value) => ({
              value,
              label: value === "free" ? t("sourceCropFree") : value,
            }))}
            value={aspect}
            onChange={changeAspect}
          />
        </fieldset>
        {size && (
          <dl className="tve-crop-size">
            <dt>{t("originalFrame")}</dt>
            <dd>
              {size.width} × {size.height} px
            </dd>
            <dt>{t("croppedFrame")}</dt>
            <dd>
              {Math.max(1, Math.round(size.width * crop.width))} ×{" "}
              {Math.max(1, Math.round(size.height * crop.height))} px
            </dd>
          </dl>
        )}
      </div>
      <div className="tve-block tve-crop-panel">
        <strong>{t("cropRegion")}</strong>
        {FIELDS.map((field) => {
          const key = { x: "sourceCropX", y: "sourceCropY", width: "sourceCropWidth", height: "sourceCropHeight" }[
            field
          ];
          const max = Math.floor(limits[field] * 10000 + 1e-8) / 100;
          return (
            <Numeric
              key={field}
              label={t(key)}
              min={field === "x" || field === "y" ? 0 : Math.min(1, max)}
              max={max}
              unit="%"
              step={0.01}
              disabled={max === 0}
              onChange={(value) => changeField(field, value)}
              value={Math.round(crop[field] * 10000) / 100}
            />
          );
        })}
        <p className="tve-detail-hint">{t("cropHint")}</p>
        <button type="button" className="tve-detail-apply" onClick={finish}>
          <Check size={15} />
          {t("finishCrop")}
        </button>
      </div>
    </>
  );
}
