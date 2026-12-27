// Optional. Include the exact speech model in the static deployment for offline transcription.
import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
const model = JSON.parse(await readFile(new URL("../app/speech-model.json", import.meta.url), "utf8"));
const digest = data => createHash("sha256").update(data).digest("hex");
for (const [name, expected] of Object.entries(model.files)) {
  const file = fileURLToPath(new URL("../public/models/" + model.name + "/" + name, import.meta.url));
  const local = await readFile(file).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  if (local && digest(local) === expected) continue;
  const response = await fetch("https://huggingface.co/" + model.name + "/resolve/" + model.revision + "/" + name);
  if (!response.ok) throw new Error(name + " HTTP " + response.status);
  const data = new Uint8Array(await response.arrayBuffer());
  if (digest(data) !== expected) throw new Error("Model checksum mismatch for " + name);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, data);
}
console.log("Verified", model.name, model.revision);
