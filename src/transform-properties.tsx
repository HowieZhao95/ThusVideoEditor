"use client";
import { useState } from "react";
import {
  AlignHorizontalJustifyStart,
  AlignHorizontalJustifyCenter,
  AlignHorizontalJustifyEnd,
  AlignVerticalJustifyStart,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  ScanLine,
  ZoomIn,
  Diamond,
  Link2,
  Unlink2,
  Maximize,
  RotateCcw,
  ChevronRight,
} from "lucide-react";
import { useEditorState, useIsCanvasBacked, type OriginalRect } from "./hooks/useEditorState";
import { animatedRect, valueAtFrame } from "./lib/transform-keyframes";
import type { Element, KeyframeChannel } from "./types";
import { useVideoEditorI18n } from "./useVideoEditorI18n";
import { PropRow, Numeric, Section } from "./ui/inspector";

export function Transform({ items, update }: { items: Element[]; update: (patch: Partial<Element>) => void }) {
  const { state, dispatch } = useEditorState();
  const { config, currentFrame } = state;
  const canvas = useIsCanvasBacked();
  const { width: w, height: h } = config;
  const t = useVideoEditorI18n();
  const [linked, setLinked] = useState(true);
  const [expanded, expand] = useState(false);
  const [originals] = useState(
    () =>
      new Map(
        items.map((e) => [
          e.id,
          state._originalRects.get(e.id) ?? {
            x: e.x,
            y: e.y,
            width: e.width,
            height: e.height,
            opacity: e.opacity,
          },
        ])
      )
  );
  const views = items.map((e) => {
    const local = currentFrame - e.from;
    if (!e.keyframes || local < 0 || local >= e.duration) return e;
    return { ...e, ...animatedRect(e, local), opacity: valueAtFrame(e, "opacity", local) };
  });
  const multi = items.length > 1;
  const el = views[0],
    base = items[0];
  const media = el.type === "image" || el.type === "video";
  const original = (e: Element) => originals.get(e.id) ?? e;
  const scaleBase = (e: Element) => Math.max(1, e.type === "image" || e.type === "video" ? w : original(e).width);
  const zoom = (e: Element) => (e.width / scaleBase(e)) * 100;
  const apply = (make: (e: Element) => Partial<OriginalRect>) => {
    if (!multi) return update(make(el));
    dispatch({
      type: "UPDATE_TRANSFORMS",
      atFrame: currentFrame,
      changes: views.map((e) => ({ id: e.id, patch: make(e) })),
    });
  };
  const center = (e: Element) => ({ x: (w - e.width) / 2, y: (h - e.height) / 2 });
  const resized = (e: Element, width: number) => {
    const height = (width * e.height) / Math.max(1, e.width);
    return { width, height, x: e.x + (e.width - width) / 2, y: e.y + (e.height - height) / 2 };
  };
  const key = (channel: KeyframeChannel) => {
    if (multi || canvas) return null;
    const local = currentFrame - base.from;
    const active = base.keyframes?.[channel]?.some((k) => k.frame === local);
    return (
      <button
        type="button"
        className="tve-icon tve-diamond"
        aria-pressed={!!active}
        title={t(active ? "removeKeyframe" : "addKeyframe")}
        disabled={state.isPlaying || local < 0 || local >= base.duration}
        onClick={() =>
          dispatch({
            type: "EDIT_KEYFRAME",
            channel,
            elementId: base.id,
            atFrame: currentFrame,
            value: active ? undefined : valueAtFrame(base, channel, local),
          })
        }
      >
        <Diamond />
      </button>
    );
  };
  const aligns = [
    ["alignLeft", AlignHorizontalJustifyStart, () => ({ x: 0 })],
    ["centerHorizontal", AlignHorizontalJustifyCenter, (e: Element) => ({ x: center(e).x })],
    ["alignRight", AlignHorizontalJustifyEnd, (e: Element) => ({ x: w - e.width })],
    ["alignTop", AlignVerticalJustifyStart, () => ({ y: 0 })],
    ["centerVertical", AlignVerticalJustifyCenter, (e: Element) => ({ y: center(e).y })],
    ["alignBottom", AlignVerticalJustifyEnd, (e: Element) => ({ y: h - e.height })],
  ] as const;
  const mixed = (get: (e: Element) => number) => views.some((e) => Math.abs(get(e) - get(el)) > 0.0001);
  const diff = mixed((e) => e.width) || mixed((e) => e.height);
  return (
    <>
      <Section title={t("quickAdjust")}>
        <div className="tve-buttons">
          {media && !multi && (
            <button type="button" onClick={() => update({ x: 0, y: 0, width: w, height: h, objectFit: "cover" })}>
              <Maximize />
              {t("fillFrame")}
            </button>
          )}
          <button type="button" onClick={() => apply(center)}>
            <ScanLine />
            {t("centerBoth")}
          </button>
          <button type="button" onClick={() => apply((e) => resized(e, e.width * 1.2))}>
            <ZoomIn />
            {t("pushIn")}
          </button>
        </div>
      </Section>
      <Section
        title={t("transform")}
        action={
          <button
            type="button"
            className="tve-icon"
            title={t("resetWindow")}
            onClick={() =>
              apply((e) => {
                const { x, y, width, height, opacity } = original(e);
                return { x, y, width, height, opacity };
              })
            }
          >
            <RotateCcw />
          </button>
        }
      >
        <PropRow label={t("align")}>
          <div className="tve-align">
            {aligns.map(([label, Icon, make]) => (
              <button type="button" className="tve-icon" key={label} title={t(label)} onClick={() => apply(make)}>
                <Icon />
              </button>
            ))}
          </div>
        </PropRow>
        <Numeric
          label={t("zoomLabel")}
          min={1}
          max={300}
          soft
          unit="%"
          value={+zoom(el).toFixed(2)}
          mixed={mixed(zoom)}
          onChange={(v) => apply((e) => resized(e, (scaleBase(e) * v) / 100))}
          after={key("scale")}
        />
        {(["x", "y"] as const).map((axis) => (
          <Numeric
            key={axis}
            label={t(axis === "x" ? "horizontal" : "vertical")}
            min={axis === "x" ? -w : -h}
            max={axis === "x" ? w : h}
            soft
            unit="px"
            value={+el[axis].toFixed(2)}
            mixed={mixed((e) => e[axis])}
            onChange={(v) => apply(() => ({ [axis]: v }))}
            after={key(axis)}
          />
        ))}
        <Numeric
          label={t("opacity")}
          min={0}
          max={100}
          unit="%"
          value={+(el.opacity * 100).toFixed(2)}
          mixed={mixed((e) => e.opacity)}
          onChange={(v) => apply(() => ({ opacity: v / 100 }))}
          after={key("opacity")}
        />
        <div className="tve-section-head tve-dimensions">
          <button type="button" aria-expanded={expanded} onClick={() => expand(!expanded)}>
            <ChevronRight size={13} />
            {t("dimensions")}
            <span>{diff ? t("mixedValues") : Math.round(el.width) + " × " + Math.round(el.height) + " px"}</span>
          </button>
          <button
            type="button"
            className="tve-icon"
            title={t("linkRatio")}
            aria-pressed={linked}
            onClick={() => setLinked(!linked)}
          >
            {linked ? <Link2 /> : <Unlink2 />}
          </button>
        </div>
        {expanded &&
          (["width", "height"] as const).map((axis) => {
            const other = axis === "width" ? "height" : "width";
            return (
              <Numeric
                key={axis}
                label={t(axis)}
                min={1}
                max={config[axis] * 3}
                unit="px"
                soft
                value={+el[axis].toFixed(2)}
                mixed={mixed((e) => e[axis])}
                onChange={(v) =>
                  apply((e) => ({ [axis]: v, ...(linked ? { [other]: (v * e[other]) / Math.max(1, e[axis]) } : {}) }))
                }
              />
            );
          })}
      </Section>
    </>
  );
}
