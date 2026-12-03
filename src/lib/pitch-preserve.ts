/** Process one bounded PCM window; callers own source-window overlap and lifetime. */
export async function renderPitchPreserved(
  input: AudioBuffer,
  rate: number,
  signal?: AbortSignal,
  envelope?: {frames:number; changes:{output:number;input:number;rate:number}[]},
): Promise<AudioBuffer> {
  signal?.throwIfAborted();
  const { default: create } = await import("signalsmith-stretch");
  // Reuse the installed official module as a same-origin asset; Blob worklets
  // are blocked by the packaged Desktop content security policy.
  create.moduleUrl = new URL("signalsmith-stretch", import.meta.url).toString();
  signal?.throwIfAborted();
  const context = new OfflineAudioContext(
    input.numberOfChannels,
    envelope?.frames ?? Math.max(1, Math.round(input.length / rate)),
    input.sampleRate
  );
  const node = await create(context, {
    numberOfInputs: 0,
    numberOfOutputs: 1,
    outputChannelCount: [input.numberOfChannels],
  });
  try {
    await node.addBuffers(
      Array.from({ length: input.numberOfChannels }, (_, index) =>
        input.getChannelData(index).slice()
      )
    );
    signal?.throwIfAborted();
    await node.start({
      active: true,
      input: 0,
      output: 0,
      outputTime: 0,
      rate: envelope?.changes[0]?.rate ?? rate,
      semitones: 0,
    });
    if(envelope) for(const change of envelope.changes.slice(1)) {
      signal?.throwIfAborted();
      await node.schedule(change);
    }
    node.connect(context.destination);
    const output = await context.startRendering();
    signal?.throwIfAborted();
    return output;
  } finally {
    node.disconnect();
  }
}
