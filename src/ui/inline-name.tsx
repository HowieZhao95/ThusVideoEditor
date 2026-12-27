"use client";
import { Pencil } from "lucide-react";
import { useRef, useState } from "react";
import { useVideoEditorI18n } from "../useVideoEditorI18n";

export function InlineName({ value, onChange }: { value: string; onChange: (name: string) => void }) {
  const t = useVideoEditorI18n();
  const [editing, setEditing] = useState(false);
  const cancel = useRef(false);
  return editing ? (
    <input
      autoFocus
      className="tve-name-input"
      aria-label={t("renameObject")}
      maxLength={100}
      defaultValue={value}
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter" || e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          cancel.current = e.key === "Escape";
          e.currentTarget.blur();
        }
      }}
      onBlur={(e) => {
        const next = e.currentTarget.value.trim();
        if (!cancel.current && next !== value) onChange(next);
        setEditing(false);
      }}
    />
  ) : (
    <button
      type="button"
      className="tve-name"
      title={value}
      aria-label={t("renameObject") + " " + value}
      onClick={() => {
        cancel.current = false;
        setEditing(true);
      }}
    >
      <span>{value}</span>
      <Pencil size={13} />
    </button>
  );
}
