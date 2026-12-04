/**
 * Light / dark / system colour theme. The choice lives in localStorage (`helpdesk-theme`);
 * `system` (the default) follows the OS setting. `index.html` applies the stored theme with an
 * inline script before the first paint (no flash); keep the key and logic in step with it.
 */
export const THEMES = ['light', 'dark', 'system'] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_STORAGE_KEY = 'helpdesk-theme';

const darkQuery = () => window.matchMedia('(prefers-color-scheme: dark)');

export function getTheme(): Theme {
  const stored = localStorage.getItem(THEME_STORAGE_KEY);
  return (THEMES as readonly string[]).includes(stored ?? '') ? (stored as Theme) : 'system';
}

/** Whether `theme` means dark right now (`system` asks the OS). */
export function resolvesToDark(theme: Theme): boolean {
  return theme === 'dark' || (theme === 'system' && darkQuery().matches);
}

/** Puts the `.dark` class on `<html>` (or removes it) for `theme`. */
export function applyTheme(theme: Theme): void {
  document.documentElement.classList.toggle('dark', resolvesToDark(theme));
}

/** Stores and applies a theme. `system` removes the stored choice. */
export function setTheme(theme: Theme): void {
  if (theme === 'system') localStorage.removeItem(THEME_STORAGE_KEY);
  else localStorage.setItem(THEME_STORAGE_KEY, theme);
  applyTheme(theme);
}

/**
 * While the theme is `system`, follows OS changes (e.g. automatic dark mode at sunset).
 * Returns the unsubscribe function.
 */
export function followSystemTheme(): () => void {
  const query = darkQuery();
  const onChange = () => {
    if (getTheme() === 'system') applyTheme('system');
  };
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}
