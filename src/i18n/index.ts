import { useCallback, useSyncExternalStore } from 'react';
import { translate, translateDefault } from './translate';
import type { Lang, TKey } from './strings';

export { LANGUAGES } from './strings';
export type { Lang, TKey } from './strings';
export { translate, translateDefault };

const STORAGE_KEY = 'trendpilot_lang_v1';
const SUPPORTED: Lang[] = ['en', 'es', 'fr'];

function detectInitial(): Lang {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored && (SUPPORTED as string[]).includes(stored)) return stored as Lang;
  } catch {
  }
  const nav = typeof navigator !== 'undefined' ? navigator.language.slice(0, 2).toLowerCase() : 'en';
  return (SUPPORTED as string[]).includes(nav) ? (nav as Lang) : 'en';
}

let current: Lang = detectInitial();
const listeners = new Set<() => void>();

if (typeof document !== 'undefined') document.documentElement.lang = current;

export function setLang(next: Lang): void {
  if (next === current) return;
  current = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
  }
  if (typeof document !== 'undefined') document.documentElement.lang = next;
  listeners.forEach((fn) => fn());
}

export function useLang(): Lang {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => current,
    () => 'en' as Lang
  );
}

export function useT() {
  const lang = useLang();
  return useCallback(
    (key: TKey, vars?: Record<string, string | number>) => translate(lang, key, vars),
    [lang]
  );
}
