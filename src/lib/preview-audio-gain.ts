/** A media element can be attached to Web Audio only once, including React remounts. */
let context: AudioContext | undefined;
const routes = new WeakMap<
  HTMLMediaElement,
  { source: MediaElementAudioSourceNode; gain: GainNode }
>();

export function connectPreviewAudio(
  element: HTMLMediaElement
): { gain: GainNode; resume: () => void; disconnect: () => void } | null {
  if (typeof AudioContext === "undefined") {
    return null;
  }
  try {
    context ??= new AudioContext();
    let route = routes.get(element);
    if (!route) {
      route = {
        source: context.createMediaElementSource(element),
        gain: context.createGain(),
      };
      routes.set(element, route);
    }
    route.source.connect(route.gain);
    route.gain.connect(context.destination);
    const audioContext = context;
    const { source, gain } = route;
    return {
      gain,
      resume: () => {
        if (audioContext.state === "suspended") {
          audioContext.resume().catch(() => {
            /* Playback remains suspended until the next user gesture. */
          });
        }
      },
      disconnect: () => {
        source.disconnect();
        gain.disconnect();
      },
    };
  } catch {
    return null;
  }
}
