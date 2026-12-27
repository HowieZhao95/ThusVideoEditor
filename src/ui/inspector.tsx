"use client";
import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { Parameter, type ParameterProps } from "./parameter";

export function PropRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="tve-row">
      <span>{label}</span>
      <div>{children}</div>
    </div>
  );
}

export function Numeric({ after, ...props }: ParameterProps & { after?: React.ReactNode }) {
  return (
    <PropRow label={props.label}>
      <Parameter {...props} />
      {after}
    </PropRow>
  );
}

export function Section({
  title,
  children,
  collapsed,
  action,
  hint,
}: {
  title: string;
  children: React.ReactNode;
  collapsed?: boolean;
  action?: React.ReactNode;
  hint?: string;
}) {
  const [open, setOpen] = useState(!collapsed);
  return (
    <section className="tve-section">
      <div className="tve-section-head">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronRight size={13} />
          {title}
          {hint && <span>{hint}</span>}
        </button>
        {action}
      </div>
      {open && <div className="tve-section-body">{children}</div>}
    </section>
  );
}

export function SegmentedControl({
  options,
  value,
  onChange,
}: {
  options: { value: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="tve-segments">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            aria-pressed={active}
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className="flex-1 rounded tabular-nums"
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
