import { corsMediaUrl } from "./cors-media-url";
import { resolveMediaReference } from "../media-environment";

/** Inspect the source before creating a detached audio clip. */
export async function sourceHasAudio(src: string): Promise<boolean> {
  const { Input, UrlSource, ALL_FORMATS } = await import("mediabunny");
  const input = new Input({
    source: new UrlSource(corsMediaUrl(resolveMediaReference(src))),
    formats: ALL_FORMATS,
  });
  try {
    return (await input.getPrimaryAudioTrack()) !== null;
  } finally {
    input.dispose();
  }
}
