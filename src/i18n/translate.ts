import { STRINGS, type Lang, type TKey } from './strings.ts';

export function translate(lang: Lang, key: TKey, vars?: Record<string, string | number>): string {
  let text = STRINGS[lang][key] ?? STRINGS.en[key];
  if (vars) {
    for (const [k, v] of Object.entries(vars)) text = text.split(`{${k}}`).join(String(v));
  }
  return text;
}

let defaultsIndex: Map<string, TKey> | null = null;

export function translateDefault(lang: Lang, text: string): string {
  if (lang === 'en') return text;
  if (!defaultsIndex) {
    defaultsIndex = new Map();
    for (const key of Object.keys(STRINGS.en) as TKey[]) {
      if (key.startsWith('def.') || key.startsWith('opt.')) defaultsIndex.set(STRINGS.en[key], key);
    }
  }
  const key = defaultsIndex.get(text.trim());
  return key ? translate(lang, key) : text;
}
