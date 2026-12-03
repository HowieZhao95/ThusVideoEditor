"use client";

/**
 * useEditorExternalSync
 *
 * Selection-sync effects shared by the bottom timeline (VideoEditor) and the
 * right-side properties panel (VideoPropertiesSidebar). Config no longer syncs
 * through here — in canvas-backed mode it is a read-only projection of the
 * tldraw document and edits flow through VideoEditorCommands.
 *
 * Must be called inside an EditorProvider / ControlledEditorProvider.
 */

import { useEffect, useRef } from "react";
import { useEditorState } from "./useEditorState";

/**
 * Sync external canvas selection → timeline/properties highlight.
 * Resolves group membership the same way the canvas does.
 *
 * The config is in deps on purpose: a freshly created shape (duplicate/split)
 * gets canvas-selected BEFORE the projection contains it. Resolution must
 * retry when the projection catches up — bailing once and never re-running
 * left the panel editing the previously selected element. Deselection (null)
 * only acts when the prop itself changed, so projection updates can't clear
 * a selection the user just made.
 */
export function useExternalSelectionSync(
  selectedShapeId: string | null | undefined
) {
  const { state, dispatch } = useEditorState();
  const prevShapeIdRef = useRef(selectedShapeId);
  useEffect(() => {
    const propChanged = prevShapeIdRef.current !== selectedShapeId;
    prevShapeIdRef.current = selectedShapeId;
    if (selectedShapeId === undefined) return; // prop not provided
    if (selectedShapeId === null) {
      if (propChanged && (state.selectedElementId || state.selectedGroupId)) {
        dispatch({ type: "SELECT_ELEMENT", elementId: null });
      }
      return;
    }
    const group = (state.config.groups ?? []).find(
      (g) => g.id === selectedShapeId
    );
    if (group) {
      if (state.selectedGroupId !== group.id) {
        dispatch({ type: "SELECT_GROUP", groupId: group.id });
      }
      return;
    }
    const el = state.config.elements.find((e) => e.id === selectedShapeId);
    if (el) {
      if (state.selectedElementId !== el.id) {
        dispatch({ type: "SELECT_ELEMENT", elementId: el.id });
      }
      return;
    }
    // Shape might be a child of a group
    for (const g of state.config.groups ?? []) {
      if (g.childIds.includes(selectedShapeId)) {
        if (state.selectedGroupId !== g.id) {
          dispatch({ type: "SELECT_GROUP", groupId: g.id });
        }
        return;
      }
    }
  }, [
    selectedShapeId,
    state.config.elements,
    state.config.groups,
    state.selectedElementId,
    state.selectedGroupId,
    dispatch,
  ]);
}

/**
 * Fire onSelectionChange when INTERNAL selection changes (timeline click).
 * Skips when the change came from external selectedShapeId sync (loop guard).
 * Used only by the bottom timeline — the right sidebar does not emit selection.
 */
export function useInternalSelectionNotify(
  selectedShapeId: string | null | undefined,
  onSelectionChange?: (
    selectedId: string | null,
    kind: "element" | "group" | null
  ) => void
) {
  const { state } = useEditorState();
  const onSelectionChangeRef = useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;
  const lastExternalShapeIdRef = useRef(selectedShapeId);

  // biome-ignore lint/correctness/useExhaustiveDependencies: notify only on internal selection change
  useEffect(() => {
    if (selectedShapeId !== lastExternalShapeIdRef.current) {
      lastExternalShapeIdRef.current = selectedShapeId;
      return;
    }
    if (!onSelectionChangeRef.current) return;
    if (state.selectedGroupId) {
      onSelectionChangeRef.current(state.selectedGroupId, "group");
    } else if (state.selectedElementId) {
      onSelectionChangeRef.current(state.selectedElementId, "element");
    } else {
      onSelectionChangeRef.current(null, null);
    }
  }, [state.selectedElementId, state.selectedGroupId]);
}
