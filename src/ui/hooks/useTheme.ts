import { useEffect, useState } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";

/**
 * Theme preference: `system` follows the OS (and flips live when the OS does),
 * `light` and `dark` are explicit overrides.
 *
 * The resolved theme is mirrored onto <html> as `.dark` / `.light` because the
 * design tokens are plain CSS. That mirroring lives in `useDOMTheme` and also
 * runs from the inline script in `themeInit.ts`, so there is no flash of the
 * wrong theme before React hydrates.
 */

export type ThemeName = "light" | "dark";
export type ThemePreference = ThemeName | "system";

export const SYSTEM_DARK_QUERY = "(prefers-color-scheme: dark)";

/** Page background per theme; also used for the meta theme-color / status bar. */
export const THEME_COLORS: Record<ThemeName, string> = {
  dark: "#0f0f17",
  light: "#f4f0fb",
};

export function systemTheme(): ThemeName {
  if (typeof window === "undefined" || !window.matchMedia) return "dark";
  return window.matchMedia(SYSTEM_DARK_QUERY).matches ? "dark" : "light";
}

function resolveTheme(preference: ThemePreference): ThemeName {
  return preference === "system" ? systemTheme() : preference;
}

function normalizeTheme(value: unknown): ThemePreference {
  if (value === "light" || value === "dark" || value === "system") return value;
  if (typeof value === "string" && value.endsWith("-dark")) return "dark";
  // Older builds had no system option; start those users on the system theme.
  return "system";
}

interface ThemeState {
  theme: ThemePreference;
  setTheme: (theme: ThemePreference) => void;
  /** Flips to the explicit opposite of whatever is on screen right now. */
  toggleTheme: () => void;
}

export const useTheme = create<ThemeState>()(
  persist(
    (set) => ({
      theme: "system",
      setTheme: (theme) => set({ theme }),
      toggleTheme: () =>
        set((state) => ({
          theme: resolveTheme(state.theme) === "dark" ? "light" : "dark",
        })),
    }),
    {
      name: "monai-theme",
      version: 3,
      migrate: (persisted) => {
        const state = (persisted ?? {}) as { theme?: unknown };
        return { theme: normalizeTheme(state.theme) };
      },
    },
  ),
);

/** The preference as stored (may be `system`). */
export function useThemePreference() {
  return useTheme((state) => state.theme);
}

/** What is actually on screen, following the OS when the preference is system. */
export function useResolvedTheme(): ThemeName {
  const preference = useThemePreference();
  const [system, setSystem] = useState<ThemeName>(systemTheme);

  useEffect(() => {
    if (!window.matchMedia) return;
    const query = window.matchMedia(SYSTEM_DARK_QUERY);
    const update = () => setSystem(query.matches ? "dark" : "light");
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  return preference === "system" ? system : preference;
}

/** Mirrors the resolved theme onto <html> and the status-bar colour meta. */
export function useDOMTheme(theme: ThemeName) {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", theme === "dark");
    root.classList.toggle("light", theme === "light");
    root.dataset.theme = theme;

    // Drives the iOS/Android status bar in an installed app.
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", THEME_COLORS[theme]);
  }, [theme]);
}
