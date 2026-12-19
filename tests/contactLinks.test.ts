import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCallUrl, buildMailtoUrl, buildWhatsAppUrl, isCallUrl, normalizePhone } from '../src/utils/contactLinks.ts';
import { buildFollowUp } from '../src/utils/followUp.ts';
import { STRINGS } from '../src/i18n/strings.ts';

test('phone numbers are cleaned and range-checked', () => {
  assert.deepEqual(normalizePhone('+1 (204) 555-0123'), { digits: '12045550123', plus: true });
  assert.equal(normalizePhone('12345'), null);
  assert.equal(normalizePhone('1'.repeat(16)), null);
  assert.equal(normalizePhone('call me'), null);
});

test('WhatsApp links use wa.me with an encoded message', () => {
  assert.equal(buildWhatsAppUrl('+234 801 234 5678'), 'https://wa.me/2348012345678');
  assert.equal(
    buildWhatsAppUrl('+52 33 1234 5678', 'Hola, ¿tienen pan?'),
    'https://wa.me/523312345678?text=Hola%2C%20%C2%BFtienen%20pan%3F'
  );
  assert.equal(buildWhatsAppUrl('nope'), null);
  assert.equal(buildWhatsAppUrl('0044 20 7946 0958'), 'https://wa.me/442079460958');
});

test('call links only allow plain phone numbers', () => {
  assert.equal(buildCallUrl('+1 204 555 0123'), 'tel:+12045550123');
  assert.equal(isCallUrl('tel:+12045550123'), true);
  assert.equal(isCallUrl('tel:+1204;rm -rf'), false);
  assert.equal(isCallUrl('javascript:alert(1)'), false);
});

test('mailto links encode special characters', () => {
  assert.equal(
    buildMailtoUrl('a@b.com', 'Hi & bye', 'Line 1\nLine 2'),
    'mailto:a%40b.com?subject=Hi%20%26%20bye&body=Line%201%0ALine%202'
  );
});

test('follow-up messages fill in names and read cleanly in every language', () => {
  for (const lang of ['en', 'es', 'fr'] as const) {
    for (const id of ['thanks', 'details', 'checkin'] as const) {
      const { subject, body } = buildFollowUp(lang, id, { name: 'Ana Lopez', business: 'Corner Bakery' });
      assert.ok(subject.includes('Corner Bakery'), `${lang}/${id} subject`);
      assert.ok(body.includes('Ana') && !body.includes('Lopez'), `${lang}/${id} first name only`);
      assert.ok(!/[{}]/.test(subject + body), `${lang}/${id} unfilled placeholder`);
    }
  }
});

test('every follow-up and link string exists in all languages', () => {
  for (const k of Object.keys(STRINGS.en)) {
    assert.ok((STRINGS.es as Record<string, string>)[k], `es missing ${k}`);
    assert.ok((STRINGS.fr as Record<string, string>)[k], `fr missing ${k}`);
  }
});

import { resolveContactLink } from '../src/utils/contactLinks.ts';

test('contact buttons resolve to safe urls and reject bad input', () => {
  assert.deepEqual(resolveContactLink('whatsapp', '+234 801 234 5678', ' Hello '), {
    kind: 'whatsapp',
    url: 'https://wa.me/2348012345678?text=Hello',
    phone: '+2348012345678',
    message: 'Hello',
  });
  assert.deepEqual(resolveContactLink('call', '(204) 555-0123', ''), {
    kind: 'call',
    url: 'tel:2045550123',
    phone: '2045550123',
  });
  assert.equal(resolveContactLink('whatsapp', 'abc', ''), null);
  assert.equal(resolveContactLink('payment', '+1 204 555 0123', ''), null);
  assert.equal(resolveContactLink('call', '+1 204 555 0123;evil', '')?.url, 'tel:+12045550123');
});
