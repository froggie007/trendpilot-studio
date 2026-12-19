import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRoutineDraft, planWeek, ROUTINE_FORMATS } from '../src/utils/weeklyRoutine.ts';
import { polishDrafts } from '../src/utils/routinePolish.ts';

function product(id: number, over: object = {}) {
  return {
    id,
    name: `Item ${id}`,
    url: 'https://shop.example/item',
    price: '10',
    type: 'Handmade soap',
    facts: 'Made in small batches. Uses plant oils. Ships worldwide.',
    limits: '',
    sourceType: 'manual',
    approvedForMarketing: true,
    createdAt: '',
    updatedAt: '',
    ...over,
  } as never;
}

const TODAY = '2026-12-15';

test('no products or zero posts gives an empty plan', () => {
  assert.deepEqual(planWeek({ products: [], campaigns: [] }, 3, TODAY), []);
  assert.deepEqual(planWeek({ products: [product(1)], campaigns: [] }, 0, TODAY), []);
});

test('three posts are spread across the next week on different days', () => {
  const plan = planWeek({ products: [product(1), product(2)], campaigns: [] }, 3, TODAY);
  assert.equal(plan.length, 3);
  assert.deepEqual(plan.map((s) => s.scheduledFor), ['2026-12-16', '2026-12-18', '2026-12-20']);
  assert.equal(new Set(plan.map((s) => s.format)).size, 3);
});

test('products with fewer drafts are picked first, and approved ones are preferred', () => {
  const campaigns = [{ productId: 1, format: 'Myth vs fact', scheduledFor: undefined }] as never;
  const plan = planWeek({ products: [product(1), product(2), product(3, { approvedForMarketing: false })], campaigns }, 2, TODAY);
  assert.deepEqual(plan.map((s) => s.productId).sort(), [1, 2]);
  assert.equal(plan.find((s) => s.productId === 3), undefined);
  const first = planWeek({ products: [product(1), product(2)], campaigns }, 1, TODAY);
  assert.equal(first[0].productId, 2);
});

test('days that already have a scheduled post are avoided, and one product never repeats a format in a week', () => {
  const campaigns = [{ productId: 1, format: 'x', scheduledFor: '2026-12-16' }] as never;
  const plan = planWeek({ products: [product(1)], campaigns }, 7, TODAY);
  assert.equal(plan.length, 7);
  assert.equal(new Set(plan.map((s) => s.format)).size, ROUTINE_FORMATS.length);
  const single = planWeek({ products: [product(1)], campaigns }, 2, TODAY);
  assert.ok(!single.some((s) => s.scheduledFor === '2026-12-16'));
});

test('shuffling changes the plan', () => {
  const ws = { products: [product(1), product(2), product(3)], campaigns: [] };
  assert.notDeepEqual(planWeek(ws, 3, TODAY, 0), planWeek(ws, 3, TODAY, 1));
});

test('drafts are pending review, use the product facts, and carry safety notices', () => {
  const slot = { productId: 1, productName: 'Item 1', format: 'FAQ / answer a comment', platform: 'Facebook', scheduledFor: '2026-12-16' };
  const safe = buildRoutineDraft(slot, product(1), { name: 'Corner Shop' }, 'en', new Date('2026-12-15T10:00:00Z'));
  assert.equal(safe.status, 'Pending review');
  assert.ok(safe.hook.includes('Item 1'));
  assert.ok(safe.caption.includes('• Made in small batches.'));
  assert.ok(safe.destinationUrl?.includes('utm_source=facebook'));
  assert.deepEqual(safe.claimNotices, []);
  assert.ok(!safe.caption.includes('Disclosure'));

  const risky = buildRoutineDraft(slot, product(1, { facts: 'This cures everything. Totally natural.', limits: 'natural' }), { name: 'Corner Shop' }, 'en', new Date());
  assert.ok(risky.claimNotices.length >= 2);
  assert.equal(risky.status, 'Pending review');
});

test('affiliate businesses get the disclosure line, and the post language follows the choice', () => {
  const slot = { productId: 1, productName: 'Item 1', format: 'Behind the scenes', platform: 'TikTok', scheduledFor: '2026-12-16' };
  const d = buildRoutineDraft(slot, product(1), { name: 'Tienda', affiliateParam: 'ref=abc' }, 'es', new Date());
  assert.ok(d.caption.includes('Aviso: enlace de afiliado'));
  assert.ok(d.hook.includes('Un vistazo'));
  assert.ok(d.destinationUrl?.includes('ref=abc'));
});

test('AI polish merges results, re-checks claims, and stops spending after the first failure', async () => {
  const slots = [1, 2, 3].map((n) => ({ productId: 1, productName: 'Item 1', format: ROUTINE_FORMATS[n].format, platform: 'Facebook', scheduledFor: `2026-12-1${6 + n}` }));
  const drafts = slots.map((s) => buildRoutineDraft(s, product(1), { name: 'Shop' }, 'en', new Date()));
  let calls = 0;
  const generate = async () => {
    calls += 1;
    if (calls === 2) throw new Error('quota reached');
    return { conceptSummary: 'c', hook: 'New hook', script: 's', caption: 'This cures colds', hashtags: '#Nice #cures', factsUsed: ['f'], selfCheckNotes: ['ok'], model: 'm' };
  };
  const business = { name: 'Shop', market: '', category: '', audience: '' };
  const result = await polishDrafts(drafts, [product(1)], business, generate as never);
  assert.equal(calls, 2);
  assert.equal(result.polished, 1);
  assert.equal(result.skippedReason, 'quota reached');
  assert.equal(result.drafts[0].hook, 'New hook');
  assert.equal(result.drafts[0].generationMode, 'agent');
  assert.ok(result.drafts[0].claimNotices.length > 0);
  assert.ok(!result.drafts[0].hashtags.includes('#cures'));
  assert.equal(result.drafts[1].generationMode, 'template');
  assert.equal(result.drafts[2].generationMode, 'template');
});

test('the chosen post language is passed to the AI polish request', async () => {
  const slot = { productId: 1, productName: 'Item 1', format: ROUTINE_FORMATS[0].format, platform: 'Facebook', scheduledFor: '2026-12-16' };
  const drafts = [buildRoutineDraft(slot, product(1), { name: 'Shop' }, 'fr', new Date())];
  let seen = '';
  const generate = async (payload: { language?: string }) => {
    seen = payload.language || '';
    return { conceptSummary: 'c', hook: 'h', script: 's', caption: 'c', hashtags: '#Ok', factsUsed: [], selfCheckNotes: [], model: 'm' };
  };
  await polishDrafts(drafts, [product(1)], { name: 'Shop', market: '', category: '', audience: '' }, generate as never, 'fr');
  assert.equal(seen, 'fr');
});
