import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyTheme, followSystemTheme, getTheme, setTheme, THEME_STORAGE_KEY } from './theme';

/** Fakes the OS colour scheme; returns a function that flips it and fires the change event. */
function osPrefersDark(dark: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    matches: dark,
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  };
  vi.stubGlobal('matchMedia', () => query);
  return (next: boolean) => {
    query.matches = next;
    listeners.forEach((fn) => fn());
  };
}

const isDark = () => document.documentElement.classList.contains('dark');

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('theme', () => {
  it('defaults to system, ignoring an unknown stored value', () => {
    expect(getTheme()).toBe('system');
    localStorage.setItem(THEME_STORAGE_KEY, 'purple');
    expect(getTheme()).toBe('system');
  });

  it('stores and applies an explicit choice', () => {
    osPrefersDark(false);

    setTheme('dark');
    expect(isDark()).toBe(true);
    expect(getTheme()).toBe('dark');

    setTheme('light');
    expect(isDark()).toBe(false);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  });

  it('follows the OS when set to system, and forgets the stored choice', () => {
    osPrefersDark(true);
    setTheme('light');

    setTheme('system');

    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(isDark()).toBe(true);
  });

  it('tracks OS changes only while the theme is system', () => {
    const flip = osPrefersDark(false);
    applyTheme('system');
    const stop = followSystemTheme();

    flip(true);
    expect(isDark()).toBe(true);

    setTheme('light');
    flip(true);
    expect(isDark()).toBe(false);

    stop();
  });
});
