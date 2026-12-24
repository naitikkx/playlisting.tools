/**
 * Theme helpers shared by the pre-paint script (app/layout.tsx) and uiStore.
 *
 * `data-theme` on <html> is what the CSS tokens react to. The server always
 * renders "dark"; THEME_SCRIPT corrects it from localStorage before first paint.
 */

export type Theme = "dark" | "light";

export const DEFAULT_THEME: Theme = "dark";

const STORAGE_KEY = "theme";

/** Runs inline in <head>, so it must stay dependency-free and never throw. */
export const THEME_SCRIPT = `try{if(localStorage.getItem("${STORAGE_KEY}")==="light")document.documentElement.setAttribute("data-theme","light")}catch(e){}`;

/** The theme currently applied to the document (client only). */
export function readTheme(): Theme {
  return document.documentElement.getAttribute("data-theme") === "light"
    ? "light"
    : "dark";
}

/** Apply a theme now and remember it for the next visit. */
export function applyTheme(theme: Theme): void {
  document.documentElement.setAttribute("data-theme", theme);
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // Storage blocked (e.g. private mode): the choice lasts for this page only.
  }
}
