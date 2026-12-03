export type VideoExportSink = {
  write(bytes: Uint8Array, position: number): Promise<void>;
  abort(): Promise<void>;
};

export function createVideoExportWritable(sink: VideoExportSink): WritableStream<{ type: "write"; data: Uint8Array<ArrayBuffer>; position: number }> {
  return new WritableStream({
    write: ({ data, position }) => sink.write(data, position),
    abort: () => sink.abort(),
  });
}
