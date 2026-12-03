export const POPUP_OVERLAY_CLASS =
  "bg-black/25 backdrop-blur-[2px]"

// Glass opacity stays put (light 60%, dark 40%). A light canvas behind 40%
// dark glass washes the surface to mid-gray, so legibility comes from the
// glyphs: white text plus a dark four-way shadow in dark mode, darker text
// plus a light shadow in light mode. text-shadow does not inherit, so the
// same shadow is set on the surface and on every descendant.
const POPUP_TEXT_SHADOW_LIGHT =
  "0_1px_1px_rgba(255,255,255,0.95),0_-1px_1px_rgba(255,255,255,0.95),1px_0_1px_rgba(255,255,255,0.95),-1px_0_1px_rgba(255,255,255,0.95),0_0_3px_rgba(255,255,255,0.85)"
const POPUP_TEXT_SHADOW_DARK =
  "0_1px_1px_rgba(0,0,0,0.95),0_-1px_1px_rgba(0,0,0,0.95),1px_0_1px_rgba(0,0,0,0.95),-1px_0_1px_rgba(0,0,0,0.95),0_0_3px_rgba(0,0,0,0.9)"

export const POPUP_SURFACE_CLASS =
  `border border-black/10 bg-background/60 shadow-[0_18px_60px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-[20px] supports-[backdrop-filter]:bg-background/60 [--muted-foreground:oklch(0.32_0_0)] [text-shadow:${POPUP_TEXT_SHADOW_LIGHT}] [&_*]:[text-shadow:${POPUP_TEXT_SHADOW_LIGHT}] dark:border-white/10 dark:bg-background/40 dark:[--muted-foreground:oklch(0.985_0_0)] dark:supports-[backdrop-filter]:bg-background/40 dark:[text-shadow:${POPUP_TEXT_SHADOW_DARK}] dark:[&_*]:[text-shadow:${POPUP_TEXT_SHADOW_DARK}]`

export const POPUP_SURFACE_ROUNDED_CLASS = "rounded-2xl"

export const POPUP_CONTROL_CLASS =
  "border-black/10 bg-background/35 backdrop-blur-[2px] supports-[backdrop-filter]:bg-background/25 dark:border-white/10"

export const POPUP_DIVIDER_CLASS = "border-black/10 dark:border-white/10"

// Labels drawn on the glass. Light mode uses a solid dark gray; dark mode
// uses white. The shadow matches the surface so the glyphs stay readable
// when the canvas behind the glass is the opposite tone.
export const POPUP_MUTED_TEXT_CLASS =
  `text-[oklch(0.32_0_0)] [text-shadow:${POPUP_TEXT_SHADOW_LIGHT}] dark:text-[oklch(0.985_0_0)] dark:[text-shadow:${POPUP_TEXT_SHADOW_DARK}]`
