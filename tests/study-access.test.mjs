import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture,A,B } from './fixture.mjs';

test('verified scoped reads retain the SDK query and use only the user JWT',async()=>{
  const f=fixture();await f.access.ready;
  const result=await f.access.run(db=>db.from('fixture_rows').select('id',{count:'exact'}).eq('id',1));
  assert.equal(f.access.accept(result),true);assert.equal(f.calls.length,1);
  const [url,options]=f.calls[0];assert.equal(new URL(url).searchParams.get('id'),'eq.1');
  assert.equal(new Headers(options.headers).get('authorization'),'Bearer fixture-a');
  assert.equal(new Headers(options.headers).has('x-ol3c-generation'),false);f.access.close();
});
test('a multistep operation cannot create a write under a replacement account',async()=>{
  const f=fixture();await f.access.ready;
  f.setReply(async()=>{f.change(B);return new Response('[]');});
  await assert.rejects(f.access.run(async db=>{
    const first=await db.from('fixture_rows').select('*');if(first.error)throw first.error;
    return db.from('fixture_rows').insert({note:'belongs to original operation'});
  }));
  assert.equal(f.calls.length,1);assert.equal(f.access.user(),null);f.access.close();
});
test('lost mutation acknowledgement retains its exact owner and payload without replay',async()=>{
  const f=fixture();await f.access.ready;f.setReply(async()=>{throw Error('lost response');});
  const input={word:7,answer:'original'};
  await assert.rejects(f.access.write('rating:7',input,(db,uid,p)=>db.from('fixture_rows').insert({...p,user_id:uid})));
  const held=f.retained()[0];assert.equal(held.owner,A);assert.deepEqual(held.payload,input);assert.equal(held.state,'uncertain');
  await assert.rejects(f.access.write('rating:7',input,(db,uid,p)=>db.from('fixture_rows').insert(p)),e=>e.code==='TECHNICAL_RECONCILIATION_REQUIRED');
  assert.equal(f.calls.length,1);assert.equal(f.values.get('unrelated-pack'),'keep');f.access.close();
});
test('account change after dispatch retains the original receipt and rejects stale presentation',async()=>{
  const f=fixture();await f.access.ready;
  f.setReply(async()=>{f.change(B);return new Response(null,{status:201});});
  await assert.rejects(f.access.write('attempt:1',{answers:[1]},(db,uid,p)=>db.from('fixture_rows').insert({...p,user_id:uid})));
  assert.equal(f.retained()[0].owner,A);assert.equal(f.retained()[0].state,'uncertain');assert.equal(f.calls.length,1);
  f.access.close();
});
test('server denial without an auth event clears the verified presentation',async()=>{
  const f=fixture();await f.access.ready;const observed=[];f.access.subscribe(state=>observed.push(state.user?.id||null));
  f.setReply(async()=>new Response(null,{status:403}));
  await assert.rejects(f.access.run(db=>db.from('fixture_rows').select('*')));
  assert.equal(f.access.user(),null);assert.equal(observed.at(-1),null);
  await assert.rejects(f.access.run(db=>db.from('fixture_rows').select('*')));assert.equal(f.calls.length,1);f.access.close();
});
test('failed Auth verification without an event also holds cached identity',async()=>{
  const f=fixture();await f.access.ready;f.denyVerification();
  await assert.rejects(f.access.run(db=>db.from('fixture_rows').select('*')));
  assert.equal(f.access.user(),null);assert.equal(f.calls.length,0);f.access.close();
});
test('storage failure prevents dispatch and independent checkpoints preserve both tabs',async()=>{
  const f=fixture();await f.access.ready;
  f.access.checkpoint('document-a','ink:1',{strokes:['a']},A);f.access.checkpoint('document-b','ink:1',{strokes:['b']},A);
  assert.equal(f.retained().length,2);const original=f.storage.setItem;
  f.storage.setItem=()=>{throw Error('quota');};
  await assert.rejects(f.access.write('rating:1',{rating:1},(db,uid,p)=>db.from('fixture_rows').insert(p)),e=>e.code==='TECHNICAL_LOCAL_STORAGE_UNAVAILABLE');
  assert.equal(f.calls.length,0);f.storage.setItem=original;f.change(B);await f.access.verify();
  assert.equal(f.access.recover('ink:1',A),null);assert.deepEqual(f.access.recovery(),[]);
  assert.equal(f.retained().length,2);f.access.close();
});
test('allowlist and final UI stamp reject unrelated sources and stale results',async()=>{
  const f=fixture();await f.access.ready;
  await assert.rejects(f.access.run(db=>db.from('unreviewed_table').select('*')));
  const r=await f.access.run(db=>db.from('fixture_rows').select('*'));assert.equal(f.access.accept(r),true);
  f.change(B);assert.equal(f.access.accept(r),false);f.access.close();
});
test('quota failure keeps an owner-bound in-memory checkpoint through a closed view',async()=>{
  const f=fixture();await f.access.ready;
  f.storage.setItem=()=>{throw Error('quota');};
  assert.throws(()=>f.access.checkpoint('open-tab-draft','ink:7',{ink:'original'},A));
  f.change(B);await f.access.verify();assert.equal(f.access.recover('ink:7',A),null);assert.deepEqual(f.access.recovery(),[]);
  f.change(A);await f.access.verify();assert.equal(f.access.recover('ink:7',A).value.ink,'original');
  assert.equal(f.access.recovery()[0].id,'open-tab-draft');assert.equal(f.calls.length,0);f.access.close();
});
