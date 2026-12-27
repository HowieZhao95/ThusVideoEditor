import { createContext } from "react";

/** A preview runs the same synchronous edit as a commit, but against a temporary document. */
export interface Gesture {
  preview: (owner: symbol, edit: () => void) => boolean;
  end: (owner: symbol, commit: boolean) => void;
}
export const GestureContext = createContext<Gesture | null>(null);
