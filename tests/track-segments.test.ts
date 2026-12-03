import { describe, expect, it } from "vitest";
import type { Transition } from "../src/types";
import {
  buildTrackSegments,
  clampTransition,
  type TimelineClip,
} from "../src/lib/track-segments";

const fade = (duration = 15): Transition => ({
  type: "fade",
  duration,
  direction: "from-left",
  timing: "spring",
});

const clip = (
  id: string,
  from: number,
  duration: number,
  transition?: Transition
): TimelineClip => ({ id, from, duration, transition });

describe("clampTransition", () => {
  it("returns null for missing or none transitions", () => {
    expect(
      clampTransition(undefined, clip("a", 0, 60), clip("b", 60, 60))
    ).toBeNull();
    expect(
      clampTransition(
        { ...fade(), type: "none" },
        clip("a", 0, 60),
        clip("b", 60, 60)
      )
    ).toBeNull();
  });

  it("keeps the duration when both neighbours are long enough", () => {
    const t = clampTransition(fade(15), clip("a", 0, 60), clip("b", 60, 60));
    expect(t?.duration).toBe(15);
  });

  it("clamps to the shorter neighbour minus one", () => {
    const t = clampTransition(fade(50), clip("a", 0, 60), clip("b", 60, 20));
    expect(t?.duration).toBe(19);
  });

  it("degrades to a hard cut when a neighbour is a single frame", () => {
    expect(
      clampTransition(fade(10), clip("a", 0, 1), clip("b", 1, 60))
    ).toBeNull();
  });
});

describe("buildTrackSegments", () => {
  it("emits singles for isolated clips", () => {
    const segments = buildTrackSegments([clip("a", 0, 60), clip("b", 100, 60)]);
    expect(segments).toHaveLength(2);
    expect(segments.every((s) => s.kind === "single")).toBe(true);
  });

  it("does NOT chain adjacent clips without a transition", () => {
    const segments = buildTrackSegments([clip("a", 0, 60), clip("b", 60, 60)]);
    expect(segments).toHaveLength(2);
  });

  it("does NOT chain when there is a gap, even with a transition", () => {
    const segments = buildTrackSegments([
      clip("a", 0, 60),
      clip("b", 70, 60, fade()),
    ]);
    expect(segments).toHaveLength(2);
  });

  it("chains gapless adjacent clips joined by a transition", () => {
    const segments = buildTrackSegments([
      clip("a", 0, 60),
      clip("b", 60, 60, fade(15)),
    ]);
    expect(segments).toHaveLength(1);
    const seg = segments[0];
    if (seg.kind !== "chain") throw new Error("expected chain");
    expect(seg.clips.map((c) => c.id)).toEqual(["a", "b"]);
    expect(seg.transitions).toHaveLength(1);
    expect(seg.from).toBe(0);
    expect(seg.totalDuration).toBe(120);
    // Previous clip is extended by the transition duration.
    expect(seg.sequenceDurations).toEqual([75, 60]);
  });

  it("keeps the next clip's start aligned with its configured `from`", () => {
    // TransitionSeries entry offset of clip i+1 =
    //   Σ sequenceDurations[0..i] − Σ transitionDurations[0..i]
    const segments = buildTrackSegments([
      clip("a", 10, 40),
      clip("b", 50, 30, fade(12)),
      clip("c", 80, 50, fade(8)),
    ]);
    expect(segments).toHaveLength(1);
    const seg = segments[0];
    if (seg.kind !== "chain") throw new Error("expected chain");
    expect(seg.sequenceDurations).toEqual([52, 38, 50]);
    // b enters at 52 − 12 = 40 frames into the chain → absolute 10 + 40 = 50 ✓
    expect(
      seg.from + seg.sequenceDurations[0] - seg.transitions[0].duration
    ).toBe(50);
    // c enters at 52 + 38 − 12 − 8 = 70 → absolute 80 ✓
    expect(
      seg.from +
        seg.sequenceDurations[0] +
        seg.sequenceDurations[1] -
        seg.transitions[0].duration -
        seg.transitions[1].duration
    ).toBe(80);
    expect(seg.totalDuration).toBe(40 + 30 + 50);
  });

  it("splits the chain at a hard-cut boundary", () => {
    const segments = buildTrackSegments([
      clip("a", 0, 60),
      clip("b", 60, 60, fade(15)),
      clip("c", 120, 60), // no transition → cut
      clip("d", 180, 60, fade(10)),
    ]);
    expect(segments.map((s) => s.kind)).toEqual(["chain", "chain"]);
    const [first, second] = segments;
    if (first.kind !== "chain" || second.kind !== "chain") {
      throw new Error("expected chains");
    }
    expect(first.clips.map((c) => c.id)).toEqual(["a", "b"]);
    expect(second.clips.map((c) => c.id)).toEqual(["c", "d"]);
  });

  it("sorts unordered input by start frame", () => {
    const segments = buildTrackSegments([
      clip("b", 60, 60, fade(15)),
      clip("a", 0, 60),
    ]);
    expect(segments).toHaveLength(1);
    const seg = segments[0];
    if (seg.kind !== "chain") throw new Error("expected chain");
    expect(seg.clips.map((c) => c.id)).toEqual(["a", "b"]);
  });

  it("treats over-long transitions as clamped, not dropped", () => {
    const segments = buildTrackSegments([
      clip("a", 0, 10),
      clip("b", 10, 60, fade(50)),
    ]);
    const seg = segments[0];
    if (seg.kind !== "chain") throw new Error("expected chain");
    expect(seg.transitions[0].duration).toBe(9);
    expect(seg.sequenceDurations).toEqual([19, 60]);
  });
});
