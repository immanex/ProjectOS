import { useSyncExternalStore } from "react";

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

/** Also read by the inline script in index.html, which sets the theme before first paint. */
export const THEME_STORAGE_KEY = "projectos-theme";

const BROWSER_BAR_COLOR: Record<ResolvedTheme, string> = { light: "#fbfafd", dark: "#14101e" };
const listeners = new Set<() => void>();

function isPreference(value: unknown): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}

function systemThemeQuery() {
  return typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
}

function readPreference(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isPreference(stored) ? stored : "light";
  } catch {
    return "light";
  }
}

let preference = readPreference();

export function resolveTheme(value: ThemePreference): ResolvedTheme {
  if (value !== "system") return value;
  return systemThemeQuery()?.matches ? "dark" : "light";
}

function applyTheme() {
  const resolved = resolveTheme(preference);
  document.documentElement.dataset.theme = resolved;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", BROWSER_BAR_COLOR[resolved]);
  listeners.forEach((listener) => listener());
}

export function setThemePreference(next: ThemePreference) {
  preference = next;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // Storage can be blocked; the choice still applies until the page closes.
  }
  applyTheme();
}

/** Applies the saved theme and keeps it in step with the system setting and other tabs. */
export function startThemeSync() {
  applyTheme();
  const onSystemChange = () => { if (preference === "system") applyTheme(); };
  const onStorage = (event: StorageEvent) => {
    if (event.key !== THEME_STORAGE_KEY && event.key !== null) return;
    preference = readPreference();
    applyTheme();
  };
  const query = systemThemeQuery();
  query?.addEventListener("change", onSystemChange);
  window.addEventListener("storage", onStorage);
  return () => {
    query?.removeEventListener("change", onSystemChange);
    window.removeEventListener("storage", onStorage);
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Needs no provider, so themed components can render on their own in tests. */
export function useTheme() {
  const current = useSyncExternalStore(subscribe, () => preference);
  const resolved = useSyncExternalStore(subscribe, () => resolveTheme(preference));
  return { preference: current, resolved, setPreference: setThemePreference };
}
