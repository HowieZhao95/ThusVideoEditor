import "fake-indexeddb/auto";
import { afterEach, expect, it } from "vitest";
import { openLocalProject, type LocalProject } from "../app/local-project";
import { AudioTrackSchema } from "../src/types";

const opened: LocalProject[] = [];
async function open(name: string) {
  const project = await openLocalProject(name);
  opened.push(project);
  return project;
}
afterEach(() => { for (const project of opened.splice(0)) project.close(); });

it("restores imported bytes and the edited timeline after closing the project", async () => {
  const name = crypto.randomUUID();
  const project = await open(name);
  const path = await project.importFile(new File(["audio fixture"], "voice.wav", { type: "audio/wav" }));
  project.update({ ...project.config, audioTracks: [AudioTrackSchema.parse({ id: "voice", src: project.resolve(path), from: 30, duration: 75 })] });
  await project.saved();
  project.close();
  const reopened = await open(name);
  expect(reopened.config.audioTracks?.[0]).toMatchObject({ src: path, from: 30, duration: 75 });
  expect(await (await fetch(reopened.resolve(path))).text()).toBe("audio fixture");
  expect((await reopened.sounds.items("local", "voice")).items[0].src).toBe(path);
});

it("saves undo and redo through the same project history", async () => {
  const name = crypto.randomUUID();
  const project = await open(name);
  const initial = project.config.width;
  project.update({ ...project.config, width: 720 });
  project.undo();
  expect(project.config.width).toBe(initial);
  project.redo();
  await project.saved();
  expect((await open(name)).config.width).toBe(720);
});

it("prevents an older tab from overwriting a newer revision", async () => {
  const name = crypto.randomUUID();
  const first = await open(name);
  const other = await open(name);
  first.update({ ...first.config, width: 720 });
  await first.saved();
  other.update({ ...other.config, width: 800 });
  await expect(other.saved()).rejects.toThrow();
  expect((await open(name)).config.width).toBe(720);
});
