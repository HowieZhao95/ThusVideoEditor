import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { componentRegistry } from "../componentRegistry";
import type { Element } from "../types";

type DomElement = Extract<Element, { type: "text" | "shape" | "component" }>;

function textJustify(textAlign: "left" | "center" | "right"): string {
  if (textAlign === "center") {
    return "center";
  }
  if (textAlign === "right") {
    return "flex-end";
  }
  return "flex-start";
}

/** Build the box-level inner HTML for a DOM-renderable element, mirroring
 * VideoPreviewRenderer's JSX styles exactly. Returns null for non-DOM types. */
function textElementMarkup(el: Extract<Element, { type: "text" }>): string {
  return renderToStaticMarkup(
    createElement(
      "div",
      {
        style: {
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: textJustify(el.textAlign),
          fontSize: el.fontSize,
          fontFamily: `"${el.fontFamily}", sans-serif`,
          fontWeight: el.fontWeight,
          color: el.color,
          WebkitTextStroke: el.strokeWidth ? `${el.strokeWidth}px ${el.strokeColor ?? "transparent"}` : undefined,
          backgroundColor: el.backgroundColor,
          textAlign: el.textAlign,
          lineHeight: 1.2,
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
          overflow: "hidden",
        },
      },
      el.content
    )
  );
}

function shapeElementMarkup(el: Extract<Element, { type: "shape" }>): string {
  const isCircle = el.shape === "circle";
  return renderToStaticMarkup(
    createElement("div", {
      style: {
        width: "100%",
        height: "100%",
        background: el.fill,
        borderRadius: isCircle ? "50%" : `${el.borderRadius ?? 0}px`,
        border:
          el.stroke && el.strokeWidth
            ? `${el.strokeWidth}px solid ${el.stroke}`
            : "none",
      },
    })
  );
}

function componentElementMarkup(
  el: Extract<Element, { type: "component" }>,
  frame: number,
  fps: number
): string | null {
  const Comp = componentRegistry[el.componentId];
  if (!Comp) {
    return null;
  }
  return renderToStaticMarkup(
    createElement(
      "div",
      { style: { width: "100%", height: "100%" } },
      createElement(Comp, {
        frame: frame - el.from,
        durationInFrames: el.duration,
        fps,
        ...(el.props as Record<string, unknown>),
      })
    )
  );
}

function elementInnerMarkup(
  el: DomElement,
  frame: number,
  fps: number
): string | null {
  if (el.type === "text") {
    return textElementMarkup(el);
  }
  if (el.type === "shape") {
    return shapeElementMarkup(el);
  }
  return componentElementMarkup(el, frame, fps);
}

function rasterizeBox(
  innerHtml: string,
  w: number,
  h: number
): Promise<HTMLImageElement> {
  const ns = innerHtml.replace(
    /<svg(?![^>]*\bxmlns=)/g,
    '<svg xmlns="http://www.w3.org/2000/svg"'
  );
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">` +
    '<foreignObject width="100%" height="100%">' +
    `<div xmlns="http://www.w3.org/1999/xhtml" style="width:${w}px;height:${h}px;overflow:hidden;">` +
    ns +
    "</div></foreignObject></svg>";
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(new Error("Video element could not be rasterized"));
    img.src = url;
  });
}

export async function drawDomLayer(
  ctx: CanvasRenderingContext2D,
  el: DomElement,
  frame: number,
  fps: number,
  cache?: Map<string, HTMLImageElement>
): Promise<void> {
  const inner = elementInnerMarkup(el, frame, fps);
  if (!inner) {
    throw new Error(`Video component is unavailable: ${el.name}`);
  }
  // Match the final markup so typing animations and frame-driven components
  // are invalidated even when their layer ID, position and dimensions stay put.
  const w = Math.max(1, Math.round(el.width));
  const h = Math.max(1, Math.round(el.height));
  const key = `${w}x${h}:${inner}`;
  let img = cache?.get(key);
  if (!img) {
    img = await rasterizeBox(inner, w, h);
    if (cache) {
      // Limit retained SVGs even for a long subtitle track or changing text.
      if (cache.size >= 8) cache.delete(cache.keys().next().value!);
      cache.set(key, img);
    }
  }
  ctx.drawImage(img, el.x, el.y, el.width, el.height);
}
