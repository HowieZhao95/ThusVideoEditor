const apple = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const modifier = apple ? "⌘" : "Ctrl";

export const editorShortcuts = {
  split: "S",
  undo: modifier + " + Z",
  redo: modifier + " + Shift + Z",
  duplicate: modifier + " + D",
  delete: apple ? "⌫" : "Del",
};

const overlay =
  "[aria-modal=true], [role=dialog], [role=alertdialog], [role=menu], [role=listbox], [data-slot=popover-content]";

/** Portalled menus and dialogs can own focus even without aria-modal, including during opening. */
export function ownsEditorKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing) return true;
  const target = event.target;
  if (!(target instanceof HTMLElement)) return true;
  if (target === document.body && document.querySelector(overlay)) return true;
  return !!(
    target.isContentEditable ||
    target.closest("input, textarea, select, [role=textbox], [role=slider], [role=spinbutton], " + overlay) ||
    (event.key === " " && target.closest("button, a, [role=button]"))
  );
}
