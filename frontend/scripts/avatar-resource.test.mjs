import test from 'node:test';
import assert from 'node:assert/strict';
import {avatarResourceUrl} from '../packages/ui/src/avatar/avatarResourceUrl.ts';

test('allows the application-selected root and embedded resources',()=>{
 const root='https://example.invalid/bundled/mysticego.vrm';
 for(const url of [root,'blob:https://example.invalid/a','data:image/png;base64,AA=='])assert.equal(avatarResourceUrl(root,url),url);
 const blob='blob:https://example.invalid/model';
 assert.equal(avatarResourceUrl(blob,blob),blob);
});
test('blocks remote and relative dependencies without requesting them',()=>{
 const root='https://example.invalid/bundled/mysticego.vrm';
 for(const url of ['https://evil.invalid/texture.png','//evil.invalid/texture.png','http://127.0.0.1/private','https://example.invalid/api/private','../texture.png','file:///etc/passwd','javascript:alert(1)'])assert.equal(avatarResourceUrl(root,url),'data:application/octet-stream,');
});
