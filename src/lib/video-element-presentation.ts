// biome-ignore-all lint/style/noMagicNumbers: Normalized easing equations, half-turn geometry, and polygon tessellation constants.
import {
  type Animation,
  type ClipEffect,
  AnimationSchema,
  type Element,
  type GroupInfo,
  type Track,
  type Transition,
  TransitionSchema,
} from "../types";
import { buildTrackSegments } from "./track-segments";
import { valueAtFrame } from "./transform-keyframes";
import { revealBoundary, type TransitionArt } from "./transition-art";

export type VideoElementPresentation = {
  visible: boolean;
  /** Keep a hidden video's sound in sync without compositing its picture. */
  audioOnly?: true;
  endFrame: number;
  opacity: number;
  translateX: number;
  translateY: number;
  scaleX: number;
  scaleY: number;
  rotation?: number;
  blur?: number;
  clip: Array<{ x: number; y: number }> | null;
  overlay: { color: string; opacity: number; art?: TransitionArt } | null;
  mediaEffect?: ClipEffect;
  layerAbove?: string;
  text?: string;
};

const clamp = (value: number) => Math.max(0, Math.min(1, value));
const DEFAULT_ANIMATION_DIRECTION =
  AnimationSchema.shape.direction.parse(undefined);
const DEFAULT_TRANSITION_DIRECTION =
  TransitionSchema.shape.direction.parse(undefined);

function progress(
  frame: number,
  duration: number,
  easing: Animation["easing"]
): number {
  const p = clamp(frame / Math.max(1, duration));
  switch (easing) {
    case "easeIn":
      return p ** 3;
    case "easeOut":
      return 1 - (1 - p) ** 3;
    case "easeInOut":
      return p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2;
    case "spring":
      return p === 1 ? 1 : clamp(1 - Math.exp(-8 * p) * Math.cos(10 * p));
    default:
      return p;
  }
}

function animate(
  result: VideoElementPresentation,
  element: Element,
  options: { frame: number; animation?: Animation; exiting: boolean }
) {
  const { frame, animation, exiting } = options;
  if (!animation || animation.type === "none" || animation.duration <= 0) {
    return;
  }
  const elapsed = exiting
    ? frame - element.duration + animation.duration + animation.delay
    : frame - animation.delay;
  const p = progress(elapsed, animation.duration, animation.easing);
  const amount = exiting ? p : 1 - p;
  if (!exiting && elapsed < 0) {
    result.opacity = 0;
  }
  if (animation.type === "typewriter" && element.type === "text") {
    const chars = Array.from(element.content);
    result.text = chars
      .slice(0, Math.floor(chars.length * (exiting ? 1 - p : p)))
      .join("");
    return;
  }
  result.opacity *= 1 - amount;
  if (animation.type === "slideIn" || animation.type === "slideOut") {
    const vector = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[
      animation.direction ?? DEFAULT_ANIMATION_DIRECTION
    ];
    result.translateX += vector[0] * amount * element.width;
    result.translateY += vector[1] * amount * element.height;
  }
  if (animation.type === "scale") {
    result.scaleX *= 1 - amount * 0.5;
    result.scaleY *= 1 - amount * 0.5;
  }
}

function wipeClip(
  element: Element,
  direction: Transition["direction"],
  p: number
) {
  const { width: w, height: h } = element;
  const left = direction === "from-right" ? w * (1 - p) : 0;
  const top = direction === "from-bottom" ? h * (1 - p) : 0;
  const right = direction === "from-left" ? w * p : w;
  const bottom = direction === "from-top" ? h * p : h;
  return [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ];
}

function radialClip(element: Element, p: number, clock: boolean) {
  const { width: w, height: h } = element;
  const radius = Math.hypot(w, h) / (2 * Math.cos(Math.PI / 64));
  const arc = Array.from({ length: 65 }, (_, i) => {
    const angle = -Math.PI / 2 + (i / 64) * Math.PI * 2 * (clock ? p : 1);
    return {
      x: w / 2 + Math.cos(angle) * radius * (clock ? 1 : p),
      y: h / 2 + Math.sin(angle) * radius * (clock ? 1 : p),
    };
  });
  return clock ? [{ x: w / 2, y: h / 2 }, ...arc] : arc;
}

function dipPresentation(p: number, entering: boolean, color: string) {
  return {
    opacity: entering ? Math.max(0, 2 * p - 1) : Math.max(0, 1 - 2 * p),
    overlay: entering ? { color, opacity: 1 - Math.abs(2 * p - 1) } : null,
  };
}

function applyTransition(
  result: VideoElementPresentation,
  element: Element,
  transition: Transition,
  options: { frame: number; entering: boolean }
) {
  const { frame, entering } = options;
  const p = progress(
    frame,
    transition.duration,
    transition.timing === "linear" ? "linear" : "spring"
  );
  const amount = entering ? 1 - p : p;
  const direction = transition.direction ?? DEFAULT_TRANSITION_DIRECTION;
  switch (transition.type) {
    case "waterRipple": case "paperTear": case "pageTurn": case "inkSpread":
    case "lightLeak": case "rgbGlitch": case "occlusion": {
      const kind = transition.type;
      const art = { kind, progress: p };
      if (entering) {
        result.clip = revealBoundary(element, art);
        if (kind === "lightLeak" || kind === "rgbGlitch") result.opacity *= p;
        if (kind === "occlusion") result.opacity *= p < 0.5 ? 0 : 1;
        result.overlay = { color: "transparent", opacity: 1, art };
      }
      if (kind === "rgbGlitch") {
        const pulse = Math.sin(p * Math.PI);
        result.mediaEffect = { type: "chromatic", amount: pulse };
        result.translateX += element.width * 0.025 * pulse * Math.sin(Math.floor(p * 15) * 13);
      }
      break;
    }
    case "fade":
      // The incoming clip composites over the outgoing clip. Fading both
      // against the background would darken the midpoint of a dissolve.
      if (entering) result.opacity *= p;
      break;
    case "defocus": {
      const peak = Math.sin(Math.PI * p);
      result.blur = Math.min(element.width, element.height) * 0.055 * peak;
      result.scaleX *= 1 + peak * 0.12;
      result.scaleY *= 1 + peak * 0.12;
      if (entering) result.opacity *= p;
      break;
    }
    case "zoomIn":
    case "zoomOut": {
      const growing = transition.type === "zoomIn";
      const scale = entering
        ? 1 + (growing ? -0.22 : 0.65) * (1 - p)
        : 1 + (growing ? 0.65 : -0.22) * p;
      result.scaleX *= scale;
      result.scaleY *= scale;
      if (entering) result.opacity *= p;
      break;
    }
    case "spin": {
      const angle = (entering ? p - 1 : p) * Math.PI / 2;
      result.rotation = angle;
      const cover = 1 + 0.35 * Math.sin(Math.PI * p);
      result.scaleX *= cover;
      result.scaleY *= cover;
      if (entering) result.opacity *= p;
      break;
    }
    case "whip":
    case "slide": {
      const sign = entering ? 1 : -1;
      const vector = {
        "from-left": [-1, 0],
        "from-right": [1, 0],
        "from-top": [0, -1],
        "from-bottom": [0, 1],
      }[direction];
      result.translateX += vector[0] * sign * amount * element.width;
      result.translateY += vector[1] * sign * amount * element.height;
      if (transition.type === "whip") {
        const speed = Math.sin(Math.PI * p);
        result.blur = Math.min(element.width, element.height) * 0.035 * speed;
        result.scaleX *= 1 + Math.abs(vector[0]) * 0.35 * speed;
        result.scaleY *= 1 + Math.abs(vector[1]) * 0.35 * speed;
      }
      break;
    }
    case "flip": {
      const scale = entering
        ? Math.max(0, -Math.cos(p * Math.PI))
        : Math.max(0, Math.cos(p * Math.PI));
      if (direction === "from-top" || direction === "from-bottom") {
        result.scaleY *= scale;
      } else {
        result.scaleX *= scale;
      }
      break;
    }
    case "wipe":
      if (entering) {
        result.clip = wipeClip(element, direction, p);
      }
      break;
    case "irisClose":
      if (!entering) result.clip = radialClip(element, 1 - p, false);
      break;
    case "iris":
    case "clockWipe":
      if (entering) {
        result.clip = radialClip(element, p, transition.type === "clockWipe");
      }
      break;
    case "dipToBlack":
    case "dipToWhite": {
      const color = transition.type === "dipToBlack" ? "#000000" : "#ffffff";
      const hold = Math.min(transition.duration, transition.holdDuration ?? 0);
      const side = (transition.duration - hold) / 2;
      const easing = transition.timing === "linear" ? "linear" : "spring";
      const out = side > 0 ? progress(frame, side, easing) : 1;
      const incoming = side > 0 ? progress(frame - side - hold, side, easing) : 0;
      const dip = hold > 0 ? {
        opacity: entering ? incoming : 1 - out,
        overlay: entering ? { color, opacity: Math.min(out, 1 - incoming) } : null,
      } : dipPresentation(p, entering, color);
      result.opacity *= dip.opacity;
      result.overlay = dip.overlay;
      break;
    }
    default:
      break;
  }
}

function applyGroupAnimation(
  result: VideoElementPresentation,
  element: Element,
  frame: number,
  scene: { elements: readonly Element[]; groups: readonly GroupInfo[] }
) {
  const { elements, groups } = scene;
  const group = groups.find((candidate) =>
    candidate.childIds.includes(element.id)
  );
  if (!group) {
    return;
  }
  const children = elements.filter((child) =>
    group.childIds.includes(child.id)
  );
  const x = Math.min(...children.map((child) => child.x));
  const y = Math.min(...children.map((child) => child.y));
  const width = Math.max(...children.map((child) => child.x + child.width)) - x;
  const height =
    Math.max(...children.map((child) => child.y + child.height)) - y;
  const target: Element = {
    id: group.id,
    name: group.name,
    type: "shape",
    shape: "rectangle",
    fill: "transparent",
    borderRadius: 0,
    strokeWidth: 0,
    opacity: 1,
    x,
    y,
    width,
    height,
    from: group.from,
    duration: group.duration,
    enter: group.enter,
    exit: group.exit,
  };
  const grouped: VideoElementPresentation = {
    ...result,
    opacity: 1,
    translateX: 0,
    translateY: 0,
    scaleX: 1,
    scaleY: 1,
  };
  const groupFrame = frame - group.from;
  animate(grouped, target, {
    frame: groupFrame,
    animation: group.enter,
    exiting: false,
  });
  animate(grouped, target, {
    frame: groupFrame,
    animation: group.exit,
    exiting: true,
  });
  result.visible &&= groupFrame >= 0 && groupFrame < group.duration;
  result.opacity *= result.visible ? grouped.opacity : 0;
  result.translateX =
    result.translateX * grouped.scaleX +
    grouped.translateX +
    (element.x + element.width / 2 - x - width / 2) * (grouped.scaleX - 1);
  result.translateY =
    result.translateY * grouped.scaleY +
    grouped.translateY +
    (element.y + element.height / 2 - y - height / 2) * (grouped.scaleY - 1);
  result.scaleX *= grouped.scaleX;
  result.scaleY *= grouped.scaleY;
}

type TransitionNeighbors = { incoming?: Transition; previousId?: string; outgoing?: Transition; outgoingId?: string };

// Documents replace their elements array on edits. Weak keys keep plans scoped to
// that immutable version without extending its lifetime after a document closes.
const transitionPlans = new WeakMap<
  readonly Element[],
  Map<string, TransitionNeighbors>
>();

function getTransitionPlan(elements: readonly Element[]) {
  const cached = transitionPlans.get(elements);
  if (cached) {
    return cached;
  }
  const tracks = new Map<string | undefined, Element[]>();
  for (const element of elements) {
    const clips = tracks.get(element.trackId);
    if (clips) {
      clips.push(element);
    } else {
      tracks.set(element.trackId, [element]);
    }
  }
  const plan = new Map<string, TransitionNeighbors>();
  for (const clips of tracks.values()) {
    for (const segment of buildTrackSegments(clips)) {
      if (segment.kind !== "chain") {
        continue;
      }
      segment.clips.forEach((clip, index) => {
        if (!plan.has(clip.id)) {
          plan.set(clip.id, {
            incoming: segment.transitions[index - 1],
            previousId: segment.clips[index - 1]?.id,
            outgoing: segment.transitions[index],
            outgoingId: segment.clips[index + 1]?.id,
          });
        }
      });
    }
  }
  transitionPlans.set(elements, plan);
  return plan;
}

type SceneTracks = { tracks?: readonly Track[]; groups?: readonly GroupInfo[] };

export function pictureHidden(element: Element, scene: SceneTracks): boolean {
  return scene.tracks?.some((lane) =>
    lane.type === "video" && lane.hidden &&
    (lane.id === (element.trackId ?? "V1") ||
      scene.groups?.some((group) => group.trackId === lane.id && group.childIds.includes(element.id)))
  ) ?? false;
}

export function getVideoElementPresentation(
  element: Element,
  frame: number,
  _fps: number,
  scene:
    | readonly Element[]
    | ({ elements: readonly Element[] } & SceneTracks) = []
): VideoElementPresentation {
  const elements = "elements" in scene ? scene.elements : scene;
  const groups = "elements" in scene ? (scene.groups ?? []) : [];
  const result: VideoElementPresentation = {
    visible: frame >= element.from && frame < element.from + element.duration,
    endFrame: element.from + element.duration,
    opacity: element.opacity,
    translateX: 0,
    translateY: 0,
    scaleX: 1,
    scaleY: 1,
    clip: null,
    overlay: null,
    ...(element.type === "text" ? { text: element.content } : {}),
  };
  const { incoming, previousId, outgoing, outgoingId } = getTransitionPlan(elements).get(element.id) ?? {};
  const local = frame - element.from;
  result.endFrame += outgoing?.duration ?? 0;
  result.visible = local >= 0 && frame < result.endFrame;
  if (!result.visible) {
    result.opacity = 0;
    return result;
  }
  if (element.keyframes) {
    const motionFrame = Math.min(local, element.duration - 1);
    result.translateX = valueAtFrame(element, "x", motionFrame) - element.x;
    result.translateY = valueAtFrame(element, "y", motionFrame) - element.y;
    result.scaleX = result.scaleY = valueAtFrame(element, "scale", motionFrame);
    result.opacity = valueAtFrame(element, "opacity", motionFrame);
  }
  animate(result, element, {
    frame: Math.min(local, element.duration),
    animation: element.enter,
    exiting: false,
  });
  animate(result, element, {
    frame: Math.min(local, element.duration),
    animation: element.exit,
    exiting: true,
  });
  if (incoming && local < incoming.duration) {
    if (incoming.type !== "irisClose" && previousId) result.layerAbove = previousId;
    applyTransition(result, element, incoming, {
      frame: local,
      entering: true,
    });
  }
  if (outgoing && local >= element.duration) {
    if (outgoing.type === "irisClose" && outgoingId) result.layerAbove = outgoingId;
    applyTransition(result, element, outgoing, {
      frame: local - element.duration,
      entering: false,
    });
  }
  applyGroupAnimation(result, element, frame, { elements, groups });
  if ("elements" in scene && pictureHidden(element, scene)) {
    if (element.type === "video" && result.visible) result.audioOnly = true;
    result.visible = false;
    result.opacity = 0;
    result.overlay = null;
  }
  result.opacity = clamp(result.opacity);
  return result;
}

export function videoElementPresentationStyle(
  element: Element,
  presentation: VideoElementPresentation
) {
  return {
    opacity: presentation.opacity,
    transform: `translate(${presentation.translateX}px, ${presentation.translateY}px)${presentation.rotation ? ` rotate(${presentation.rotation}rad)` : ""} scale(${presentation.scaleX}, ${presentation.scaleY})`,
    ...(presentation.blur ? { filter: `blur(${presentation.blur}px)` } : {}),
    transformOrigin: "center",
    clipPath: presentation.clip
      ? `polygon(${presentation.clip.map((point) => `${(point.x / element.width) * 100}% ${(point.y / element.height) * 100}%`).join(",")})`
      : undefined,
  };
}
