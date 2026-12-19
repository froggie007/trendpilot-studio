import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findSecrets, findTerms, parseTerms } from '../scripts/scanLib.mjs';

test('real-looking secrets are caught, placeholders are not', () => {
  assert.deepEqual(findSecrets('const k = "AIza' + 'A'.repeat(35) + '"'), ['Google API key']);
  assert.deepEqual(findSecrets('-----BEGIN PRIVATE KEY-----'), ['Private key block']);
  assert.deepEqual(findSecrets('RELAY_SYNC_SECRET=hunter2hunter2hunter2'), ['Filled-in secret setting']);
  assert.deepEqual(findSecrets('RELAY_SYNC_SECRET='), []);
  assert.deepEqual(findSecrets('GEMINI_API_KEY="MY_KEY"'), []);
  assert.deepEqual(findSecrets('const url = "https://example.com"'), []);
});

test('personal terms are matched without case sensitivity and short terms are ignored', () => {
  const terms = parseTerms(' Corner Bakery , ab ,  ');
  assert.deepEqual(terms, ['corner bakery']);
  assert.deepEqual(findTerms('Welcome to CORNER BAKERY today', terms), ['corner bakery']);
  assert.deepEqual(findTerms('nothing here', terms), []);
});
