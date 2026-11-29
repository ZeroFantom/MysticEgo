import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createAvatarInbox} from '../src/avatar/avatarInbox.ts';
const snapshot={motion:'wave',mood:'happy',phaseSeconds:12};
const requestId='12345678-1234-4321-8123-123456789abc';
test('chat transfer preserves the separately supplied receipt ID once',()=>{
 const inbox=createAvatarInbox(()=>1000);
 assert.equal(inbox.stage('a','chat',{...snapshot,requestId:'untrusted'},requestId),true);
 assert.deepEqual(inbox.take('a','chat'),{...snapshot,requestId});
 assert.equal(inbox.take('a','chat'),undefined);
});
test('receipt ID is rejected for non-chat destinations and malformed IDs',()=>{
 const inbox=createAvatarInbox(()=>1000);
 assert.equal(inbox.stage('a','ar',snapshot,requestId),false);
 assert.equal(inbox.stage('a','chat',snapshot,'bad'),false);
 assert.equal(inbox.stage('a','ar',{...snapshot,requestId}),true);
 assert.deepEqual(inbox.take('a','ar'),snapshot);
});
