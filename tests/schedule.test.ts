import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDaysIso, buildIcs, buildPostText, dueCount, groupSchedule, normalizeTime } from '../src/utils/schedule.ts';

function post(id: number, scheduledFor: string | undefined, approved = true, extra: object = {}) {
  return {
    id,
    brand: 'Shop',
    product: `Product ${id}`,
    goal: '',
    format: '',
    hook: 'Hook',
    script: '',
    caption: 'Fresh, handmade; come see',
    hashtags: '#fresh',
    status: approved ? 'Approved for manual publishing' : 'Pending review',
    created: '',
    facts: '',
    insight: '',
    cta: '',
    claimNotices: [],
    scheduledFor,
    platform: 'Instagram',
    ...extra,
  } as never;
}

test('date math is calendar-safe across month ends and leap years', () => {
  assert.equal(addDaysIso('2026-12-31', 1), '2027-01-01');
  assert.equal(addDaysIso('2028-02-28', 1), '2028-02-29');
  assert.equal(addDaysIso('2026-03-01', -1), '2026-02-28');
});

test('posts are grouped into overdue, today, next 7 days and needs-approval', () => {
  const today = '2026-12-15';
  const campaigns = [
    post(1, '2026-12-10'),
    post(2, '2026-12-15'),
    post(3, '2026-12-20'),
    post(4, '2026-12-23'),
    post(10, '2026-12-22'),
    post(5, '2026-12-16', false),
    post(6, undefined),
    post(7, '2026-12-14'),
    post(8, '2026-01-01'),
    post(9, 'not-a-date'),
  ];
  const g = groupSchedule(campaigns, new Set([7]), today);
  assert.deepEqual(g.overdue.map((c) => c.id), [1]);
  assert.deepEqual(g.today.map((c) => c.id), [2]);
  assert.deepEqual(g.next.map((c) => c.id), [3, 10]);
  assert.deepEqual(g.needsApproval.map((c) => c.id), [5]);
  assert.equal(dueCount(g), 2);
});

test('post text combines caption, hashtags and the best link', () => {
  const c = post(1, '2026-12-15', true, { trackedShortUrl: 'https://x.co/r/abc', destinationUrl: 'https://x.co' });
  assert.equal(buildPostText(c), 'Fresh, handmade; come see\n\n#fresh\n\nhttps://x.co/r/abc');
});

test('calendar file is valid: CRLF, escaped text, alarms, folded lines, only upcoming approved posts', () => {
  const now = new Date('2026-12-15T15:00:00Z');
  const ics = buildIcs(
    [
      post(1, '2026-12-16'),
      post(2, '2026-12-10'),
      post(3, '2026-12-17', false),
      post(4, '2026-12-18', true, { caption: 'é'.repeat(200) }),
    ],
    { now, time: '08:30', calendarName: 'My posts, plan', postedIds: new Set() }
  );
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n'));
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 2);
  assert.ok(ics.includes('DTSTART:20261216T083000'));
  assert.ok(ics.includes('DTEND:20261216T090000'));
  assert.ok(ics.includes('X-WR-CALNAME:My posts\\, plan'));
  assert.ok(ics.includes('Fresh\\, handmade\\; come see'));
  assert.ok(ics.includes('TRIGGER:PT0S'));
  const encoder = new TextEncoder();
  for (const line of ics.split('\r\n')) assert.ok(encoder.encode(line).length <= 75, `line too long: ${line.length}`);
});

test('reminder time is sanitized', () => {
  assert.equal(normalizeTime('7:05'), '07:05');
  assert.equal(normalizeTime('99:99'), '23:59');
  assert.equal(normalizeTime('soon'), '09:00');
});
