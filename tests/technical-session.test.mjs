import test from 'node:test';
import assert from 'node:assert/strict';
import { createVerifiedTechnicalClient, observeVerifiedUser } from '../js/technical-session.mjs';

const origin = 'https://ulgrfumbwjovbjzjiems.supabase.co';
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const key = 'sb_publishable_fixture';
const user = id => ({ id, email_confirmed_at: '2026-01-01', is_anonymous: false });
function fixture(handler = async () => new Response('[{"id":1}]', { headers: { 'content-range': '0-0/9' } })) {
  let session = { access_token: 'token-a', user: user(A) }, listener, config;
  const calls = [], verifications = [];
  let verify = async token => ({ data: { user: user(token === 'token-b' ? B : A) } });
  const client = { from() { return { headers: new Headers(), send(options = {}) {
    const headers = new Headers(this.headers);
    headers.set('Authorization', 'Bearer ' + (session?.access_token || key));
    new Headers(options.headers).forEach((value, name) => headers.set(name, value));
    return config.global.fetch(origin + '/rest/v1/fixture_rows', { ...options, headers });
  } }; }, auth: {
    getSession: async () => ({ data: { session } }),
    getUser: async token => { verifications.push(token); return verify(token); },
    onAuthStateChange: fn => { listener = fn; return { data: { subscription: { unsubscribe() {} } } }; }
  } };
  const verified = createVerifiedTechnicalClient((url, publicKey, options) => {
    assert.equal(url, origin); assert.equal(publicKey, key); config = options; return client;
  }, origin, key, { fetchImpl: async (...args) => { calls.push(args); return handler(...args); } });
  return { ...verified, calls, verifications,
    setVerify(fn) { verify = fn; },
    emit(event, id = A, token = 'token-a') {
      session = id ? { user: user(id), access_token: token } : null;
      listener(event, session);
    },
    request(options = {}) { return verified.client.from().send(options); },
    fetch: (...args) => config.global.fetch(...args)
  };
}

test('verifies the same-project current user and retains response/count contract', async () => {
  const f = fixture(); const result = await f.request();
  assert.deepEqual(await result.json(), [{ id: 1 }]);
  assert.equal(result.headers.get('content-range'), '0-0/9');
  assert.deepEqual(f.verifications, ['token-a']);
  const sent = f.calls[0][1];
  assert.equal(sent.headers.get('authorization'), 'Bearer token-a');
  assert.equal(sent.headers.get('apikey'), key);
  assert.equal(sent.redirect, 'error'); assert.equal(sent.cache, 'no-store');
  assert.equal(sent.headers.has('x-ol3c-generation'), false);
  f.gate.close();
});

test('signed-out callers dispatch no REST call', async () => {
  const f = fixture(); f.emit('SIGNED_OUT', null);
  await assert.rejects(f.request(), { code: 'TECHNICAL_SIGN_IN_REQUIRED' });
  assert.equal(f.calls.length, 0);
});

test('unverified, unconfirmed and anonymous Auth users dispatch no data', async () => {
  for (const value of [{ data: { user: user(B) } }, { error: { message: 'denied' } },
    { data: { user: { ...user(A), email_confirmed_at: null } } },
    { data: { user: { ...user(A), is_anonymous: true } } }]) {
    const f = fixture(); f.setVerify(async () => value);
    await assert.rejects(f.request(), { code: 'TECHNICAL_VERIFICATION_FAILED' });
    assert.equal(f.calls.length, 0);
  }
});

test('wrong projects, secret keys and out-of-scope endpoints fail closed', async () => {
  assert.throws(() => createVerifiedTechnicalClient(() => {}, 'https://wrong.supabase.co', key));
  assert.throws(() => createVerifiedTechnicalClient(() => {}, origin, 'sb_secret_example'));
  const f = fixture();
  for (const url of ['https://other.example/rest/v1/fixture_rows', origin + '/functions/v1/provider', origin + '/storage/v1/object/public/private/x'])
    await assert.rejects(f.fetch(url), { code: 'TECHNICAL_ENDPOINT_DENIED' });
  assert.equal(f.calls.length, 0);
});

test('auth transport remains nonrecursive and foreign bearer requests are rejected', async () => {
  const f = fixture(); await f.fetch(origin + '/auth/v1/user');
  assert.equal(f.verifications.length, 0);
  await assert.rejects(f.request({ headers: { Authorization: 'Bearer foreign-project-token' } }), { code: 'TECHNICAL_SESSION_CHANGED' });
  assert.equal(f.calls.length, 1);
});

test('delayed response from A cannot surface after A-B-A account changes', async () => {
  let finish; const f = fixture(async () => ({ status: 200, headers: new Headers(),
    arrayBuffer: () => new Promise(resolve => { finish = () => resolve(new TextEncoder().encode('[1]').buffer); }) }));
  const request = f.request();
  while (!finish) await new Promise(resolve => setTimeout(resolve, 0));
  f.emit('SIGNED_IN', B, 'token-b'); f.emit('SIGNED_IN', A, 'token-a'); finish();
  await assert.rejects(request, { code: 'TECHNICAL_READ_UNAVAILABLE' });
});

test('token rotation fences a retained logical lease and SDK retry cannot rebind it', async () => {
  const f = fixture(); const lease = await f.gate.begin();
  f.emit('TOKEN_REFRESHED', A, 'token-rotated');
  await assert.rejects(f.gate.assert(lease), { code: 'TECHNICAL_SESSION_CHANGED' });
  await assert.rejects(f.request({ headers: { Authorization: 'Bearer token-rotated', 'x-retry-count': '1' } }),
    { code: 'TECHNICAL_OPERATION_RESTART_REQUIRED' });
  assert.equal(f.calls.length, 0);
});

test('uncertain mutations dispatch once and never claim confirmation', async () => {
  for (const handler of [async () => { throw new Error('lost acknowledgement'); }, async () => new Response('', { status: 503 })]) {
    const f = fixture(handler);
    await assert.rejects(f.request({ method: 'POST', body: '{"value":1}' }),
      { code: 'TECHNICAL_WRITE_UNCONFIRMED', uncertain: true });
    assert.equal(f.calls.length, 1);
  }
});

test('server 403 remains a rejected response with no fallback', async () => {
  const f = fixture(async () => new Response('{"message":"denied"}', { status: 403 }));
  assert.equal((await f.request({ method: 'PATCH', body: '{}' })).status, 403);
  assert.equal(f.calls.length, 1);
  await assert.rejects(f.gate.begin(), { code: 'TECHNICAL_SESSION_PAUSED' });
});

test('pending signout stays closed until intentional resume and close is final', async () => {
  const f = fixture(); f.gate.pause();
  f.emit('TOKEN_REFRESHED', A, 'token-new');
  await assert.rejects(f.gate.begin(), { code: 'TECHNICAL_SESSION_PAUSED' });
  f.gate.resume(); const lease = await f.gate.begin(); assert.equal(lease.uid, A);
  f.gate.close(); f.gate.close();
  await assert.rejects(f.gate.assert(lease), { code: 'TECHNICAL_SESSION_CLOSED' });
});

test('verified identity observer clears presentation synchronously, outside Auth callbacks', async () => {
  const f = fixture(); const seen = [];
  const observer = observeVerifiedUser(f.gate, value => seen.push(value?.id ?? null));
  await observer.ready; assert.deepEqual(seen, [null, A]);
  f.emit('SIGNED_OUT', null);
  assert.equal(seen.at(-1), null);
  observer.close(); f.emit('SIGNED_IN', B, 'token-b');
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(seen.at(-1), null);
});


test('failed verification without an Auth event clears visible identity and holds access', async () => {
  const f = fixture(); const seen = [];
  const observer = observeVerifiedUser(f.gate, value => seen.push(value?.id ?? null));
  await observer.ready;
  f.setVerify(async () => ({ error: { message: 'revoked' } }));
  await assert.rejects(f.request(), { code: 'TECHNICAL_VERIFICATION_FAILED' });
  assert.equal(seen.at(-1), null);
  await assert.rejects(f.gate.begin(), { code: 'TECHNICAL_SESSION_PAUSED' });
  assert.equal(f.calls.length, 0);
  observer.close();
});

test('an HTTP denial clears visible identity even without an Auth event', async () => {
  const f = fixture(async () => new Response('{}', { status: 403 })); const seen = [];
  const observer = observeVerifiedUser(f.gate, value => seen.push(value?.id ?? null));
  await observer.ready;
  assert.equal((await f.request()).status, 403);
  assert.equal(seen.at(-1), null);
  observer.close();
});
