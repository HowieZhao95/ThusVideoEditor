"use client";

import { useScopedI18n as useScopedI18nBase } from "./i18n";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { POPUP_CONTROL_CLASS, POPUP_SURFACE_CLASS, POPUP_SURFACE_ROUNDED_CLASS } from "./ui/popup-theme";
import { useEditorState } from "./hooks/useEditorState";
import type { Element, Transition } from "./types";
import { EditingPreview } from "./transition-preview";

const useScopedI18n = useScopedI18nBase as (
  scope: string
) => (key: string) => string;
const DEFAULT_TRANSITION_FRAMES = 15;
const PANEL_MARGIN = 8;
const PANEL_WIDTH = 264;
const PANEL_GAP = 6;
const CONTROL = `mt-1 h-8 w-full rounded-md px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring ${POPUP_CONTROL_CLASS}`;

const OPTIONS = [
  ["none", "timeline.transitionNone"],
  ["fade", "timeline.transitionFade"],
  ["dipToBlack", "timeline.transitionBlack"],
  ["dipToWhite", "timeline.transitionWhite"],
  ["slide", "timeline.transitionSlide"],
  ["wipe", "timeline.transitionWipe"],
  ["iris", "timeline.transitionIris"],
  ["irisClose", "timeline.transitionIrisClose"],
  ["clockWipe", "timeline.transitionClockWipe"],
  ["flip", "timeline.transitionFlip"],
  ["defocus", "timeline.transitionDefocus"],
  ["zoomIn", "timeline.transitionZoomIn"],
  ["zoomOut", "timeline.transitionZoomOut"],
  ["spin", "timeline.transitionSpin"],
  ["whip", "timeline.transitionWhip"],
  ["waterRipple", "timeline.transitionWaterRipple"],
  ["rgbGlitch", "timeline.transitionGlitch"],
  ["lightLeak", "timeline.transitionLightLeak"],
  ["pageTurn", "timeline.transitionPageTurn"],
  ["paperTear", "timeline.transitionPaperTear"],
  ["inkSpread", "timeline.transitionInkSpread"],
  ["occlusion", "timeline.transitionOcclusion"],
] as const;
const DIRECTIONS = [
  "from-left",
  "from-right",
  "from-top",
  "from-bottom",
] as const;
const DIRECTION_LABELS = {
  "from-left": "timeline.animationLeft",
  "from-right": "timeline.animationRight",
  "from-top": "timeline.animationUp",
  "from-bottom": "timeline.animationDown",
} as const;

export function TimelineTransitionMenu({
  before,
  after,
  top,
  zoom,
  locked,
}: {
  before: Element;
  after: Element;
  top: number;
  zoom: number;
  locked: boolean;
}) {
  const { dispatch, state } = useEditorState();
  const t = useScopedI18n("editor");
  const [anchor, setAnchor] = useState<React.CSSProperties | null>(
    null
  );
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!anchor) {
      return;
    }
    panelRef.current?.querySelector("select")?.focus({ preventScroll: true });
    const dismiss = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        !(
          buttonRef.current?.contains(target) ||
          panelRef.current?.contains(target)
        )
      ) {
        setAnchor(null);
      }
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAnchor(null);
        buttonRef.current?.focus();
      }
    };
    window.addEventListener("mousedown", dismiss);
    window.addEventListener("keydown", keydown);
    return () => {
      window.removeEventListener("mousedown", dismiss);
      window.removeEventListener("keydown", keydown);
    };
  }, [anchor]);
  const maximum = Math.max(
    0,
    Math.min(before.duration - 1, after.duration - 1)
  );
  const transition = after.transition;
  const effectiveDuration = transition ? Math.min(maximum, transition.duration) : 0;
  const update = (patch: Partial<Transition>) => {
    const base: Transition =
      transition && transition.type !== "none"
        ? transition
        : {
            type: "fade",
            duration: Math.min(DEFAULT_TRANSITION_FRAMES, maximum),
            direction: "from-left",
            timing: "linear",
          };
    const next = { ...base, ...patch };
    if (next.holdDuration !== undefined) {
      next.holdDuration = Math.min(next.holdDuration, next.duration);
    }
    dispatch({
      type: "UPDATE_ELEMENT",
      elementId: after.id,
      patch: { transition: next },
    });
  };
  return (
    <div className="absolute z-20" style={{ left: after.from * zoom, top }}>
      <button
        aria-expanded={Boolean(anchor)}
        aria-haspopup="dialog"
        aria-label={`${t("timeline.transitionAtCut")} ${before.name} → ${after.name}`}
        className="-translate-x-1/2 rounded border border-border bg-background px-1 text-primary hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30"
        disabled={locked || maximum < 1}
        onClick={(event) => {
          if (anchor) {
            setAnchor(null);
            return;
          }
          const rect = event.currentTarget.getBoundingClientRect();
          const width = Math.min(PANEL_WIDTH, window.innerWidth - 2 * PANEL_MARGIN);
          const spaceAbove = rect.top - PANEL_GAP - PANEL_MARGIN;
          const spaceBelow = window.innerHeight - rect.bottom - PANEL_GAP - PANEL_MARGIN;
          setAnchor({
            width,
            left: Math.max(PANEL_MARGIN, Math.min(rect.left, window.innerWidth - width - PANEL_MARGIN)),
            maxHeight: Math.max(spaceAbove, spaceBelow),
            ...(spaceAbove >= spaceBelow ? { bottom: window.innerHeight - rect.top + PANEL_GAP } : { top: rect.bottom + PANEL_GAP }),
          });
        }}
        onMouseDown={(event) => event.stopPropagation()}
        ref={buttonRef}
        type="button"
      >
        ◆
      </button>
      {anchor &&
        createPortal(
          // biome-ignore lint/a11y/noNoninteractiveElementInteractions: Prevent a portal click from scrubbing the underlying timeline.
          <div
            aria-label={t("timeline.transitionAtCut")}
            className={`fixed z-[9999] space-y-2.5 overflow-y-auto p-3 text-foreground text-xs [&_label]:block ${POPUP_SURFACE_CLASS} ${POPUP_SURFACE_ROUNDED_CLASS}`}
            onMouseDown={(event) => event.stopPropagation()}
            ref={panelRef}
            role="dialog"
            style={anchor}
          >
            <EditingPreview fps={state.config.fps} demo={{ kind: "transition", transition }} />
            <label>
              {t("timeline.transitionType")}
              <select
                aria-label={t("timeline.transitionType")}
                className={CONTROL}
                onChange={(event) => {
                  const type = event.target.value as Transition["type"];
                  if (type === "none") {
                    dispatch({
                      type: "UPDATE_ELEMENT",
                      elementId: after.id,
                      patch: { transition: undefined },
                    });
                  } else {
                    update({ type });
                  }
                }}
                value={transition?.type ?? "none"}
              >
                {OPTIONS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {t(label)}
                  </option>
                ))}
              </select>
            </label>
            {transition && transition.type !== "none" && (
              <>
                <label>
                  {t("timeline.transitionDuration")}
                  <input
                    aria-label={t("timeline.transitionDuration")}
                    className={CONTROL}
                    max={maximum}
                    min={1}
                    onChange={(event) =>
                      update({
                        duration: Math.max(
                          1,
                          Math.min(maximum, Number(event.target.value))
                        ),
                      })
                    }
                    type="number"
                    value={effectiveDuration}
                  />
                </label>
                <label>
                  {t("timeline.transitionTiming")}
                  <select
                    aria-label={t("timeline.transitionTiming")}
                    className={CONTROL}
                    onChange={(event) =>
                      update({
                        timing: event.target.value as Transition["timing"],
                      })
                    }
                    value={transition.timing ?? "linear"}
                  >
                    <option value="linear">{t("timeline.easingLinear")}</option>
                    <option value="spring">{t("timeline.easingSpring")}</option>
                  </select>
                </label>
                {(transition.type === "dipToBlack" ||
                  transition.type === "dipToWhite") && (
                  <label>
                    {t("timeline.transitionHold")}
                    <input
                      aria-label={t("timeline.transitionHold")}
                      className={CONTROL}
                      max={effectiveDuration}
                      min={0}
                      onChange={(event) =>
                        update({
                          holdDuration: Math.max(
                            0,
                            Math.min(
                              effectiveDuration,
                              Number(event.target.value)
                            )
                          ),
                        })
                      }
                      type="number"
                      value={Math.min(effectiveDuration, transition.holdDuration ?? 0)}
                    />
                  </label>
                )}
                {(transition.type === "slide" || transition.type === "whip" || transition.type === "flip" ||
                  transition.type === "wipe") && (
                  <label>
                    {t("timeline.transitionDirection")}
                    <select
                      aria-label={t("timeline.transitionDirection")}
                      className={CONTROL}
                      onChange={(event) =>
                        update({
                          direction: event.target
                            .value as Transition["direction"],
                        })
                      }
                      value={transition.direction ?? "from-left"}
                    >
                      {DIRECTIONS.map((value) => (
                        <option key={value} value={value}>
                          {t(DIRECTION_LABELS[value])}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
