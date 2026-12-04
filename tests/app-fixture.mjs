import fs from 'node:fs';
import vm from 'node:vm';
import Babel from '@babel/standalone';

export function appFixture(access,states={}){
  const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const original=html.match(/<script[^>]*type="text\/babel"[^>]*>([\s\S]*?)<\/script>/)[1];
  // Parse the complete actual page, then execute its hooks without booting a DOM
  // or CDN. Real SDK builders remain installed in the injected access fixture.
  Babel.transform(original,{presets:['react']});
  const script=original.slice(0,original.lastIndexOf("import('./js/study-access.mjs')"));
  const effects=[],updates=[],tasks=[],alerts=[];let stateIndex=0;
  const React={
    useState:value=>{const index=stateIndex++;return[index in states?states[index]:typeof value==='function'?value():value,next=>updates.push(next)];},
    useEffect:fn=>effects.push(fn),useRef:value=>({current:value}),useCallback:fn=>fn,
    createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)}),Fragment:'fragment'
  };
  const wrapped={...access,run:(...args)=>{const p=access.run(...args);tasks.push(p);return p;}};
  const env={React,fixtureAccess:wrapped,console,crypto:globalThis.crypto,Blob,URL,Date,Map,Set,Image:class {set src(value){this.onload?.();}},
    setTimeout,clearTimeout,localStorage:{getItem:()=>null,setItem(){}},
    document:{documentElement:{}},getComputedStyle:()=>({getPropertyValue:()=> '#333'}),alert:message=>alerts.push(message)};
  env.window=env;const context=vm.createContext(env);
  vm.runInContext(Babel.transform(script+'\nstudyAccess=fixtureAccess;',{presets:['react']}).code,context);
  return {context,effects,updates,tasks,alerts,html,
    run:code=>vm.runInContext(code,context),
    async runEffects(){const cleanups=effects.map(fn=>fn());await Promise.allSettled(tasks);await Promise.resolve();return cleanups;}
  };
}
export function findNode(tree,predicate){
  if(!tree||typeof tree!=='object')return null;
  if(predicate(tree))return tree;
  for(const child of tree.children||[]){const found=findNode(child,predicate);if(found)return found;}
  return null;
}
