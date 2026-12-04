import { createVerifiedTechnicalClient, observeVerifiedUser } from './technical-session.mjs';

const copy = value => JSON.parse(JSON.stringify(value));
const fail = code => { throw Object.assign(new Error(code), { code }); };

// Repository-only compatibility preparation. Local recovery never grants access
// or attributes old shared rows to the newly signed-in account.
export function createStudyAccess({ createClient, url, key, storage, prefix, tables,
  fetchImpl = globalThis.fetch }) {
  const { client, gate } = createVerifiedTechnicalClient(createClient, url, key, { fetchImpl });
  const listeners = new Set(), permitted = new Set(tables), volatile = new Map();
  let current = null, epoch = 0, notice = '';
  function notify(user, message = notice) {
    current = user; notice = message; epoch++;
    for (const listener of listeners) { try { listener({ user: current, notice, epoch }); } catch { /* Other listeners still close. */ } }
  }
  function inform(message) {
    notice = message;
    for (const listener of listeners) { try { listener({ user: current, notice, epoch }); } catch { /* Retained. */ } }
  }
  const observer = observeVerifiedUser(gate, user => notify(user,
    user ? 'Technical account verified.' : 'Technical access is held. Local writing and pending results are retained.'));
  function entries(kind, owner) {
    const values = [];
    try {
      const keys = [];
      for (let index = 0; index < storage.length; index++) {
        const item = storage.key(index); if (item?.startsWith(prefix + ':')) keys.push(item);
      }
      for (const key of keys) {
        const entry = JSON.parse(storage.getItem(key) || 'null');
        if (!entry || entry.version !== 1) fail('TECHNICAL_RECOVERY_REQUIRED');
        if (entry.kind === kind && entry.owner === owner) values.push(entry);
      }
    } catch { fail('TECHNICAL_RECOVERY_REQUIRED'); }
    const merged = new Map(values.map(entry => [entry.id, entry]));
    for (const entry of volatile.values()) if (entry.kind === kind && entry.owner === owner) merged.set(entry.id, copy(entry));
    return [...merged.values()];
  }
  function persist(entry) {
    // A quota error must not destroy the original input when Auth closes the
    // React subtree. Keep an owner-bound in-memory copy for this open tab.
    volatile.set(entry.id, copy(entry));
    try { storage.setItem(prefix + ':' + entry.id, JSON.stringify(entry)); volatile.delete(entry.id); }
    catch {
      if (entry.owner === (current?.id || 'unattributed'))
        inform('Local storage is unavailable. Work is kept in this open tab; keep it open and export before leaving. Nothing new will be sent.');
      fail('TECHNICAL_LOCAL_STORAGE_UNAVAILABLE');
    }
  }
  function scoped(lease) {
    const scoped = gate.scope(lease);
    return Object.freeze({ from(table) {
      if (!permitted.has(table)) fail('TECHNICAL_RESOURCE_DENIED');
      return scoped.from(table);
    } });
  }
  async function run(operation) {
    const expectedOwner = current?.id;
    await observer.ready;
    const lease = await gate.begin(), generation = epoch;
    try {
      if (!expectedOwner || current?.id !== lease.uid || expectedOwner !== lease.uid) fail('TECHNICAL_SESSION_CHANGED');
      const result = await operation(scoped(lease), lease.uid, lease);
      if (result?.error) throw result.error;
      await gate.assert(lease);
      if (generation !== epoch || current?.id !== lease.uid) fail('TECHNICAL_SESSION_CHANGED');
      return { ...result, owner: lease.uid, generation };
    } finally { gate.release(lease); }
  }
  function accept(result) {
    return !!result && result.owner === current?.id && result.generation === epoch;
  }
  async function write(operationKey, payload, execute, confirm) {
    return run(async (db, owner, lease) => {
      if (entries('mutation', owner).some(entry => entry.operationKey === operationKey && entry.state !== 'acknowledged')) {
        inform('An earlier save for this operation is unconfirmed. Export the retained work for review; it will not be sent again automatically.');
        fail('TECHNICAL_RECONCILIATION_REQUIRED');
      }
      const entry = { version: 1, id: crypto.randomUUID(), kind: 'mutation', owner,
        operationKey, payload: copy(payload), state: 'prepared', at: new Date().toISOString() };
      persist(entry); // Unique original-owner recovery data before any dispatch.
      try {
        await gate.assert(lease);
        entry.state = 'dispatched'; persist(entry);
        const result = await execute(db, owner, copy(entry.payload));
        if (result?.error) throw result.error;
        await gate.assert(lease);
        if (typeof confirm !== 'function' || !confirm(result, owner, entry.payload))
          fail('TECHNICAL_WRITE_UNCONFIRMED');
        entry.state = 'acknowledged'; persist(entry);
        return result || {};
      } catch (error) {
        if (entry.state === 'dispatched') entry.state = 'uncertain';
        try { persist(entry); } catch { /* Earlier durable intent remains retained. */ }
        if (current?.id === owner) inform('Save is unconfirmed. Original work is retained; export it for review before retrying.');
        throw error;
      }
    });
  }
  function checkpoint(documentId, topic, value, owner = current?.id || 'unattributed') {
    const entry = { version: 1, id: documentId, kind: 'draft', owner,
      topic, value: copy(value), at: new Date().toISOString() };
    persist(entry); return entry;
  }
  function recover(topic, owner = current?.id || 'unattributed') {
    if (owner !== (current?.id || 'unattributed')) return null;
    return entries('draft', owner).filter(entry => entry.topic === topic)
      .sort((a, b) => b.at.localeCompare(a.at))[0] || null;
  }
  async function verify() {
    gate.resume(); let lease;
    try { lease = await gate.begin(); await gate.assert(lease); notify(lease.user, 'Technical account verified.'); return lease.user; }
    finally { if (lease) gate.release(lease); }
  }
  return Object.freeze({ ready: observer.ready, run, write, accept, checkpoint, recover,
    user: () => current,
    subscribe(listener) { listeners.add(listener); listener({ user: current, notice, epoch }); return () => listeners.delete(listener); },
    async signIn(email, password) {
      gate.resume();
      const result = await client.auth.signInWithPassword({ email, password });
      if (result.error) throw result.error;
      return verify();
    },
    async signOut() {
      gate.pause(); const result = await client.auth.signOut({ scope: 'local' });
      if (result.error) throw result.error;
    },
    verify,
    recovery() { if (!current) fail('TECHNICAL_SIGN_IN_REQUIRED'); return [...entries('draft', current.id), ...entries('mutation', current.id)]; },
    close() { observer.close(); gate.close(); notify(null, 'Technical access closed. Local recovery is retained.'); }
  });
}
