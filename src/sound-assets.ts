"use client";

import { createContext } from "react";

export interface SoundCollection {
  id: string;
  title: string;
  totalCount?: number;
}
export interface SoundItem {
  id: string;
  title: string;
  label?: string;
  detail?: string;
  src: string;
  /** Sample-derived, unrounded duration used for insertion. */
  seconds?: number;
  /** Catalog display duration for assets with only rounded metadata. */
  displaySeconds?: number;
}
export interface SoundPage {
  items: SoundItem[];
  nextCursor?: string;
}
export interface SoundAssetReader {
  source: "platform" | "project";
  collections(query: string, cursor?: string): Promise<{ collections: SoundCollection[]; nextCursor?: string }>;
  items(collectionId: string, query: string, cursor?: string): Promise<SoundPage>;
}
export const SoundAssetReaderContext = createContext<SoundAssetReader | undefined>(undefined);

export function mergeSoundPage<T extends {id: string}>(current: T[], incoming: T[]): T[] {
  return [...new Map([...current, ...incoming].map(item => [item.id, item])).values()];
}
export function formatSoundDuration(seconds: number) {
  if (seconds < 1) return `${Math.round(seconds * 1000)}ms`;
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}
