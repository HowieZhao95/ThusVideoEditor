import { Converter } from "opencc-js/t2cn";
import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";
import wasm from "../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.wasm?url";
import model from "./speech-model.json";

let transcriber: AutomaticSpeechRecognitionPipeline | undefined;

async function load(base: string) {
  const runtime = env.backends.onnx.wasm!;
  runtime.numThreads = 1;
  runtime.wasmPaths = { wasm: new URL(wasm, self.location.href).href };
  const local = new URL("models/", base).href;
  const check = await fetch(local + model.name + "/config.json", { method: "HEAD" }).catch(() => null);
  const available = !!(check?.ok && check.headers.get("content-type")?.includes("json"));
  env.localModelPath = local;
  env.allowLocalModels = available;
  env.allowRemoteModels = !available;
  env.useBrowserCache = !available && typeof caches !== "undefined";
  return pipeline("automatic-speech-recognition", model.name, {
    device: "wasm", dtype: "q8", revision: model.revision,
  });
}

self.onmessage = async ({ data }: MessageEvent<{ audio: Float32Array; language: string; base: string }>) => {
  try {
    transcriber ??= await load(data.base);
    const output = await transcriber(data.audio, {
      ...(data.language && { language: data.language }),
      task: "transcribe",
      return_timestamps: true,
      chunk_length_s: 28,
      stride_length_s: 4,
    });
    const result = Array.isArray(output) ? output[0] : output;
    const chunks = result.chunks?.length ? result.chunks : [{ timestamp: [0, null], text: result.text }];
    if (data.language === "zh") {
      const simplify = Converter({ from: "t", to: "cn" });
      for (const chunk of chunks) chunk.text = simplify(chunk.text);
    }
    self.postMessage({ chunks });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : "Recognition error" });
  }
};
