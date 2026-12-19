import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STRINGS } from '../src/i18n/strings.ts';

test('every language has every key, with no empty strings', () => {
  const keys = Object.keys(STRINGS.en);
  for (const lang of ['es', 'fr'] as const) {
    assert.deepEqual(Object.keys(STRINGS[lang]).sort(), [...keys].sort(), lang);
    for (const [k, v] of Object.entries(STRINGS[lang])) assert.ok(v.trim().length > 0, `${lang}:${k}`);
  }
});

test('placeholders like {done} are preserved in every translation', () => {
  for (const [k, en] of Object.entries(STRINGS.en)) {
    const tokens = en.match(/\{\w+\}/g) ?? [];
    for (const lang of ['es', 'fr'] as const) {
      for (const token of tokens) {
        assert.ok((STRINGS[lang] as Record<string, string>)[k].includes(token), `${lang}:${k} lost ${token}`);
      }
    }
  }
});

test('option and default phrases are unique so lookups never collide', () => {
  const seen = new Map<string, string>();
  for (const [key, value] of Object.entries(STRINGS.en)) {
    if (!key.startsWith('def.') && !key.startsWith('opt.')) continue;
    assert.equal(seen.has(value), false, `${key} duplicates ${seen.get(value)}`);
    seen.set(value, key);
  }
});
