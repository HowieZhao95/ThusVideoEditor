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

The production app builds into `dist/`. Serve those files from any static web server.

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

The example above uses in-memory history. The standalone app demonstrates persistent media import and document history in `app/main.tsx` and `app/local-project.ts`. The stylesheet uses Tailwind CSS 4. Hosts with their own theme can scan the package source and supply their existing semantic color tokens. For Next.js source packages, include `@thusdesign/video-editor` in `transpilePackages`. The pitch-preserving audio worklet is a separate same-origin asset. If webpack reports that the `signalsmith-stretch` package entry is not exported for a URL dependency, enable the ESM import condition for URL assets in the host's webpack configuration:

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
