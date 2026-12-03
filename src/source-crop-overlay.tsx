"use client";

import { useScopedI18n as useScopedI18nBase } from "./i18n";
import { useEffect, useRef, useState } from "react";
import { useSourceDimensions } from "./hooks/use-source-dimensions";
import { useEditorState } from "./hooks/useEditorState";
import type { Element, SourceCrop } from "./types";

const useScopedI18n = useScopedI18nBase as (
  scope: string
) => (key: string) => string;
const FULL: SourceCrop = { x: 0, y: 0, width: 1, height: 1 };
const MIN_CROP = 0.01;
const round = (value: number) => Math.round(value * 10_000) / 10_000;

type Side = "w" | "e" | "n" | "s";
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
  const t = useScopedI18n("editor.timeline");
  const size = useSourceDimensions(element.src, element.type);
  const [draft, setDraft] = useState<SourceCrop | null>(null);
  const dragCleanup = useRef<(() => void) | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => () => dragCleanup.current?.(), []);
  useEffect(() => {
    const video = videoRef.current;
    if (video && element.type === "video") {
      video.currentTime = Math.max(
        0,
        ((currentFrame - element.from) * element.playbackRate +
          element.trimStart) /
          state.config.fps
      );
    }
  }, [currentFrame, element, state.config.fps]);
  const crop = draft ?? element.sourceCrop ?? FULL;
  const ratio = size
    ? Math.min(element.width / size.width, element.height / size.height)
    : 1;
  const sourceWidth = size ? size.width * ratio : element.width;
  const sourceHeight = size ? size.height * ratio : element.height;
  const left =
    offsetX + (element.x + (element.width - sourceWidth) / 2) * scale;
  const top =
    offsetY + (element.y + (element.height - sourceHeight) / 2) * scale;
  const width = sourceWidth * scale;
  const height = sourceHeight * scale;
  const start = (event: React.MouseEvent, side: Side) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const origin = element.sourceCrop ?? FULL;
    const startX = event.clientX;
    const startY = event.clientY;
    let next = origin;
    const move = (moveEvent: MouseEvent) => {
      const dx = (moveEvent.clientX - startX) / width;
      const dy = (moveEvent.clientY - startY) / height;
      if (side === "w") {
        const x = Math.max(
          0,
          Math.min(origin.x + origin.width - MIN_CROP, origin.x + dx)
        );
        next = {
          ...origin,
          x: round(x),
          width: round(origin.x + origin.width - x),
        };
      }
      if (side === "e") {
        next = {
          ...origin,
          width: round(
            Math.max(MIN_CROP, Math.min(1 - origin.x, origin.width + dx))
          ),
        };
      }
      if (side === "n") {
        const y = Math.max(
          0,
          Math.min(origin.y + origin.height - MIN_CROP, origin.y + dy)
        );
        next = {
          ...origin,
          y: round(y),
          height: round(origin.y + origin.height - y),
        };
      }
      if (side === "s") {
        next = {
          ...origin,
          height: round(
            Math.max(MIN_CROP, Math.min(1 - origin.y, origin.height + dy))
          ),
        };
      }
      if (state.cropAspect && state.cropAspect !== "free") {
        const normalizedRatio = origin.width / origin.height;
        if (Number.isFinite(normalizedRatio) && normalizedRatio > 0) {
          if (side === "w" || side === "e") {
            const right = origin.x + origin.width;
            const maxWidth = Math.min(
              side === "w" ? right : 1 - origin.x,
              normalizedRatio
            );
            const constrainedWidth = Math.min(maxWidth, next.width);
            const constrainedHeight = constrainedWidth / normalizedRatio;
            next = {
              ...next,
              x: side === "w" ? right - constrainedWidth : origin.x,
              width: constrainedWidth,
              y: Math.max(
                0,
                Math.min(
                  1 - constrainedHeight,
                  origin.y + (origin.height - constrainedHeight) / 2
                )
              ),
              height: constrainedHeight,
            };
          } else {
            const bottom = origin.y + origin.height;
            const maxHeight = Math.min(
              side === "n" ? bottom : 1 - origin.y,
              1 / normalizedRatio
            );
            const constrainedHeight = Math.min(maxHeight, next.height);
            const constrainedWidth = constrainedHeight * normalizedRatio;
            next = {
              ...next,
              y: side === "n" ? bottom - constrainedHeight : origin.y,
              height: constrainedHeight,
              x: Math.max(
                0,
                Math.min(
                  1 - constrainedWidth,
                  origin.x + (origin.width - constrainedWidth) / 2
                )
              ),
              width: constrainedWidth,
            };
          }
        }
      }
      setDraft(next);
    };
    const up = () => {
      cleanup();
      setDraft(null);
      if (JSON.stringify(next) !== JSON.stringify(origin)) {
        dispatch({
          type: "SET_SOURCE_CROP",
          elementId: element.id,
          crop: next,
        });
      }
    };
    const cleanup = () => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
      dragCleanup.current = null;
    };
    dragCleanup.current?.();
    dragCleanup.current = cleanup;
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  };
  return (
    <div style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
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
          style={{
            position: "absolute",
            left: `${crop.x * 100}%`,
            top: `${crop.y * 100}%`,
            width: `${crop.width * 100}%`,
            height: `${crop.height * 100}%`,
            border: "2px solid currentColor",
            color: "var(--primary)",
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
              onMouseDown={(event) => start(event, side)}
              style={{
                position: "absolute",
                pointerEvents: "auto",
                width: 14,
                height: 14,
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
