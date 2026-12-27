import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mountDesktopUpdate,mountToolbarUpdate} from './desktop-update-view.js';

// Minimal DOM/timer fixture for the actual shared renderer. No Electron IPC,
// installer, timers, filesystem or networking is started by these four tests.
class Element {
 constructor(tag){this.tagName=tag;this.children=[];this.attributes=new Map();this.dataset={};this.textContent='';this.hidden=false;this.disabled=false;}
 append(...children){this.children.push(...children);for(const child of children)child.parent=this;}
 setAttribute(name,value){this.attributes.set(name,String(value));}
 getAttribute(name){return this.attributes.get(name)??null;}
 removeAttribute(name){this.attributes.delete(name);}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(x=>x!==this);}
}
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return {promise,resolve,reject};}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(t){
 const intervals=[];
 const old={document:globalThis.document,setInterval:globalThis.setInterval,clearInterval:globalThis.clearInterval};
 globalThis.document={createElement:tag=>new Element(tag)};
 globalThis.setInterval=callback=>{intervals.push(callback);return intervals.length;};
 globalThis.clearInterval=()=>{};
 t.after(()=>{if(old.document===undefined)delete globalThis.document;else globalThis.document=old.document;globalThis.setInterval=old.setInterval;globalThis.clearInterval=old.clearInterval;});
 return intervals;
}
const ready={phase:'ready',tag:'fixture-v2',notes:'Fixture notes',bytes:100,total:100,canRestart:true};
const installed={...ready,phase:'restart-ready'};
const downloading={...ready,phase:'downloading',bytes:25};
function cardParts(host){const card=host.children[0];return {card,button:card.children[0].children[2],progress:card.children[1]};}

// A status response captured before the click arrives after the action result.
test('card keeps the action result and immediately requests fresh status after stale poll',async t=>{
 const timers=fixture(t),stale=deferred(),fresh=deferred();let polls=0;
 const host=new Element('div');mountDesktopUpdate(host,{status:()=>[Promise.resolve(ready),stale.promise,fresh.promise][polls++],action:async name=>{assert.equal(name,'install');return installed;}});
 await flush();const {card,button}=cardParts(host);assert.equal(card.dataset.phase,'ready');
 const oldPoll=timers[0]();await button.onclick();assert.equal(card.dataset.phase,'restart-ready');
 stale.resolve(ready);await oldPoll;await flush();
 assert.equal(card.dataset.phase,'restart-ready','delayed pre-action status must not replace the completed action result');
 assert.equal(polls,3,'a fresh observation is requested after the discarded response');
 fresh.resolve(installed);await flush();assert.equal(button.textContent,'Перезапустить и открыть');assert.equal(button.disabled,false);
});

test('toolbar renders action result even while an earlier poll is delayed',async t=>{
 const timers=fixture(t),stale=deferred(),fresh=deferred();let polls=0;
 const button=new Element('button');mountToolbarUpdate(button,{status:()=>[Promise.resolve(ready),stale.promise,fresh.promise][polls++],action:async name=>{assert.equal(name,'install');return installed;}});
 await flush();assert.equal(button.textContent,'Установить обновление');
 const oldPoll=timers[0]();await button.onclick();
 assert.equal(button.textContent,'Перезапустить','action result is rendered while status IPC is delayed');
 stale.resolve(ready);await oldPoll;await flush();assert.equal(button.textContent,'Перезапустить');assert.equal(polls,3);
 fresh.resolve(installed);await flush();assert.equal(button.disabled,false);
});

test('a progress poll started during a long action cannot overwrite completion',async t=>{
 const timers=fixture(t),action=deferred(),stale=deferred(),fresh=deferred();let polls=0;
 const host=new Element('div');mountDesktopUpdate(host,{status:()=>[Promise.resolve(ready),stale.promise,fresh.promise][polls++],action:()=>action.promise});
 await flush();const {card,button}=cardParts(host);const click=button.onclick();const oldPoll=timers[0]();
 action.resolve(installed);await click;assert.equal(card.dataset.phase,'restart-ready');
 stale.resolve({...ready,phase:'installing'});await oldPoll;await flush();
 assert.equal(card.dataset.phase,'restart-ready');assert.equal(polls,3);fresh.resolve(installed);await flush();
});

test('download progress has an accessible name and ignores completion after unmount',async t=>{
 const timers=fixture(t),pending=deferred();let polls=0;
 const host=new Element('div');const unmount=mountDesktopUpdate(host,{status:()=>[Promise.resolve(downloading),pending.promise][polls++],action:async()=>installed});
 await flush();const {card,progress}=cardParts(host);assert.equal(progress.hidden,false);assert.equal(progress.value,25);
 assert.equal(progress.getAttribute('aria-label'),'Прогресс обновления приложения');
 const oldPoll=timers[0]();unmount();pending.resolve(installed);await oldPoll;await flush();
 assert.equal(host.children.length,0);assert.equal(card.dataset.phase,'downloading');
});
