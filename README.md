# ThusVideoEditor

A multitrack React video editor that previews and exports in the browser. The standalone app stores its project and imported media on your device. It needs no account, API keys, database server or cloud renderer.

## Run locally

Use Node.js 22.12 or newer and pnpm 10.

```sh
git clone https://github.com/HowieZhao95/ThusVideoEditor.git
cd ThusVideoEditor
pnpm install --frozen-lockfile
pnpm dev
```

Open the local URL printed by Vite. Choose **Import media** to add video, audio or images. Move the playhead and press **S** to split a selected clip. Use **Export** to download MP4, WebM, WAV or MP3. Available video encoders depend on the browser and operating system. A recent desktop Chromium browser is a good starting point.

The standalone app keeps one project per browser origin in IndexedDB. Reopening the same address in the same profile restores the timeline and imported files. Export a finished file before clearing browser storage. When two tabs edit the project at once, the older revision is prevented from overwriting the saved one.

```sh
pnpm test
pnpm build
pnpm exec vite preview
```

The production app builds into `dist/`. For an offline installation, run `pnpm speech-model` before building. This verifies and stages the pinned multilingual Whisper base files (about 77 MB) in `public/models/`. Serve the resulting directory over localhost or HTTPS with the correct JSON and WebAssembly MIME types. Keep the model files together with the worker assets. Without the local files, the first transcription requests model data from Hugging Face. The editor decodes and transcribes audio in the browser. It never sends the recording to a transcription service.

## Edit in the workspace

The standalone editor has a media bin on the left, a preview in the middle, an inspector on the right and a full-width timeline below. The panel buttons let you collapse either side and restore the workspace. The bottom divider adjusts the height of the timeline.

- Drop files onto the workspace or use **Import**. Select a source to jump to it, or press **+** to reuse it. Removing a clip leaves the imported file in this browser.
- Select a clip to edit it. Drag a slider for a live preview and release to commit. Type an exact value and press Enter to apply or Escape to cancel. The arrow keys move one step and Shift moves ten. Time controls toggle between seconds and frames.
- Shift-click visual clips to apply a transform to the selection with one undo step. Locked tracks are protected. The caption style editor shows how many lines have local overrides before applying a shared style.
- Use the pencil to rename a project, layer or export. Clear the field to restore the suggested name.
- Select a video or image and open **Color**. Pick a preset or adjust exposure, contrast, highlights, shadows, temperature, tint and saturation. Hold the comparison button to see the original color. Adjustments belong to the clip and survive reopening the project. The same color transform runs in preview and export.
- Open **Speech editing** for an audio clip or use the sound tab of a video with audio. Find pauses, listen to selected sections and apply cuts together. Transcribe on this device, review the draft and insert captions before cutting. The standalone app supplies this panel via the existing `speechCuts` extension.
- Open **Export** to check output settings. MP4 uses H.264 from WebCodecs. For projects with audio, the editor prefers native AAC and loads a bundled AAC-LC WebAssembly encoder on demand if necessary. It mixes stereo audio at 48 kHz and muxes the tracks into one MP4 in the browser. When H.264 or both AAC paths are unavailable, the dialog explains the issue and offers WebM.

For a timed transcript from a host, import a JSON array of objects such as `[{"startMs":320,"endMs":1400,"text":"Good morning."}]`. Use ordered, non-overlapping source times in milliseconds. An optional `words` array per segment can provide the same fields and a confidence between 0 and 1 for filler and repeat suggestions. Local recognition produces phrase timings. Review wording and timing before applying edits.

## Embed in React

The package exposes TypeScript and TSX source for React 19 applications using Vite, Next.js or another TypeScript-aware bundler. Install the source release as a dependency:

```sh
pnpm add 'https://codeload.github.com/HowieZhao95/ThusVideoEditor/tar.gz/refs/tags/v0.1.0'
```

```tsx
import { VideoEditorLite, VideoStudioConfigSchema } from "@thusdesign/video-editor";
import "@thusdesign/video-editor/style.css";

const config = VideoStudioConfigSchema.parse({ width: 1280, height: 720, fps: 30 });

export function Editor() {
  return <div style={{ height: "100dvh" }}><VideoEditorLite config={config} /></div>;
}
```

The example above uses in-memory history. Hosts can supply a save indicator with `saveStatus` and reusable local files with `mediaFiles`. Each file has a `name`, a displayable `src` and a browser `File`. Without this list the bin derives sources from clips. Use the exported `Parameter` component in extensions for the same slider and precise input. With `fps` set, the value and limits are measured in frames. The standalone app demonstrates persistent media import and document history in `app/main.tsx` and `app/local-project.ts`. The stylesheet uses Tailwind CSS 4. Hosts with their own theme can scan the package source and supply their existing semantic color tokens. For Next.js source packages, include `@thusdesign/video-editor` in `transpilePackages`. The pitch-preserving audio worklet is a separate same-origin asset. If webpack reports that the `signalsmith-stretch` package entry is not exported for a URL dependency, enable the ESM import condition for URL assets in the host's webpack configuration:

```js
webpack(config) {
  const url = config.resolve.byDependency?.url;
  config.resolve.byDependency = {
    ...config.resolve.byDependency,
    url: { ...url, conditionNames: ["import", ...(url?.conditionNames ?? ["..."])] },
  };
  return config;
}
```

## Host integration

- The document is a `VideoStudioConfig`. Preview and export read the same document. Playback position, selection and zoom belong to the current editing session.
- For a controlled document, pass `config` and the commands returned by `createSavedConfigVideoCommands`. The host owns persistence and undo/redo. Import media through `onUploadBackground`, which returns a stable reference to the stored file.
- Resolve file references at the rendering boundary. `configureMediaEnvironment` accepts the host's normalization, resolution and read functions. The local app uses object URLs during playback and stores only relative media references in the document.
- Supply a searchable, paginated sound collection through `SoundAssetReaderContext`. Audio files belong to the host or user. Device transcription, source separation and narration controls are optional host extensions.

## License

The editor source is MIT licensed. Third-party libraries retain their own licenses. See [LICENSE](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md).
