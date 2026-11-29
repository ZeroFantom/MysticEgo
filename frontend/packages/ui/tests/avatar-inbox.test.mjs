import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createAvatarInbox} from '../src/avatar/avatarInbox.ts';
const snapshot={motion:'wave',mood:'happy',phaseSeconds:12};
test('an already subscribed destination receives each newly staged state once',()=>{
 let now=1000;const inbox=createAvatarInbox(()=>now),received=[];
 const stop=inbox.subscribe(()=>{const value=inbox.take('a','chat');if(value)received.push(value)});
 assert.equal(inbox.stage('a','chat',snapshot),true);
 assert.equal(inbox.stage('a','chat',{...snapshot,phaseSeconds:13}),true);
 assert.deepEqual(received,[snapshot,{...snapshot,phaseSeconds:13}]);
 assert.equal(inbox.take('a','chat'),undefined);stop();
 inbox.stage('a','chat',snapshot);assert.equal(received.length,2);
});
test('destination, scope, expiry and clear isolate pending state',()=>{
 let now=1000;const inbox=createAvatarInbox(()=>now);
 assert.equal(inbox.stage('','chat',snapshot),false);
 assert.equal(inbox.stage('a','chat',{...snapshot,phaseSeconds:Infinity}),false);
 inbox.stage('a','ar',snapshot);assert.equal(inbox.take('a','chat'),undefined);assert.deepEqual(inbox.take('a','ar'),snapshot);
 inbox.stage('a','chat',snapshot);assert.equal(inbox.take('b','chat'),undefined);assert.equal(inbox.take('a','chat'),undefined);
 inbox.stage('a','chat',snapshot);now+=15000;assert.equal(inbox.take('a','chat'),undefined);
 inbox.stage('a','chat',snapshot);inbox.clear('b');assert.deepEqual(inbox.take('a','chat'),snapshot);
 inbox.stage('a','chat',snapshot);inbox.clear('a');assert.equal(inbox.take('a','chat'),undefined);
});
test('copies only bounded visual state and rejects invalid destinations',()=>{
 const inbox=createAvatarInbox(()=>0);const original={...snapshot,privateText:'must not travel'};
 assert.equal(inbox.stage('a','unknown',original),false);
 assert.equal(inbox.stage('a','chat',original),true);original.phaseSeconds=99;
 assert.deepEqual(inbox.take('a','chat'),snapshot);
});
