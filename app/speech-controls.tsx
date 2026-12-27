import { useEffect, useRef, useState } from "react";
import { AudioLines, Captions, FileUp, Scissors, X } from "lucide-react";
import { z } from "zod";
import { useEditorState } from "../src/hooks/useEditorState";
import { captionFrameRange, captionPrefix } from "../src/lib/captions";
import { roughCutCaptions, speechPauses, spokenCutCandidates, type SpeechCandidate } from "../src/lib/speech-cut-candidates";
import { applySpeechCuts, mergeCuts, type ApplySpeechCuts } from "../src/lib/speech-timeline-edit";
import type { TimedMediaClip } from "../src/lib/speed-curve";
import type { SpeechSegment } from "../src/speech-segment";
import { formatTimecode } from "../src/Timecode";
import { useVideoEditorI18n } from "../src/useVideoEditorI18n";

const timedText = z.object({
  text: z.string().trim().min(1),
  startMs: z.number().nonnegative(),
  endMs: z.number().positive(),
});
const transcript = z.array(timedText.extend({
  words: z.array(timedText.extend({ confidence: z.number().min(0).max(1).optional() })).optional(),
})).min(1);

// Imported times are source milliseconds, just like locally transcribed segments.
async function readTranscript(file: File): Promise<SpeechSegment[]> {
  if (file.size > 5 * 1024 * 1024) throw new Error("Transcript too large");
  const raw = JSON.parse(await file.text());
  const lines = transcript.parse(Array.isArray(raw) ? raw : raw?.segments);
  return lines.map((line, index) => {
    if (line.endMs <= line.startMs || (index && line.startMs < lines[index - 1].endMs) ||
        line.words?.some(w => w.startMs < line.startMs || w.endMs > line.endMs || w.endMs <= w.startMs))
      throw new Error("Invalid transcript timing");
    return { ...line, id: "local-" + line.startMs };
  });
}

type ClipProps = { clip: TimedMediaClip };
type Job = "detect" | "recognize" | "import";
type Choice = SpeechCandidate & { checked: boolean };

export function SpeechControls({ clip }: ClipProps) {
  const { state: { config } } = useEditorState();
  const ownTrack = clip.trackId ?? ("type" in clip ? "V1" : "A1");
  const locked = !!config.tracks?.some(track => track.id === ownTrack && track.locked);
  // Retiming, replacing or switching a clip invalidates all drafts and analyses.
  const key = JSON.stringify([
    clip.id, clip.src, clip.from, clip.duration, clip.trimStart, clip.playbackRate, clip.loop,
    clip.preservePitch, clip.trackId, clip.retimeSource, config.fps, locked,
  ]);
  return <SpeechPanel key={key} clip={clip} locked={locked} />;
}

function SpeechPanel({ clip, locked }: ClipProps & { locked: boolean }) {
  const t = useVideoEditorI18n();
  const { state: { config, currentFrame }, dispatch } = useEditorState();
  const { fps } = config;
  const task = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [language, setLanguage] = useState(document.documentElement.lang.startsWith("zh") ? "zh" : "en");
  const [busy, setBusy] = useState<Job | null>(null);
  const [progress, setProgress] = useState(0);
  const [notice, setNotice] = useState("");
  const [choices, setChoices] = useState<Choice[]>([]);
  const [draft, setDraft] = useState<SpeechSegment[]>([]);
  const [timedLines, setTimedLines] = useState<SpeechSegment[]>([]);
  useEffect(() => () => { task.current?.abort(); }, []);

  const selected = choices.filter(c => c.checked);
  const ranges = mergeCuts(selected.map(({ start, end }) => ({ start, end })));
  const removed = ranges.reduce((sum, cut) => sum + cut.end - cut.start, 0);
  const validLines = draft.filter(line => line.text.trim());
  const unavailable = !!busy || !clip.src || locked;
  const seconds = (frames: number) => (frames / fps).toFixed(2) + " " + t("seconds");
  const seek = (frame: number) => {
    dispatch({ type: "SET_PLAYING", playing: false });
    dispatch({ type: "SET_FRAME", frame });
  };

  function replaceChoices(results: SpeechCandidate[], pauses: boolean) {
    setChoices(previous => [
      ...previous.filter(c => (c.kind === "speechPause") !== pauses),
      ...results.map(c => ({ ...c, checked: true })),
    ].sort((a, b) => a.start - b.start));
  }

  async function run(kind: Job, file?: File) {
    if (task.current || !clip.src || locked) return;
    const job = new AbortController();
    task.current = job;
    const { signal } = job;
    setNotice("");
    setProgress(0);
    setBusy(kind);
    try {
      if (kind === "detect") {
        const pauses = await speechPauses(clip, fps, signal);
        signal.throwIfAborted();
        replaceChoices(pauses, true);
        if (!pauses.length) setNotice(t("speechNoPauses"));
        return;
      }
      const segments = file
        ? await readTranscript(file)
        : await (await import("./transcribe")).transcribeInBrowser(clip, fps, language, signal, percent => {
            if (!signal.aborted) setProgress(percent);
          });
      signal.throwIfAborted();
      const lines = segments.filter(line => {
        const { start, end } = captionFrameRange(clip, line, fps);
        return end > start;
      });
      const existing = new Set(config.elements.map(el => el.id));
      const pending = lines.filter(line => !existing.has(captionPrefix(clip.id) + encodeURIComponent(line.id)));
      setDraft(pending);
      setTimedLines(lines);
      replaceChoices(spokenCutCandidates(lines, clip, fps), false);
      if (!lines.length) setNotice(t(file ? "speechOutside" : "noCaptionSpeech"));
      else if (!pending.length) setNotice(t("captionsReady"));
    } catch (error) {
      if (!signal.aborted) {
        const missing = error instanceof Error && /no audio track|audio track unavailable/i.test(error.message);
        setNotice(t(missing ? "speechNoTrack" : file ? "speechInvalidFile" :
          kind === "detect" ? "pauseScanFailed" : "speechModelFailed"));
      }
    } finally {
      if (task.current === job) {
        task.current = null;
        setBusy(null);
      }
    }
  }

  const cancel = () => {
    task.current?.abort();
    task.current = null;
    setBusy(null);
    setNotice("");
  };
  const insert = () => {
    if (!validLines.length || unavailable) return;
    dispatch({
      type: "ADD_RECOGNIZED_CAPTIONS", clipId: clip.id, src: clip.src,
      segments: validLines, trackName: t("captionTrack"),
    });
    setDraft([]);
    setNotice(t("captionsReady"));
  };
  const apply = () => {
    if (!removed || unavailable || draft.length) return;
    const edit: ApplySpeechCuts = {
      type: "APPLY_SPEECH_CUTS", clipId: clip.id, expected: clip, fps, id: crypto.randomUUID(),
      cuts: ranges, captions: roughCutCaptions(config, clip, timedLines, selected),
    };
    // Use the reducer's exact lock, linked-track, overlap and stale-timing checks.
    if (applySpeechCuts(config, edit) === config) {
      setNotice(t("speechBlocked"));
      return;
    }
    seek(ranges[0].start === clip.from ? clip.from : ranges[0].start - 1);
    dispatch(edit);
  };

  return (
    <section className="tve-section tve-speech" aria-label={t("speechPanel")}>
      <div className="tve-speech-header">
        <strong>{t("speechPanel")}</strong>
        <select data-speech="language" aria-label={t("captionLanguage")} disabled={unavailable || !!draft.length}
          value={language} onChange={e => setLanguage(e.target.value)}>
          <option value="zh">{t("speechChinese")}</option>
          <option value="en">{t("speechEnglish")}</option>
          <option value="">{t("detectLanguage")}</option>
        </select>
        <input ref={fileInput} data-speech="file" hidden type="file" accept=".json,application/json"
          onChange={e => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void run("import", file);
          }} />
        <button type="button" className="tve-icon" data-speech="import" title={t("speechImport")}
          aria-label={t("speechImport")} disabled={unavailable || !!draft.length} onClick={() => fileInput.current?.click()}>
          <FileUp size={15} />
        </button>
      </div>
      <div className="tve-buttons">
        <button type="button" data-speech="detect" disabled={unavailable} onClick={() => void run("detect")}>
          <AudioLines size={15} />{t("speechDetect")}
        </button>
        <button type="button" data-speech="recognize" disabled={unavailable || !!draft.length} onClick={() => void run("recognize")}>
          <Captions size={15} />{t("recognizeCaptions")}
        </button>
      </div>
      {busy && (
        <div className="tve-speech-busy">
          <div data-speech="status" role="status">
            {t(busy === "recognize" ? "speechTranscribing" : busy === "import" ? "speechReading" : "speechDetecting")}
            {progress > 0 && ` ${progress}%`}
            {busy === "recognize" && !progress && <small>{t("speechLocal")}</small>}
          </div>
          <button type="button" data-speech="cancel" onClick={cancel}>{t("cancel")}</button>
          <progress max={100} value={progress || undefined} />
        </div>
      )}
      {!busy && !notice && !draft.length && !choices.length && (
        <p className="tve-speech-hint">{t("speechLocal")}</p>
      )}
      {!busy && notice && <p data-speech="status" role="status">{notice}</p>}
      {draft.length > 0 && (
        <>
          <div className="tve-speech-header">
            <span>{t("speechReview", { count: draft.length })}</span>
            <button type="button" className="tve-icon" title={t("speechDiscard")} aria-label={t("speechDiscard")}
              data-speech="discard" onClick={() => { setDraft([]); setNotice(""); }}>
              <X size={14} />
            </button>
          </div>
          <div className="tve-speech-list">
            {draft.map((line, i) => {
              const frame = clip.from + captionFrameRange(clip, line, fps).start;
              const time = formatTimecode(frame, fps);
              return (
                <div className="tve-speech-line" key={line.id}>
                  <button type="button" data-speech="seek" title={t("seekCut")} onClick={() => seek(frame)}>{time}</button>
                  <textarea rows={1} data-speech="caption" aria-label={t("captionTrack") + " " + time}
                    value={line.text} onChange={e => setDraft(draft.map((l, j) => j === i ? { ...l, text: e.target.value } : l))} />
                </div>
              );
            })}
          </div>
          <button className="tve-speech-primary" type="button" data-speech="insert"
            disabled={unavailable || !validLines.length} onClick={insert}>
            <Captions size={15} />{t("speechInsert", { count: validLines.length })}
          </button>
        </>
      )}
      {choices.length > 0 && (
        <>
          <div className="tve-speech-header">
            <label>
              <input type="checkbox" data-speech="all" checked={selected.length === choices.length}
                ref={el => { if (el) el.indeterminate = !!selected.length && selected.length !== choices.length; }}
                onChange={e => setChoices(choices.map(c => ({ ...c, checked: e.target.checked })))} />
              {t("speechSelectAll")}
            </label>
            <span>{selected.length} / {choices.length} · {seconds(removed)}</span>
          </div>
          <div className="tve-speech-list">
            {choices.map((choice, i) => {
              const { start, end, kind, word, checked } = choice;
              const time = formatTimecode(start, fps);
              const name = t(kind) + (word ? ` · ${word}` : "");
              return (
                <div className="tve-speech-cut" key={kind + start + "-" + i} data-active={start <= currentFrame && currentFrame < end}>
                  <input type="checkbox" data-speech="cut" aria-label={name + " " + time} checked={checked}
                    onChange={e => setChoices(choices.map((c, j) => i === j ? { ...c, checked: e.target.checked } : c))} />
                  <button type="button" data-speech="seek" title={t("seekCut")} onClick={() => seek(start)}>
                    <time>{time}</time><span>{name}</span><small>{seconds(end - start)}</small>
                  </button>
                </div>
              );
            })}
          </div>
          <button className="tve-speech-primary" type="button" data-speech="apply" disabled={unavailable || !removed || !!draft.length}
            onClick={apply}>
            <Scissors size={14} />{t("applySpeechCuts")}
          </button>
          {!!draft.length && <p>{t("speechReviewFirst")}</p>}
        </>
      )}
    </section>
  );
}
