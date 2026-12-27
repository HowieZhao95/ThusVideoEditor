"use client";

import { useScopedI18n as useScopedI18nBase } from "./i18n";
import { useContext, useEffect, useRef, useState } from "react";
import { GestureContext } from "./ui/gesture";
import { useSourceDimensions } from "./hooks/use-source-dimensions";
import { useEditorState } from "./hooks/useEditorState";
import type { Element, SourceCrop } from "./types";

const useScopedI18n = useScopedI18nBase as (scope: string) => (key: string) => string;
const FULL: SourceCrop = { x: 0, y: 0, width: 1, height: 1 };
const MIN_CROP = 0.01;
const round = (value: number) => Math.round(value * 10_000) / 10_000;

type Side = "w" | "e" | "n" | "s" | "move";
export function SourceCropOverlay({
  element,
  scale,
  offsetX,
  offsetY,
  currentFrame,
}: {
  element: Extract<Element, { type: "video" | "image" }>;
  scale: number;
  offsetX: number;
  offsetY: number;
  currentFrame: number;
}) {
  const { state, dispatch } = useEditorState();
  const gesture = useContext(GestureContext);
  const owner = useRef(Symbol("crop")).current;
  const t = useScopedI18n("editor.timeline");
  const size = useSourceDimensions(element.src, element.type);
  const [draft, setDraft] = useState<SourceCrop | null>(null);
  const dragCleanup = useRef<(() => void) | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(
    () => () => {
      dragCleanup.current?.();
      gesture?.end(owner, false);
    },
    [gesture, owner, element.id]
  );
  useEffect(() => {
    const video = videoRef.current;
    if (video && element.type === "video") {
      video.currentTime = Math.max(
        0,
        ((currentFrame - element.from) * element.playbackRate + element.trimStart) / state.config.fps
      );
    }
  }, [
    currentFrame,
    element.from,
    element.type,
    element.src,
    element.type === "video" ? element.playbackRate : null,
    element.type === "video" ? element.trimStart : null,
    state.config.fps,
  ]);
  const crop = draft ?? element.sourceCrop ?? FULL;
  // The crop is relative to the original media. Fit it independently of
  // the clip's transform, leaving enough space for all four handles.
  const frameWidth = state.config.width * scale;
  const frameHeight = state.config.height * scale;
  const ratio = size
    ? Math.min(Math.max(1, frameWidth - 18) / size.width, Math.max(1, frameHeight - 18) / size.height)
    : 1;
  const width = size ? size.width * ratio : frameWidth;
  const height = size ? size.height * ratio : frameHeight;
  const left = offsetX + (frameWidth - width) / 2;
  const top = offsetY + (frameHeight - height) / 2;
  const start = (event: React.PointerEvent, side: Side) => {
    if (event.button !== 0 || !event.isPrimary) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const origin = element.sourceCrop ?? FULL;
    const startX = event.clientX;
    const startY = event.clientY;
    let next = origin;
    const write = () => dispatch({ type: "SET_SOURCE_CROP", elementId: element.id, crop: next });
    const move = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== event.pointerId) return;
      const dx = (moveEvent.clientX - startX) / width;
      const dy = (moveEvent.clientY - startY) / height;
      if (side === "move") {
        next = {
          ...origin,
          x: Math.max(0, Math.min(1 - origin.width, round(origin.x + dx))),
          y: Math.max(0, Math.min(1 - origin.height, round(origin.y + dy))),
        };
      }
      if (side === "w") {
        const x = Math.max(0, Math.min(origin.x + origin.width - MIN_CROP, origin.x + dx));
        next = {
          ...origin,
          x: round(x),
          width: round(origin.x + origin.width - x),
        };
      }
      if (side === "e") {
        next = {
          ...origin,
          width: round(Math.max(MIN_CROP, Math.min(1 - origin.x, origin.width + dx))),
        };
      }
      if (side === "n") {
        const y = Math.max(0, Math.min(origin.y + origin.height - MIN_CROP, origin.y + dy));
        next = {
          ...origin,
          y: round(y),
          height: round(origin.y + origin.height - y),
        };
      }
      if (side === "s") {
        next = {
          ...origin,
          height: round(Math.max(MIN_CROP, Math.min(1 - origin.y, origin.height + dy))),
        };
      }
      if (side !== "move" && state.cropAspect && state.cropAspect !== "free") {
        const normalizedRatio = origin.width / origin.height;
        if (Number.isFinite(normalizedRatio) && normalizedRatio > 0) {
          if (side === "w" || side === "e") {
            const right = origin.x + origin.width;
            const maxWidth = Math.min(side === "w" ? right : 1 - origin.x, normalizedRatio);
            const constrainedWidth = Math.min(maxWidth, next.width);
            const constrainedHeight = constrainedWidth / normalizedRatio;
            next = {
              ...next,
              x: side === "w" ? right - constrainedWidth : origin.x,
              width: constrainedWidth,
              y: Math.max(0, Math.min(1 - constrainedHeight, origin.y + (origin.height - constrainedHeight) / 2)),
              height: constrainedHeight,
            };
          } else {
            const bottom = origin.y + origin.height;
            const maxHeight = Math.min(side === "n" ? bottom : 1 - origin.y, 1 / normalizedRatio);
            const constrainedHeight = Math.min(maxHeight, next.height);
            const constrainedWidth = constrainedHeight * normalizedRatio;
            next = {
              ...next,
              y: side === "n" ? bottom - constrainedHeight : origin.y,
              height: constrainedHeight,
              x: Math.max(0, Math.min(1 - constrainedWidth, origin.x + (origin.width - constrainedWidth) / 2)),
              width: constrainedWidth,
            };
          }
        }
      }
      next.width = Math.min(1 - next.x, next.width);
      next.height = Math.min(1 - next.y, next.height);
      if (gesture) gesture.preview(owner, write);
      else setDraft(next);
    };
    const finish = (accept: boolean) => {
      cleanup();
      setDraft(null);
      const changed = accept && JSON.stringify(next) !== JSON.stringify(origin);
      if (gesture) gesture.end(owner, changed);
      else if (changed) write();
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId === event.pointerId) finish(true);
    };
    const cancel = () => finish(false);
    const keyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        cancel();
      }
    };
    const cleanup = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", cancel);
      document.removeEventListener("keydown", keyDown, true);
      window.removeEventListener("blur", cancel);
      dragCleanup.current = null;
    };
    dragCleanup.current?.();
    dragCleanup.current = cleanup;
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", cancel);
    document.addEventListener("keydown", keyDown, true);
    window.addEventListener("blur", cancel);
  };
  return (
    <div style={{ position: "absolute", inset: 0, background: "#101113", pointerEvents: "none" }}>
      <div
        style={{
          position: "absolute",
          left,
          top,
          width,
          height,
          background: "#000",
          pointerEvents: "none",
        }}
      >
        {element.type === "image" ? (
          <img
            alt=""
            src={element.src}
            style={{
              width: "100%",
              height: "100%",
              maxWidth: "none",
              objectFit: "contain",
            }}
          />
        ) : (
          <video
            muted
            playsInline
            preload="auto"
            ref={videoRef}
            src={element.src}
            style={{
              width: "100%",
              height: "100%",
              maxWidth: "none",
              objectFit: "contain",
            }}
          />
        )}
        <div
          className="tve-crop-box"
          onPointerDown={(event) => start(event, "move")}
          style={{
            position: "absolute",
            left: `${crop.x * 100}%`,
            top: `${crop.y * 100}%`,
            width: `${crop.width * 100}%`,
            height: `${crop.height * 100}%`,
            border: "1.5px solid currentColor",
            pointerEvents: "auto",
            cursor: "move",
            touchAction: "none",
            color: "#c1aeff",
            boxShadow: "0 0 0 9999px rgba(0,0,0,.45)",
          }}
        >
          {(["w", "e", "n", "s"] as const).map((side) => (
            <button
              aria-label={t(
                side === "w"
                  ? "sourceCropX"
                  : side === "e"
                    ? "sourceCropWidth"
                    : side === "n"
                      ? "sourceCropY"
                      : "sourceCropHeight"
              )}
              data-source-crop-handle={side}
              key={side}
              onPointerDown={(event) => start(event, side)}
              style={{
                position: "absolute",
                pointerEvents: "auto",
                cursor: side === "w" || side === "e" ? "ew-resize" : "ns-resize",
                touchAction: "none",
                width: 12,
                height: 12,
                transform: side === "w" || side === "e" ? "translateY(-50%)" : "translateX(-50%)",
                borderRadius: 2,
                background: "currentColor",
                ...(side === "w"
                  ? { left: -7, top: "50%" }
                  : side === "e"
                    ? { right: -7, top: "50%" }
                    : side === "n"
                      ? { top: -7, left: "50%" }
                      : { bottom: -7, left: "50%" }),
              }}
              type="button"
            />
          ))}
        </div>
      </div>
    </div>
  );
}
