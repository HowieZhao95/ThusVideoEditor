// biome-ignore-all lint/style/noMagicNumbers: Explicit frame, dimension, and interpolation fixtures.
import { describe, expect, it } from "vitest";
import { getVideoElementPresentation } from "../src/lib/video-element-presentation";
import { type Element, ElementSchema, TransitionTypeSchema } from "../src/types";

const clip = (patch: Record<string, unknown> = {}) =>
  ElementSchema.parse({
    id: "first",
    name: "First",
    type: "shape",
    shape: "rectangle",
    fill: "#fff",
    from: 0,
    duration: 100,
    x: 10,
    y: 20,
    width: 200,
    height: 100,
    ...patch,
  });

describe("browser video presentation", () => {
  it("applies declared direction defaults to Agent shorthand without rewriting the saved document", () => {
    const element = clip({
      enter: { type: "slideIn", duration: 20, delay: 0, easing: "linear" },
    });
    const shorthand = {
      ...element,
      enter: { type: "slideIn", duration: 20, delay: 0, easing: "linear" },
    } as Element;
    expect(getVideoElementPresentation(shorthand, 10, 30).translateX).toBe(
      -100
    );
    expect(shorthand.enter).not.toHaveProperty("direction");
    const previous = clip();
    const incoming = {
      ...clip({ id: "next", from: 100 }),
      transition: { type: "slide", duration: 20, timing: "linear" },
    } as Element;
    expect(
      getVideoElementPresentation(incoming, 110, 30, [previous, incoming])
        .translateX
    ).toBe(-100);
    expect(incoming.transition).not.toHaveProperty("direction");
  });
  it("honors animation delay and easing rather than applying a generic linear fade", () => {
    const el = clip({
      enter: { type: "fadeIn", duration: 20, delay: 10, easing: "easeIn" },
    });
    expect(getVideoElementPresentation(el, 5, 30).opacity).toBe(0);
    expect(getVideoElementPresentation(el, 20, 30).opacity).toBeCloseTo(0.125);
    expect(getVideoElementPresentation(el, 30, 30).opacity).toBe(1);
  });

  it("renders slide/scale animation geometry and unicode-safe typewriter content", () => {
    const slide = clip({
      enter: {
        type: "slideIn",
        duration: 20,
        easing: "linear",
        direction: "left",
      },
    });
    expect(getVideoElementPresentation(slide, 10, 30).translateX).toBe(-100);
    const scale = clip({
      exit: { type: "scale", duration: 20, easing: "linear" },
    });
    expect(getVideoElementPresentation(scale, 90, 30).scaleX).toBeCloseTo(0.75);
    const text = ElementSchema.parse({
      ...clip(),
      type: "text",
      content: "你😀好",
      enter: { type: "typewriter", duration: 30, easing: "linear" },
    });
    expect(getVideoElementPresentation(text, 20, 30).text).toBe("你😀");
  });

  it("extends only an adjacent previous clip through the incoming transition", () => {
    const previous = clip();
    const incoming = clip({
      id: "second",
      from: 100,
      transition: { type: "fade", duration: 20, timing: "linear" },
    });
    expect(
      getVideoElementPresentation(previous, 110, 30, [previous, incoming])
    ).toHaveProperty("endFrame", 120);
    expect(
      getVideoElementPresentation(previous, 110, 30, [previous, incoming])
        .opacity
    ).toBeCloseTo(1);
    expect(
      getVideoElementPresentation(incoming, 110, 30, [previous, incoming])
        .opacity
    ).toBeCloseTo(0.5);
    expect(
      getVideoElementPresentation(previous, 120, 30, [previous, incoming])
        .visible
    ).toBe(false);
    expect(
      getVideoElementPresentation(previous, 110, 30, [
        previous,
        { ...incoming, from: 101 },
      ]).visible
    ).toBe(false);
    expect(
      getVideoElementPresentation(previous, 110, 30, [
        previous,
        { ...incoming, trackId: "other" },
      ]).visible
    ).toBe(false);
  });

  it.each(TransitionTypeSchema.options.filter((type) => type !== "none"))(
    "evaluates the persisted %s transition",
    (type) => {
      const previous = clip();
      const incoming = clip({
        id: "second",
        from: 100,
        transition: { type, duration: 20, timing: "linear" },
      });
      // A closing iris masks the outgoing clip; other effects alter the incoming clip.
      const presentation = getVideoElementPresentation(type === "irisClose" ? previous : incoming, 105, 30, [
        previous,
        incoming,
      ]);
      expect(presentation.visible).toBe(true);
      expect(
        presentation.opacity < 1 ||
          presentation.translateX !== 0 ||
          presentation.translateY !== 0 ||
          presentation.scaleX !== 1 ||
          presentation.scaleY !== 1 ||
          presentation.clip !== null ||
          presentation.overlay !== null
      ).toBe(true);
      const end = getVideoElementPresentation(incoming, 120, 30, [
        previous,
        incoming,
      ]);
      expect(end).toMatchObject({
        opacity: 1,
        translateX: 0,
        translateY: 0,
        scaleX: 1,
        scaleY: 1,
        clip: null,
        overlay: null,
      });
    }
  );
});
