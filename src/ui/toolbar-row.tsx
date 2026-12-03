import { createContext, useContext, type ComponentProps, type ReactNode } from "react";
import { cn } from "./classnames";

export const ToolbarCompactContext = createContext(false);

const useToolbarCompact = () => useContext(ToolbarCompactContext);

export type ToolbarPillProps = Omit<ComponentProps<"div">, "children"> & {
  children: ReactNode;
  compact?: boolean;
  surface?: "floating" | "panel";
};

export function ToolbarPill({
  children,
  className,
  compact = false,
  surface = "floating",
  ...props
}: ToolbarPillProps) {
  const isPanelSurface = surface === "panel";
  return (
    <ToolbarCompactContext.Provider value={compact}>
      <div
        className={cn(
          "mx-auto flex w-max min-w-fit items-center border",
          isPanelSurface
            ? "border-border-strong bg-surface-raised"
            : "border-border/40 bg-background/90 shadow-2xl shadow-black/10 backdrop-blur-xl",
          compact ? "gap-1.5 rounded-xl p-1.5" : "gap-2 rounded-2xl p-2",
          isPanelSurface && compact && "gap-0.5 rounded-lg p-0.5",
          className
        )}
        data-toolbar-density={compact ? "compact" : "regular"}
        data-toolbar-pill
        {...props}
      >
        {children}
      </div>
    </ToolbarCompactContext.Provider>
  );
}

/**
 * Full-width content toolbar. The inner strip fills a wide host, but retains
 * its intrinsic width so every group scrolls together in a narrow host.
 */
export function ContentToolbarRow({
  children,
  className,
  compact = true,
  end,
  ...props
}: Omit<ToolbarPillProps, "children" | "surface"> & {
  children?: ReactNode;
  end?: ReactNode;
}) {
  return (
    <ToolbarCompactContext.Provider value={compact}>
      <div
        className={cn(
          "min-w-0 max-w-full shrink-0 overflow-x-auto overscroll-x-contain [scrollbar-width:thin]",
          className
        )}
        data-content-toolbar
        {...props}
      >
        <div className="flex w-max min-w-full flex-nowrap items-center gap-2 whitespace-nowrap p-1">
          {children}
          {end ? (
            <div
              className="ml-auto flex shrink-0 items-center gap-2"
              data-content-toolbar-end
            >
              {end}
            </div>
          ) : null}
        </div>
      </div>
    </ToolbarCompactContext.Provider>
  );
}

export function ContentToolbarGroup({
  compact,
  className,
  ...props
}: ToolbarPillProps) {
  const inheritedCompact = useToolbarCompact();
  return (
    <ToolbarPill
      {...props}
      className={cn("mx-0 shrink-0", className)}
      compact={compact ?? inheritedCompact}
    />
  );
}
