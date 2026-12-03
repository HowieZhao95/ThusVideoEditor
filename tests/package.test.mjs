import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const manifest = new URL("../package.json", import.meta.url);

test("the React editor is installable without any product workspace packages", () => {
  assert.ok(existsSync(manifest), "the independent package manifest is missing");
  const pkg = JSON.parse(readFileSync(manifest, "utf8"));
  assert.equal(pkg.name, "@thusdesign/video-editor");
  assert.equal(pkg.license, "MIT");
  assert.notEqual(pkg.private, true);
  assert.ok(pkg.exports["."]);
  for (const [name, version] of Object.entries({
    ...pkg.dependencies, ...pkg.peerDependencies, ...pkg.devDependencies,
  })) {
    assert.doesNotMatch(name, /^@repo\//);
    assert.doesNotMatch(version, /^(workspace:|link:|file:)/);
  }
});

test("the standalone application can be built from this repository", () => {
  assert.ok(existsSync(new URL("../index.html", import.meta.url)), "missing standalone application");
  assert.ok(existsSync(new URL("../src/VideoEditorLite.tsx", import.meta.url)), "missing editor implementation");
});
