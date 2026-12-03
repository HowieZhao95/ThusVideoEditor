"use client";

import { createContext, useContext, useMemo } from "react";
import english from "./locales/en.json";

export type Translate = (key: string, params?: Record<string, unknown>) => string;
export type Dictionary = { [key: string]: string | Dictionary };

export function createTranslator(dictionary: Dictionary): Translate {
  return (key, params) => {
    let value: string | Dictionary | undefined = dictionary;
    for (const part of key.split(".")) value = value && typeof value === "object" ? value[part] : undefined;
    if (typeof value !== "string") return key;
    return value.replace(/\{(\w+)\}/g, (placeholder, name: string) => String(params?.[name] ?? placeholder));
  };
}
const englishText = createTranslator(english);
export const EditorTranslationContext = createContext<Translate>(englishText);

export const EditorScopedTranslationContext = createContext<((scope: string) => Translate) | undefined>(undefined);

export function useScopedI18n(scope: string): Translate {
  const scoped = useContext(EditorScopedTranslationContext);
  const translate = useContext(EditorTranslationContext);
  return useMemo(() => scoped?.(scope) ?? ((key, params) => translate(`${scope}.${key}`, params)), [scope, scoped, translate]);
}
