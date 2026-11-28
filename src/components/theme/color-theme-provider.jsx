"use client";

import {createContext, useCallback, useContext, useSyncExternalStore} from "react";
import {COLOR_THEME_IDS, COLOR_THEME_STORAGE_KEY, DEFAULT_COLOR_THEME} from "@/constants/color-themes";

const ColorThemeContext = createContext({colorTheme: DEFAULT_COLOR_THEME, setColorTheme: () => {}});

// The attribute on <html> is the source of truth (set before paint by the inline script from
// ColorThemeScript, so there is no flash); this store just mirrors it into React.
const listeners = new Set();

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot() {
  return document.documentElement.dataset.colorTheme || DEFAULT_COLOR_THEME;
}

function getServerSnapshot() {
  return DEFAULT_COLOR_THEME;
}

export function ColorThemeProvider({children}) {
  const colorTheme = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const setColorTheme = useCallback((next) => {
    if (!COLOR_THEME_IDS.includes(next)) return;
    if (next === DEFAULT_COLOR_THEME) delete document.documentElement.dataset.colorTheme;
    else document.documentElement.dataset.colorTheme = next;
    try {
      localStorage.setItem(COLOR_THEME_STORAGE_KEY, next);
    } catch {
      // storage unavailable (private mode) — the choice still applies for this session
    }
    listeners.forEach((listener) => listener());
  }, []);

  return <ColorThemeContext.Provider value={{colorTheme, setColorTheme}}>{children}</ColorThemeContext.Provider>;
}

export function useColorTheme() {
  return useContext(ColorThemeContext);
}

// Runs in <head> before first paint, restoring the saved scheme. Static content only.
const script = `try{var t=localStorage.getItem(${JSON.stringify(COLOR_THEME_STORAGE_KEY)});if(t&&${JSON.stringify(COLOR_THEME_IDS)}.indexOf(t)>-1&&t!==${JSON.stringify(DEFAULT_COLOR_THEME)})document.documentElement.dataset.colorTheme=t}catch(e){}`;

export function ColorThemeScript({nonce}) {
  return <script nonce={nonce} dangerouslySetInnerHTML={{__html: script}} />;
}
