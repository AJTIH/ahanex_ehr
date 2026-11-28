// Selectable colour schemes. "default" is the existing Phoenix palette in globals.css and sets no
// attribute; the others map to [data-color-theme] blocks in src/app/color-themes.css.
// `swatch` is [primary, background] for the picker preview only.
export const COLOR_THEME_STORAGE_KEY = "color-theme";
export const DEFAULT_COLOR_THEME = "default";

export const COLOR_THEMES = [
  {id: "default", label: "Phoenix (default)", swatch: ["#3874ff", "#f5f7fa"]},
  {id: "theme-1", label: "Monochrome", swatch: ["#171717", "#ffffff"]},
  {id: "theme-2", label: "Emerald", swatch: ["#72e3ad", "#fcfcfc"]},
  {id: "theme-3", label: "Cobalt", swatch: ["oklch(0.55 0.19 240)", "#ffffff"]},
];

export const COLOR_THEME_IDS = COLOR_THEMES.map((theme) => theme.id);
