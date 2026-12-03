"use client";

import { useEffect, useState } from "react";

/** Probe intrinsic source dimensions without changing the saved composition. */
export function useSourceDimensions(
  src: string | undefined,
  kind: "image" | "video" | undefined
) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(
    null
  );
  useEffect(() => {
    setSize(null);
    if (!(src && kind)) {
      return;
    }
    let active = true;
    if (kind === "image") {
      const image = new Image();
      image.onload = () => {
        if (active && image.naturalWidth > 0 && image.naturalHeight > 0) {
          setSize({ width: image.naturalWidth, height: image.naturalHeight });
        }
      };
      image.src = src;
      return () => {
        active = false;
        image.onload = null;
        image.removeAttribute("src");
      };
    }
    const video = document.createElement("video");
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      if (active && video.videoWidth > 0 && video.videoHeight > 0) {
        setSize({ width: video.videoWidth, height: video.videoHeight });
      }
    };
    video.src = src;
    return () => {
      active = false;
      video.onloadedmetadata = null;
      video.pause();
      video.removeAttribute("src");
    };
  }, [src, kind]);
  return size;
}
