import assert from 'node:assert/strict';
import { test } from 'node:test';
import { translateDefault } from '../src/i18n/translate.ts';
import { STRINGS } from '../src/i18n/strings.ts';

test('standard form wording is translated, custom wording is left alone', () => {
  assert.equal(translateDefault('es', 'Send inquiry'), 'Enviar consulta');
  assert.equal(translateDefault('fr', 'Subscribe'), 'S’abonner');
  assert.equal(translateDefault('es', 'Order my custom cake'), 'Order my custom cake');
  assert.equal(translateDefault('en', 'Send inquiry'), 'Send inquiry');
});

test('every default phrase has a translation in every language', () => {
  const defs = Object.keys(STRINGS.en).filter((k) => k.startsWith('def.'));
  assert.ok(defs.length >= 14);
  for (const k of defs) {
    for (const lang of ['es', 'fr'] as const) {
      assert.notEqual((STRINGS[lang] as Record<string, string>)[k], (STRINGS.en as Record<string, string>)[k], `${lang} ${k} untranslated`);
    }
  }
});
