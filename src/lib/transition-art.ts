type Size = { width: number; height: number };
type Point = { x: number; y: number };
export type TransitionArt = {
  kind:
    | "waterRipple"
    | "lightLeak"
    | "rgbGlitch"
    | "pageTurn"
    | "paperTear"
    | "inkSpread"
    | "occlusion";
  progress: number;
};

function organicOutline(
  { width, height }: Size,
  p: number,
  ink: boolean
): Point[] {
  const radius = Math.hypot(width, height) * 0.65 * p;
  const wave = Math.sin(p * Math.PI);
  return Array.from({ length: 97 }, (_, i) => {
    const a = (i / 96) * Math.PI * 2;
    const ripple = ink
      ? 0.17 * Math.sin(a * 3 + 0.4) +
        0.1 * Math.cos(a * 7 - p * 4) +
        0.045 * Math.sin(a * 19 + p * 6)
      : 0.037 * Math.sin(a * 5 + p * 13) + 0.025 * Math.cos(a * 8 - p * 8);
    const r = radius * (1 + ripple * wave);
    return { x: width / 2 + Math.cos(a) * r, y: height / 2 + Math.sin(a) * r };
  });
}

function paperEdge({ width, height }: Size, p: number, torn: boolean): Point[] {
  const margin = height * 0.25;
  const center = width + margin - p * (width + margin * 2);
  const count = torn ? 44 : 1;
  return Array.from({ length: count + 1 }, (_, i) => {
    const y = i / count;
    const tooth = torn
      ? height * 0.023 * (Math.sin(i * 7.1) + 0.55 * Math.cos(i * 2.7))
      : 0;
    return { x: center + (y - 0.5) * margin + tooth, y: y * height };
  });
}

export function revealBoundary(size: Size, art: TransitionArt) {
  if (art.kind === "waterRipple" || art.kind === "inkSpread")
    return organicOutline(size, art.progress, art.kind === "inkSpread");
  if (art.kind === "paperTear" || art.kind === "pageTurn") {
    return [
      ...paperEdge(size, art.progress, art.kind === "paperTear"),
      { x: size.width, y: size.height },
      { x: size.width, y: 0 },
    ];
  }
  return null;
}

function line(ctx: CanvasRenderingContext2D, points: Point[]) {
  ctx.beginPath();
  for (const [i, point] of points.entries()) {
    if (i === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  }
}

/** Original procedural artwork in local layer coordinates, shared by the preview and file renderer. */
export function paintTransitionArt(
  ctx: CanvasRenderingContext2D,
  size: Size,
  art: TransitionArt
) {
  const { width: w, height: h } = size;
  const p = art.progress;
  if (p <= 0 || p >= 1) return;
  const pulse = Math.sin(p * Math.PI);
  ctx.save();
  try {
    switch (art.kind) {
      case "lightLeak": {
        const x = w * (p * 1.6 - 0.3);
        const light = ctx.createRadialGradient(
          x,
          h * 0.25,
          0,
          x,
          h * 0.25,
          Math.hypot(w, h) * 0.82
        );
        light.addColorStop(0, "rgba(255,251,204,.96)");
        light.addColorStop(0.25, "rgba(255,186,81,.78)");
        light.addColorStop(0.62, "rgba(247,69,24,.38)");
        light.addColorStop(1, "rgba(203,34,51,0)");
        ctx.globalAlpha *= pulse;
        ctx.fillStyle = light;
        ctx.fillRect(0, 0, w, h);
        return;
      }
      case "occlusion": {
        // A soft-edged foreground object completely covers both shots at the hidden cut.
        const x = w * (-1.7 + p * 2.9);
        const grad = ctx.createLinearGradient(x, 0, x + w * 1.56, h * 0.16);
        grad.addColorStop(0, "rgba(24,15,16,0)");
        grad.addColorStop(0.08, "#382927");
        grad.addColorStop(0.26, "#191f22");
        grad.addColorStop(0.78, "#111a1c");
        grad.addColorStop(0.93, "#282224");
        grad.addColorStop(1, "rgba(29,23,21,0)");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
        return;
      }
      case "pageTurn":
      case "paperTear": {
        const torn = art.kind === "paperTear";
        const edge = paperEdge(size, p, torn);
        const fold = Math.max(1, h * (torn ? 0.018 : 0.16) * pulse);
        line(ctx, [
          ...edge,
          ...edge
            .slice()
            .reverse()
            .map(({ x, y }) => ({ x: x - fold, y })),
        ]);
        ctx.closePath();
        const grad = ctx.createLinearGradient(
          edge[0].x - fold,
          0,
          edge[0].x,
          -fold * 0.25
        );
        grad.addColorStop(0, torn ? "#c9bdab" : "#706b69");
        grad.addColorStop(0.65, "#fff6e7");
        grad.addColorStop(1, "#d9cfbb");
        ctx.fillStyle = grad;
        ctx.fill();
        return;
      }
      case "waterRipple":
      case "inkSpread": {
        const ink = art.kind === "inkSpread";
        const rings = ink ? 1 : 3;
        ctx.globalAlpha *= pulse;
        for (let i = 0; i < rings; i++) {
          const radiusProgress = Math.max(0, p - i * 0.04);
          line(ctx, organicOutline(size, radiusProgress, ink));
          ctx.closePath();
          ctx.strokeStyle = ink
            ? "rgba(37,27,33,.5)"
            : i === 1
              ? "rgba(16,66,91,.38)"
              : "rgba(211,248,255,.68)";
          ctx.lineWidth = Math.max(1, h * (ink ? 0.016 : 0.009) * (1 - i / 4));
          ctx.stroke();
        }
        return;
      }
      case "rgbGlitch": {
        ctx.globalAlpha *= pulse * 0.4;
        const phase = Math.floor(p * 15);
        for (let i = 0; i < 4; i++) {
          const y = (((phase * 17 + i * 31) % 97) / 100) * h;
          ctx.fillStyle = i % 2 ? "#31e5df" : "#e72e58";
          ctx.fillRect(
            (i % 2 ? 0 : 0.17) * w,
            y,
            (0.52 + i / 11) * w,
            h * (0.009 + i * 0.002)
          );
        }
        return;
      }
    }
  } finally {
    ctx.restore();
  }
}
