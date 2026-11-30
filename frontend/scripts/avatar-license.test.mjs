import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectAvatarLicense,projectAvatarLicense} from '../packages/ui/src/avatar/avatarLicense.ts';
const meta={name:'Fixture',authors:['Artist'],licenseUrl:'https://vrm.dev/licenses/1.0/'};
const vrm1=(m={})=>({extensions:{VRMC_vrm:{specVersion:'1.0',meta:{...meta,...m}}}});
function glb(json){
 const encoded=new TextEncoder().encode(JSON.stringify(json)),length=Math.ceil(encoded.length/4)*4;
 const bytes=new Uint8Array(20+length),view=new DataView(bytes.buffer);
 view.setUint32(0,0x46546c67,true);view.setUint32(4,2,true);view.setUint32(8,bytes.length,true);view.setUint32(12,length,true);view.setUint32(16,0x4e4f534a,true);
 bytes.fill(32,20);bytes.set(encoded,20);return bytes;
}
test('VRM 1.0 optional permission defaults are conservative',async()=>{
 const result=await inspectAvatarLicense(new Blob([glb(vrm1())]));
 assert.equal(result.format,'VRM 1.0');assert.equal(result.avatarPermission,'onlyAuthor');
 assert.equal(result.commercialUsage,'personalNonProfit');assert.equal(result.modification,'prohibited');
 assert.equal(result.redistribution,false);assert.equal(result.credit,'required');
});
test('explicit permissions are projected, additional license is never auto-approved',()=>{
 const result=projectAvatarLicense(vrm1({avatarPermission:'everyone',commercialUsage:'corporation',modification:'allowModificationRedistribution',allowRedistribution:true,creditNotation:'unnecessary',otherLicenseUrl:'https://example.invalid/terms'}));
 assert.equal(result.redistribution,true);assert.equal(result.modification,'allowModificationRedistribution');
 assert.ok(result.warnings.length);
});
test('malformed and unknown permissions remain unknown',()=>{
 const result=projectAvatarLicense(vrm1({allowRedistribution:'true',commercialUsage:'anything',modification:null}));
 assert.equal(result.redistribution,undefined);assert.equal(result.commercialUsage,undefined);assert.equal(result.modification,undefined);assert.ok(result.warnings.length);
 assert.equal(projectAvatarLicense({}).format,'unknown');
 assert.equal(projectAvatarLicense({extensions:{VRM:{meta:{}},VRMC_vrm:{meta:{}}}}).format,'unknown');
});
test('legacy VRM preserves declared license without inventing modification rights',()=>{
 const result=projectAvatarLicense({extensions:{VRM:{meta:{title:'Legacy',author:'Artist',allowedUserName:'Everyone',commercialUssageName:'Disallow',licenseName:'CC_BY_NC_ND'}}}});
 assert.equal(result.format,'VRM 0.x');assert.equal(result.commercialUsage,'Disallow');assert.equal(result.legacyLicense,'CC_BY_NC_ND');assert.equal(result.modification,undefined);
});
test('invalid magic, length and oversized JSON fail before parsing',async()=>{
 const a=glb(vrm1());a[0]=0;await assert.rejects(inspectAvatarLicense(new Blob([a])));
 const b=glb(vrm1());new DataView(b.buffer).setUint32(8,b.length+4,true);await assert.rejects(inspectAvatarLicense(new Blob([b])));
 const c=glb(vrm1());new DataView(c.buffer).setUint32(12,9*1024*1024,true);await assert.rejects(inspectAvatarLicense(new Blob([c])));
 await assert.rejects(inspectAvatarLicense(new Blob(['short'])));
});
