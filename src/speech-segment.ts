export interface SpeechSegment {
  id: string;
  text: string;
  startMs: number;
  endMs: number;
  words?: { text: string; startMs: number; endMs: number; confidence?: number }[];
}
