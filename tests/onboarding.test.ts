import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeGuideSteps, shouldShowWelcome } from '../src/utils/onboarding.ts';

const base = {
  version: 3,
  business: { name: '', url: '', category: '', market: '', audience: '' },
  products: [],
  importJobs: [],
  trends: [],
  campaigns: [],
  results: [],
} as never;

test('brand-new workspace: welcome shows, no steps done', () => {
  const state = { welcomed: false, guideHidden: false, leadStepDone: false };
  assert.equal(shouldShowWelcome(base, state), true);
  assert.deepEqual(computeGuideSteps(base, false).map((s) => s.done), [false, false, false, false, false]);
});

test('existing business or already-welcomed users are not nagged', () => {
  const state = { welcomed: false, guideHidden: false, leadStepDone: false };
  const existing = { ...(base as object), business: { ...(base as any).business, name: 'Old Shop' } } as never;
  assert.equal(shouldShowWelcome(existing, state), false);
  assert.equal(shouldShowWelcome(base, { ...state, welcomed: true }), false);
});

test('steps tick off from real progress', () => {
  const ws = {
    ...(base as object),
    business: { name: 'Maria', url: '', category: 'Bakery', market: '', audience: '' },
    products: [{ id: 1 }],
    campaigns: [{ status: 'Pending review' }, { status: 'Approved for manual publishing' }],
  } as never;
  assert.deepEqual(computeGuideSteps(ws, true).map((s) => s.done), [true, true, true, true, true]);
  assert.deepEqual(computeGuideSteps(ws, false).map((s) => s.done), [true, true, true, true, false]);
});
