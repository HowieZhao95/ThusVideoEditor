"use client";

import { useScopedI18n as _useScopedI18n } from "./i18n";

const useScopedI18n = _useScopedI18n as (
  scope: string
) => (key: string, params?: Record<string, unknown>) => string;

export function useVideoEditorI18n() {
  return useScopedI18n("editor.timeline");
}
