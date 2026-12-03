// biome-ignore-all lint/style/noMagicNumbers: GIF89a binary header offsets, extension codes and centisecond timing.
// biome-ignore-all lint/suspicious/noBitwiseOperators: GIF89a packs palette size, transparency and disposal into flag bytes.
type GifPatch = {
  left: number;
  top: number;
  width: number;
  height: number;
  endsAt: number;
  disposal: number;
  transparent: boolean;
  blob: Blob;
};
type GifBytes = Uint8Array<ArrayBuffer>;
const gifPath = /\.gif(?:[?#]|$)/i;
const gifSignature = /^GIF8[79]a$/;
export function isGifSource(src: string) {
  return gifPath.test(src);
}

function colorTableSize(flags: number) {
  return flags & 128 ? 3 * (2 << (flags & 7)) : 0;
}
function blocksEnd(bytes: GifBytes, start: number) {
  let cursor = start;
  while (cursor < bytes.length) {
    const length = bytes[cursor++];
    if (!length) {
      return cursor;
    }
    cursor += length;
  }
  throw new Error("Truncated GIF sub-block");
}
function readScreen(bytes: GifBytes, view: DataView) {
  if (!gifSignature.test(String.fromCharCode(...bytes.subarray(0, 6)))) {
    throw new Error("Invalid GIF header");
  }
  const end = 13 + colorTableSize(view.getUint8(10));
  if (end > bytes.length) {
    throw new Error("Truncated GIF color table");
  }
  const bg = 13 + view.getUint8(11) * 3;
  return {
    width: view.getUint16(6, true),
    height: view.getUint16(8, true),
    end,
    background:
      bg + 3 <= end
        ? `rgb(${bytes[bg]},${bytes[bg + 1]},${bytes[bg + 2]})`
        : undefined,
  };
}
function loopCount(
  bytes: GifBytes,
  view: DataView,
  offset: number,
  end: number
) {
  if (
    end < offset + 19 ||
    bytes[offset + 2] !== 11 ||
    bytes[offset + 14] !== 3 ||
    bytes[offset + 15] !== 1
  ) {
    return;
  }
  const app = String.fromCharCode(...bytes.subarray(offset + 3, offset + 14));
  if (app !== "NETSCAPE2.0" && app !== "ANIMEXTS1.0") {
    return;
  }
  const repeats = view.getUint16(offset + 16, true);
  return repeats === 0 ? Number.POSITIVE_INFINITY : repeats + 1;
}

/** A standalone one-frame GIF lets the browser decode the original palette, interlace and
 * LZW data. Disposal and timing are applied separately by the timeline compositor. */
function readPatch(
  bytes: GifBytes,
  view: DataView,
  screen: ReturnType<typeof readScreen>,
  entry: {
    offset: number;
    control?: GifBytes;
    startMs: number;
  }
) {
  const { offset, control, startMs } = entry;
  const left = view.getUint16(offset + 1, true),
    top = view.getUint16(offset + 3, true);
  const width = view.getUint16(offset + 5, true),
    height = view.getUint16(offset + 7, true);
  if (
    !(width && height) ||
    left + width > screen.width ||
    top + height > screen.height
  ) {
    throw new Error("Invalid GIF frame bounds");
  }
  const end = blocksEnd(
    bytes,
    offset + 11 + colorTableSize(view.getUint8(offset + 9))
  );
  const descriptor = bytes.slice(offset, end);
  descriptor.fill(0, 1, 5);
  const header = bytes.slice(0, screen.end);
  header.set(descriptor.subarray(5, 9), 6);
  const flags = control?.[3] ?? 0;
  const delay = control ? control[4] | (control[5] << 8) : 0;
  const parts: BlobPart[] = [header];
  if (control) {
    parts.push(control);
  }
  parts.push(descriptor, Uint8Array.of(59));
  const patch: GifPatch = {
    left,
    top,
    width,
    height,
    endsAt: startMs + (delay ? delay * 10 : 100),
    disposal: (flags >> 2) & 7,
    transparent: Boolean(flags & 1),
    blob: new Blob(parts, { type: "image/gif" }),
  };
  return { end, patch };
}

export function readGifFrames(bytes: GifBytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const screen = readScreen(bytes, view);
  let offset = screen.end;
  let duration = 0;
  let plays = 1;
  let control: GifBytes | undefined;
  const frames: GifPatch[] = [];
  while (bytes[offset] !== 59) {
    if (bytes[offset] === 44) {
      const { end, patch } = readPatch(bytes, view, screen, {
        offset,
        control,
        startMs: duration,
      });
      frames.push(patch);
      duration = patch.endsAt;
      control = undefined;
      offset = end;
    } else if (bytes[offset] === 33) {
      const end = blocksEnd(bytes, offset + 2);
      switch (bytes[offset + 1]) {
        case 249:
          control =
            bytes[offset + 2] === 4 ? bytes.slice(offset, end) : undefined;
          break;
        case 1:
          control = undefined;
          break; // Plain-text graphics consume their own control extension.
        case 255:
          plays = loopCount(bytes, view, offset, end) ?? plays;
          break;
        default:
          break;
      }
      offset = end;
    } else {
      throw new Error("Invalid GIF block");
    }
  }
  if (!frames.length) {
    throw new Error("GIF contains no images");
  }
  return {
    width: screen.width,
    height: screen.height,
    background: screen.background,
    frames,
    duration,
    plays,
  };
}

export function gifFrameAt(gif: ReturnType<typeof readGifFrames>, ms: number) {
  const elapsed = Math.max(0, ms);
  if (elapsed >= gif.duration * gif.plays) {
    return gif.frames.length - 1;
  }
  const time = elapsed % gif.duration;
  return gif.frames.findIndex((frame) => frame.endsAt > time);
}

export async function decodeTimelineGif(blob: Blob, signal?: AbortSignal) {
  const gif = readGifFrames(new Uint8Array(await blob.arrayBuffer()));
  const images: HTMLImageElement[] = [];
  const canvas = document.createElement("canvas");
  canvas.width = gif.width;
  canvas.height = gif.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("GIF canvas unavailable");
  }
  function dispose() {
    for (const image of images) {
      image.removeAttribute("src");
    }
    images.length = 0;
    canvas.width = canvas.height = 0;
  }
  try {
    for (const patch of gif.frames) {
      signal?.throwIfAborted();
      const image = new Image();
      const url = URL.createObjectURL(patch.blob);
      images.push(image);
      try {
        image.src = url;
        await image.decode();
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    signal?.throwIfAborted();
  } catch (error) {
    dispose();
    throw error;
  }
  const paint = ctx;
  let current = -1;
  let previousPixels: ImageData | undefined;
  function clear(
    rect: { left: number; top: number; width: number; height: number },
    transparent: boolean
  ) {
    const { left, top, width, height } = rect;
    if (!transparent && gif.background) {
      paint.fillStyle = gif.background;
      paint.fillRect(left, top, width, height);
    } else {
      paint.clearRect(left, top, width, height);
    }
  }
  return {
    width: gif.width,
    height: gif.height,
    dispose,
    frameAt(ms: number) {
      const target = gifFrameAt(gif, ms);
      if (target < current || current < 0) {
        clear(
          { left: 0, top: 0, width: gif.width, height: gif.height },
          gif.frames[0].transparent
        );
        current = -1;
        previousPixels = undefined;
      }
      while (current < target) {
        const old = gif.frames[current];
        if (old?.disposal === 2) {
          clear(old, old.transparent);
        }
        if (old?.disposal === 3 && previousPixels) {
          paint.putImageData(previousPixels, old.left, old.top);
        }
        const next = gif.frames[++current];
        previousPixels =
          next.disposal === 3
            ? paint.getImageData(next.left, next.top, next.width, next.height)
            : undefined;
        paint.drawImage(images[current], next.left, next.top);
      }
      return canvas;
    },
  };
}
export type TimelineGif = Awaited<ReturnType<typeof decodeTimelineGif>>;
