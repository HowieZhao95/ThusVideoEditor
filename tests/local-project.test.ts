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

it("retains unused imports and resolves them after a project rename and reload",async()=>{
 const name=crypto.randomUUID();
 const project=await open(name);
 const path=await project.importFile(new File(["image bytes"],"Forest.jpg",{type:"image/jpeg"}));
 project.update({...project.config,name:"Mountain"});
 await project.saved();
 project.close();
 const next=await open(name);
 expect(next.config.name).toBe("Mountain");
 expect(next.config.elements).toEqual([]);
 const [file]=next.mediaFiles();
 expect(file.name).toBe("Forest.jpg");
 expect(next.normalize(file.src)).toBe(path);
 expect(await file.file.text()).toBe("image bytes");
});

it("persists the newest edit before close and keeps each edit in history", async () => {
  const name = crypto.randomUUID();
  const project = await open(name);
  const initial = project.config.width;
  project.update({ ...project.config, width: 720 });
  const saving = project.saved();
  project.update({ ...project.config, width: 1080 });
  expect(project.saved()).toBe(saving);
  expect(project.status).toBe("saving");
  project.undo();
  expect(project.config.width).toBe(720);
  project.undo();
  expect(project.config.width).toBe(initial);
  project.redo();
  project.redo();
  project.close();
  await saving;
  const reopened = await open(name);
  expect(reopened.config.width).toBe(1080);
  reopened.update({ ...reopened.config, width: 1920 });
  await reopened.saved();
  expect((await open(name)).config.width).toBe(1920);
});

it("rejects a burst of stale writes without replacing the other tab's revision", async () => {
  const name = crypto.randomUUID();
  const current = await open(name);
  const stale = await open(name);
  current.update({ ...current.config, name: "first" });
  current.update({ ...current.config, name: "saved" });
  await current.saved();
  for (let i = 0; i < 4; i++) stale.update({ ...stale.config, name: String(i) });
  await expect(stale.saved()).rejects.toThrow();
  expect(stale.status).toBe("conflict");
  expect((await open(name)).config.name).toBe("saved");
});

it("keeps a stable media list until another file is imported", async () => {
  const project = await open(crypto.randomUUID());
  const empty = project.mediaFiles();
  await project.importFile(new File(["a"], "a.jpg"));
  const list = project.mediaFiles();
  expect(empty).toHaveLength(0);
  project.update({ ...project.config, name: "renamed" });
  await project.saved();
  expect(project.mediaFiles()).toBe(list);
  await project.importFile(new File(["b"], "b.jpg"));
  expect(project.mediaFiles().map(asset => asset.name)).toEqual(["a.jpg", "b.jpg"]);
  expect(list).toHaveLength(1);
});
