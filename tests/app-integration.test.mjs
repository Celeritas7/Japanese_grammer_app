import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture,A,B } from './fixture.mjs';
import { appFixture,findNode } from './app-fixture.mjs';
const tables=['japanese_grammer_points','japanese_grammer_groups','japanese_grammer_conjunctions',
  'japanese_grammer_quiz_questions','japanese_grammer_user_card_marks','japanese_grammer_user_quiz_results','japanese_grammer_user_streaks'];

test('actual mark hook preserves existing owner fields and confirms before updating progress',async()=>{
  const f=fixture(tables);await f.access.ready;const app=appFixture(f.access);
  const saved=await app.run("useCardMarks().markCard('grammar',7,3)");assert.equal(saved,true);
  assert.equal(f.calls.length,1);const body=JSON.parse(f.calls[0][1].body);
  assert.equal(body.user_id,A);assert.equal(body.grammar_point_id,7);assert.equal(body.conjunction_id,null);assert.equal(body.mark_level,3);
  assert.equal(new URL(f.calls[0][0]).searchParams.get('on_conflict'),'user_id,grammar_point_id');
  assert.equal(f.retained().find(entry=>entry.kind==='mutation').state,'acknowledged');f.access.close();
});
test('actual mark failure preserves original input and blocks repeat dispatch',async()=>{
  const f=fixture(tables);await f.access.ready;f.setReply(async()=>{throw Error('lost response');});
  const app=appFixture(f.access);const hook=app.run('useCardMarks()');
  assert.equal(await hook.markCard('grammar',7,2),false);assert.equal(await hook.markCard('grammar',7,2),false);
  assert.equal(f.calls.length,1);const held=f.retained().find(entry=>entry.kind==='mutation');
  assert.equal(held.owner,A);assert.equal(held.payload.itemId,7);assert.equal(held.state,'uncertain');f.access.close();
});
test('actual streak read-write flow does not continue under a replacement account',async()=>{
  const f=fixture(tables);await f.access.ready;f.setReply(async()=>{f.change(B);return new Response('[{"id":7,"activities":[]}]');});
  const app=appFixture(f.access);assert.equal(await app.run("useStreak().recordStudy('quiz')"),false);
  assert.equal(f.calls.length,1);assert.equal(f.calls[0][1].method,'GET');
  assert.equal(f.retained()[0].owner,A);assert.equal(f.retained()[0].payload.activity,'quiz');f.access.close();
});
test('actual quiz-result insert keeps the original attempt and never blindly resends it',async()=>{
  const f=fixture(tables);await f.access.ready;f.setReply(async()=>{throw Error('lost response');});
  const app=appFixture(f.access),hook=app.run('useQuizResults()');
  const input={attemptId:'attempt-original',quizMode:'random',groupId:null,totalQuestions:1,correctAnswers:1,answers:[{qId:7,correct:true}]};
  assert.equal(await hook.saveResult(input),false);assert.equal(await hook.saveResult(input),false);assert.equal(f.calls.length,1);
  const body=JSON.parse(f.calls[0][1].body);assert.equal(body.user_id,A);assert.deepEqual(body.answers,input.answers);
  assert.equal('attemptId' in body,false);assert.equal(f.retained()[0].payload.attemptId,'attempt-original');f.access.close();
});
test('actual quiz selection checkpoints original answers before any later Auth boundary',async()=>{
  const f=fixture(tables);await f.access.ready;
  const question={id:7,question:'Private fixture',options:['Answer A','Answer B'],correct:0};
  const states={0:[{id:7}],1:false,2:[],3:false,4:[],5:false,10:'random',12:[question]};
  const app=appFixture(f.access,states),tree=app.run("QuizPage({level:'N3'})");
  const button=findNode(tree,node=>node.type==='button'&&node.children.includes('Answer A'));assert.ok(button);
  button.props.onClick();assert.equal(f.calls.length,0);
  const saved=f.retained()[0];assert.equal(saved.owner,A);assert.equal(saved.value.answers[0].qId,7);assert.equal(saved.value.answers[0].correct,true);
  f.change(B);await f.access.verify();assert.equal(f.access.recover('quiz:N3',A),null);assert.equal(f.retained()[0].value.answers.length,1);f.access.close();
});
test('actual page has no bare data client, keeps password sign-in and pins the tested SDK',async()=>{
  const f=fixture(tables);await f.access.ready;const app=appFixture(f.access);
  assert.doesNotMatch(app.html,/\bsb\.|signUp\(/);assert.match(app.html,/@supabase\/supabase-js@2\.120\.0/);
  assert.match(app.html,/studyAccess\.signIn\(email,password\)/);
  assert.match(app.html,/if\(!await markCard\(type,card\.id,markLevel\)\)return/);
  f.access.close();
});
test('actual mark and quiz handlers reject empty or mismatched mutation representations',async()=>{
  for(const kind of ['mark','quiz']){
    for(const response of ['[]','null','{"user_id":"wrong-owner"}']){
      const f=fixture(tables);await f.access.ready;f.setReply(async()=>new Response(response));
      const app=appFixture(f.access);
      const result=kind==='mark'?await app.run("useCardMarks().markCard('grammar',7,2)"):
        await app.run("useQuizResults().saveResult({attemptId:'q1',quizMode:'random',groupId:null,totalQuestions:1,correctAnswers:1,answers:[{qId:7,correct:true}]})");
      assert.equal(result,false);assert.equal(f.retained().find(entry=>entry.kind==='mutation').state,'uncertain');f.access.close();
    }
  }
});
test('actual streak refuses a zero-row PATCH and accepts a verified already-recorded activity',async()=>{
  for(const already of [false,true]){
    const f=fixture(tables);await f.access.ready;
    f.setReply(async(_url,options)=>options.method==='GET'
      ?new Response(JSON.stringify([{id:7,user_id:A,study_date:new Date().toISOString().split('T')[0],activities:already?['quiz']:[]}]))
      :new Response('[]'));
    const app=appFixture(f.access);assert.equal(await app.run("useStreak().recordStudy('quiz')"),already);
    assert.equal(f.calls.length,already?1:2);
    assert.equal(f.retained()[0].state,already?'acknowledged':'uncertain');f.access.close();
  }
});
