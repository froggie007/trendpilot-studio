import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveNewsEdition } from '../server/newsEdition.ts';

test('maps common countries, including when a city is typed first', () => {
  assert.equal(resolveNewsEdition('Winnipeg, Canada').gl, 'CA');
  assert.equal(resolveNewsEdition('Lagos, Nigeria').gl, 'NG');
  assert.equal(resolveNewsEdition('Guadalajara, México').ceid, 'MX:es-419');
  assert.equal(resolveNewsEdition('UK').gl, 'GB');
  assert.equal(resolveNewsEdition('U.S.').gl, 'US');
});

test('countries that merely contain "us" are not mistaken for the United States', () => {
  assert.equal(resolveNewsEdition('Australia').gl, 'AU');
  assert.equal(resolveNewsEdition('Austria').gl, 'US');
  assert.equal(resolveNewsEdition('Russia').gl, 'US');
});

test('blank or unknown markets fall back to a neutral default', () => {
  assert.deepEqual(resolveNewsEdition(''), { gl: 'US', hl: 'en-US', ceid: 'US:en' });
  assert.deepEqual(resolveNewsEdition('Atlantis'), { gl: 'US', hl: 'en-US', ceid: 'US:en' });
});
