import { useMemo, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { VideoEditorLite } from "../src/VideoEditorLite";
import { SoundAssetReaderContext } from "../src/sound-assets";
import { configureMediaEnvironment } from "../src/media-environment";
import { EditorTranslationContext, createTranslator } from "../src/i18n";
import { createSavedConfigVideoCommands } from "../src/lib/saved-config-video-commands";
import { mapVideoSources } from "../src/lib/video-media-references";
import { openLocalProject, type LocalProject } from "./local-project";
import "../src/style.css";

const chinese = navigator.language.toLowerCase().startsWith("zh");
const copy = chinese
  ? { title: "本地工程", audio: "工程音频", saving: "正在保存", saved: "已保存在此浏览器", conflict: "另一标签页已保存更新，请重新打开工程。", failed: "保存失败，请检查浏览器存储。", failedOpen: "无法打开本地工程，请检查浏览器存储权限。" }
  : { title: "Local project", audio: "Project audio", saving: "Saving…", saved: "Saved in this browser", conflict: "Another tab saved a newer project. Reload to continue.", failed: "Save failed. Check browser storage.", failedOpen: "Could not open the local project. Check browser storage permissions." };
document.documentElement.lang = chinese ? "zh-CN" : "en";
const root = createRoot(document.getElementById("root")!);

function Workspace({ project }: { project: LocalProject }) {
  const stored = useSyncExternalStore(project.subscribe, () => project.config);
  const status = useSyncExternalStore(project.subscribe, () => project.status);
  const config = useMemo(() => mapVideoSources(stored, project.resolve), [project, stored]);
  const commands = useMemo(() => createSavedConfigVideoCommands({
    getConfig: () => mapVideoSources(project.config, project.resolve),
    onConfigChange: project.update,
    undo: project.undo, redo: project.redo, canUndo: project.canUndo, canRedo: project.canRedo,
  }), [project]);
  return <main className="flex h-dvh min-h-0 flex-col bg-background text-foreground">
    <header className="flex min-h-11 items-center gap-3 border-b border-border bg-surface-panel px-4 text-sm">
      <strong>ThusVideoEditor</strong><span className="text-muted-foreground">{copy.title}</span>
      <span className="ml-auto text-xs text-muted-foreground" role="status">{copy[status]}</span>
    </header>
    <div className="min-h-0 flex-1">
      <SoundAssetReaderContext.Provider value={project.sounds}>
        <VideoEditorLite config={config} commands={commands} onUploadBackground={project.importFile} />
      </SoundAssetReaderContext.Provider>
    </div>
  </main>;
}

async function start() {
  const project = await openLocalProject("thus-video-editor", copy.audio);
  configureMediaEnvironment({ resolve: project.resolve, normalize: project.normalize });
  const dictionary = chinese ? await import("../src/locales/zh.json") : await import("../src/locales/en.json");
  root.render(<EditorTranslationContext.Provider value={createTranslator(dictionary.default)}><Workspace project={project} /></EditorTranslationContext.Provider>);
}
void start().catch(() => root.render(<p role="alert">{copy.failedOpen}</p>));
