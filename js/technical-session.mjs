// OL-3C repository preparation. Server policies still determine authorization.
// One existing Technical Auth client; no second project, anonymous data fallback,
// storage deletion, enrollment, or request replay.
export class TechnicalSessionError extends Error {
  constructor(code, uncertain = false) {
    super(code); this.name = 'TechnicalSessionError'; this.code = code;
    this.uncertain = uncertain;
  }
}
const fail = (code, uncertain) => { throw new TechnicalSessionError(code, uncertain); };
const STAMP = 'x-ol3c-generation';
const TECHNICAL = 'https://ulgrfumbwjovbjzjiems.supabase.co';
const uid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function publicKey(key) {
  if (typeof key !== 'string') return false;
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return true;
  try {
    const p = key.split('.');
    const c = JSON.parse(atob(p[1].replace(/-/g, '+').replace(/_/g, '/')));
    return p.length === 3 && c.role === 'anon' && c.ref === 'ulgrfumbwjovbjzjiems';
  } catch { return false; }
}

export function createVerifiedTechnicalClient(createClient, url, key, {
  fetchImpl = globalThis.fetch, auth = {}
} = {}) {
  if (url !== TECHNICAL || !publicKey(key) || typeof createClient !== 'function' || typeof fetchImpl !== 'function')
    fail('TECHNICAL_CONFIGURATION_INVALID');
  let client, generation = 0, lastIdentity, lastToken, closed = false, paused = false;
  const listeners = new Set(), leases = new WeakMap();
  function notify(event, changed = true, identity = null) {
    for (const listener of listeners) {
      try { listener(Object.freeze({ event, changed, uid: identity })); } catch {}
    }
  }
  function deny(code) {
    // Access rejection must also close presentation when the SDK emits no event.
    // A deliberate resume is required; observers cannot create a retry loop.
    if (!paused) { paused = true; generation++; notify(code); }
    fail(code);
  }
  async function session() {
    if (closed) fail('TECHNICAL_SESSION_CLOSED');
    if (paused) fail('TECHNICAL_SESSION_PAUSED');
    let r;
    try { r = await client.auth.getSession(); }
    catch { deny('TECHNICAL_SESSION_UNAVAILABLE'); }
    const s = r?.data?.session;
    if (r?.error || !s?.access_token || s.access_token === key ||
        !uid.test(s.user?.id || '') || s.user.is_anonymous === true)
      deny('TECHNICAL_SIGN_IN_REQUIRED');
    if (lastIdentity !== undefined && (lastIdentity !== s.user.id || lastToken !== s.access_token)) {
      generation++;
      lastIdentity = s.user.id; lastToken = s.access_token;
      notify('SESSION_CHANGED', true, s.user.id);
    }
    lastIdentity = s.user.id; lastToken = s.access_token;
    return s;
  }
  async function check(state) {
    const s = await session();
    if (state.generation !== generation || state.uid !== s.user.id || state.token !== s.access_token)
      fail('TECHNICAL_SESSION_CHANGED');
  }
  async function begin() {
    const s = await session();
    const state = { uid: s.user.id, token: s.access_token, generation };
    let result;
    try { result = await client.auth.getUser(state.token); }
    catch { await check(state); deny('TECHNICAL_VERIFICATION_FAILED'); }
    // A stale verification cannot close a newer account's presentation.
    await check(state);
    const u = result?.data?.user;
    if (result?.error || u?.id !== state.uid || u?.is_anonymous === true || !u?.email_confirmed_at)
      deny('TECHNICAL_VERIFICATION_FAILED');
    const lease = Object.freeze({ uid: u.id, user: Object.freeze({ ...u }) });
    leases.set(lease, state);
    return lease;
  }
  async function assert(lease) {
    const state = leases.get(lease);
    if (!state) fail('TECHNICAL_LEASE_REQUIRED');
    await check(state);
  }
  async function verifiedFetch(input, init = {}) {
    const target = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (target.origin !== TECHNICAL || target.username || target.password || target.hash)
      fail('TECHNICAL_ENDPOINT_DENIED');
    // Auth must use the original transport to avoid recursive verification.
    if (target.pathname.startsWith('/auth/v1/')) return fetchImpl(input, init);
    if (!/^\/rest\/v1\/(?:rpc\/)?[a-z][a-z0-9_]*$/.test(target.pathname))
      fail('TECHNICAL_ENDPOINT_DENIED');
    const method = (init.method || input?.method || 'GET').toUpperCase();
    if (!['GET', 'HEAD', 'POST', 'PATCH', 'DELETE'].includes(method)) fail('TECHNICAL_METHOD_DENIED');
    const mutation = !['GET', 'HEAD'].includes(method);
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    new Headers(init.headers).forEach((value, name) => headers.set(name, value));
    // The stamp is captured when a builder is created (or from an explicit
    // logical lease), before the SDK chooses its bearer token asynchronously.
    const expected = headers.get(STAMP);
    headers.delete(STAMP);
    if (expected === null || expected !== String(generation)) fail('TECHNICAL_SESSION_CHANGED');
    if (headers.has('x-retry-count')) fail('TECHNICAL_OPERATION_RESTART_REQUIRED');
    const lease = await begin(), state = leases.get(lease);
    if (expected !== String(state.generation)) fail('TECHNICAL_SESSION_CHANGED');
    // A builder made under a prior token must not be silently rebound.
    if (headers.get('authorization') !== 'Bearer ' + state.token)
      fail('TECHNICAL_SESSION_CHANGED');
    headers.set('apikey', key);
    await check(state);
    try {
      const response = await fetchImpl(input, { ...init, headers, credentials: 'omit', redirect: 'error', cache: 'no-store' });
      const body = method === 'HEAD' || [204, 205, 304].includes(response.status) ? null : await response.arrayBuffer();
      await check(state);
      if ([401, 403].includes(response.status)) {
        if (!paused) { paused = true; generation++; notify('TECHNICAL_ACCESS_REJECTED'); }
        return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
      }
      if (mutation && response.status >= 500) fail('TECHNICAL_WRITE_UNCONFIRMED', true);
      return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
    } catch {
      fail(mutation ? 'TECHNICAL_WRITE_UNCONFIRMED' : 'TECHNICAL_READ_UNAVAILABLE', mutation);
    } finally { leases.delete(lease); }
  }
  client = createClient(url, key, {
    auth: { ...auth, persistSession: true, autoRefreshToken: true,
      storageKey: 'sb-ulgrfumbwjovbjzjiems-auth-token' },
    db: { retry: false },
    global: { fetch: verifiedFetch }
  });
  const from = client.from?.bind(client), rpc = client.rpc?.bind(client);
  function stamp(builder, epoch) {
    // Both pinned SDK versions expose builder headers; 2.57 uses an object,
    // while 2.120 uses Headers. Derived builders retain this private stamp.
    if (!builder || !builder.headers) fail('TECHNICAL_BUILDER_UNSUPPORTED');
    if (builder.headers instanceof Headers) builder.headers.set(STAMP, String(epoch));
    else builder.headers = { ...builder.headers, [STAMP]: String(epoch) };
    return builder;
  }
  if (from) client.from = (...args) => stamp(from(...args), generation);
  if (rpc) client.rpc = (...args) => stamp(rpc(...args), generation);
  function scope(lease) {
    const state = leases.get(lease);
    if (!state || closed) fail('TECHNICAL_LEASE_REQUIRED');
    return Object.freeze({
      from: (...args) => stamp(from(...args), state.generation),
      rpc: (...args) => stamp(rpc(...args), state.generation)
    });
  }
  const subscription = client.auth.onAuthStateChange((event, next) => {
    const nextIdentity = next?.user?.id ?? null;
    const changed = event === 'SIGNED_OUT' ||
      (lastIdentity !== undefined && lastIdentity !== nextIdentity);
    if (changed || ['SIGNED_IN', 'TOKEN_REFRESHED', 'USER_UPDATED'].includes(event)) generation++;
    lastIdentity = nextIdentity; lastToken = next?.access_token ?? null;
    notify(event, changed, nextIdentity);
  });
  const gate = Object.freeze({ begin, assert, scope,
    release: lease => leases.delete(lease),
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    pause() { paused = true; generation++; notify('LOCAL_HOLD'); },
    resume() { paused = false; generation++; },
    close() { if (closed) return; closed = true; generation++; listeners.clear(); subscription?.data?.subscription?.unsubscribe(); }
  });
  return { client, gate };
}

// Do not await Auth methods inside the SDK auth callback. Invalidate rendered
// identity immediately and verify later, outside the SDK's session lock.
export function observeVerifiedUser(gate, onUser) {
  let serial = 0, stopped = false;
  const refresh = () => {
    const request = ++serial;
    onUser(null);
    return new Promise(resolve => setTimeout(resolve, 0)).then(async () => {
      if (stopped || request !== serial) return;
      let lease;
      try {
        lease = await gate.begin();
        await gate.assert(lease);
        if (!stopped && request === serial) onUser(lease.user);
      } catch { /* Signed out/unavailable: keep the closed presentation. */ }
      finally { if (lease) gate.release(lease); }
    });
  };
  const unsubscribe = gate.subscribe(({ event }) => {
    if (event !== 'INITIAL_SESSION') refresh();
  });
  const ready = refresh();
  return { ready, close() { stopped = true; serial++; unsubscribe(); } };
}
