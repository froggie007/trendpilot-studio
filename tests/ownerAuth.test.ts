import assert from 'node:assert/strict';
import { test } from 'node:test';
import os from 'node:os';
import path from 'node:path';

process.env.TRENDPILOT_DATA_DIR = path.join(os.tmpdir(), `tp-test-${process.pid}`);
process.env.RELAY_SYNC_SECRET = 'correct horse battery staple';
process.env.RELAY_SESSION_SECRET = 'test-signing-secret';

const auth = await import('../server/relayAuth.ts');

function fakeReq(headers: Record<string, string> = {}, method = 'GET') {
  return { headers, method, ip: '1.2.3.4', socket: { remoteAddress: '1.2.3.4' } } as never;
}

function fakeRes() {
  const out = { status: 0, body: undefined as unknown };
  const res = {
    status(code: number) {
      out.status = code;
      return res;
    },
    json(body: unknown) {
      out.body = body;
      return res;
    },
  };
  return { res: res as never, out };
}

test('requireOwner rejects requests without a token', () => {
  const { res, out } = fakeRes();
  let called = false;
  auth.requireOwner(fakeReq(), res, () => (called = true));
  assert.equal(called, false);
  assert.equal(out.status, 401);
});

test('requireOwner rejects forged and tampered tokens', () => {
  for (const bad of ['Bearer abc.def', 'Bearer x', 'Basic zzz', 'Bearer ']) {
    const { res, out } = fakeRes();
    let called = false;
    auth.requireOwner(fakeReq({ authorization: bad }), res, () => (called = true));
    assert.equal(called, false, bad);
    assert.equal(out.status, 401, bad);
  }
});

test('wrong passphrase fails, right passphrase opens the gate', async () => {
  await assert.rejects(() => auth.loginSyncPassphrase('wrong', fakeReq()));
  const { token } = await auth.loginSyncPassphrase('correct horse battery staple', fakeReq());
  let called = false;
  const { res } = fakeRes();
  auth.requireOwner(fakeReq({ authorization: `Bearer ${token}` }), res, () => (called = true));
  assert.equal(called, true);

  const tampered = `${token.slice(0, -2)}xx`;
  const second = fakeRes();
  let calledAgain = false;
  auth.requireOwner(
    fakeReq({ authorization: `Bearer ${tampered}` }),
    second.res,
    () => (calledAgain = true)
  );
  assert.equal(calledAgain, false);
});

test('preview tokens are bound to one slug and reject junk', () => {
  const token = auth.issuePreviewToken('my-page');
  assert.equal(auth.verifyPreviewToken('my-page', token), true);
  assert.equal(auth.verifyPreviewToken('other-page', token), false);
  assert.equal(auth.verifyPreviewToken('my-page', '1'), false);
  assert.equal(auth.verifyPreviewToken('my-page', undefined), false);
  assert.equal(auth.verifyPreviewToken('my-page', `${Date.now() - 1000}.abc`), false);
});
