import { createClient } from '@supabase/supabase-js';
import { createStudyAccess } from '../js/study-access.mjs';

export const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222';
const user=id=>({id,is_anonymous:false,email_confirmed_at:'2026-01-01'});
export function fixture(tables=['fixture_rows']){
  let current={user:user(A),access_token:'fixture-a'},event,verification=true;
  let reply=async(_url,options)=>new Response(options.method==='GET'||options.method==='HEAD'
    ?'[]':options.body||'null',{headers:{'content-type':'application/json'}});
  const calls=[],values=new Map([['unrelated-pack','keep']]);
  const storage={get length(){return values.size;},key:index=>[...values.keys()][index]??null,
    getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
  const access=createStudyAccess({url:'https://ulgrfumbwjovbjzjiems.supabase.co',key:'sb_publishable_fixture',
    storage,prefix:'fixture',tables,
    createClient:(url,key,options)=>{
      const sdk=createClient(url,key,{...options,auth:{...options.auth,autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}});
      sdk.auth.getSession=async()=>({data:{session:current}});
      sdk.auth.getUser=async()=>verification?{data:{user:current?.user}}:{error:Error('rejected'),data:{user:null}};
      sdk.auth.onAuthStateChange=fn=>{event=fn;return{data:{subscription:{unsubscribe(){}}}};};
      sdk.auth.signOut=async()=>{current=null;event('SIGNED_OUT',null);return{};};
      return sdk;
    },fetchImpl:async(...args)=>{calls.push(args);return reply(...args);}});
  return {access,storage,values,calls,
    setReply:fn=>{reply=fn;},denyVerification:()=>{verification=false;},
    change(id,emit=true){current=id?{user:user(id),access_token:id===A?'fixture-a':'fixture-b'}:null;if(emit)event(id?'SIGNED_IN':'SIGNED_OUT',current);},
    retained:()=>[...values.entries()].filter(([key])=>key.startsWith('fixture:')).map(([,value])=>JSON.parse(value))
  };
}
