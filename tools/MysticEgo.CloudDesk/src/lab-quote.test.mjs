import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planLab} from './lab-presets.mjs';
import {quoteRequest,reviewQuote,QUOTE_CATEGORIES} from './lab-quote.mjs';
const plan=planLab('smoke',{plans:[{id:1,cpu:4,ram:8192,disk:40960,zone:'spb-1',location:'ru-1',availabilityZone:'spb-1',availability:'confirmed',hourly:4}],systems:[{id:42,name:'Ubuntu 24.04'}]});
const now=Date.parse(plan.createdAt)+1000;
const quote=()=>({schema:1,mode:'manual-provider-quote',request:quoteRequest(plan),reference:'synthetic fixture — not a provider quote',issuedAt:plan.createdAt,expiresAt:new Date(now+60000).toISOString(),lines:QUOTE_CATEGORIES.map(category=>({category,kopecks:category==='compute'?800:0,basis:'synthetic test evidence'})),totalKopecks:800});
const review=q=>reviewQuote(plan,JSON.stringify(q),now);
test('request binds exact resources, network and TTL without guessing public IP or billing',()=>{
 const r=quoteRequest(plan);assert.equal(r.nodes.length,2);assert.equal(r.nodes[0].presetId,1);assert.equal(r.networks[0].zone,'spb-1');assert.equal(r.ttlMinutes,15);assert.equal(r.cleanupStartMinute,12);assert.equal(r.publicIpPolicy,'not-selected');assert.equal(r.executionAllowed,false);
});
test('complete manual quote can be reviewed but never grants execution or approval',()=>{
 const r=review(quote());assert.equal(r.totalKopecks,800);assert.equal(r.lines.length,8);assert.equal(r.approvalGranted,false);assert.equal(r.executionAllowed,false);assert.equal(r.trust,'unverified-manual-entry');
});
test('changed tariff or topology invalidates a previously imported quote',()=>{
 const q=quote();const next=structuredClone(plan);next.nodes[0].presetId=2;
 assert.throws(()=>reviewQuote(next,JSON.stringify(q),now));
 q.request.networks[0].members.reverse();assert.throws(()=>review(q));
});
test('missing, duplicate, fractional, negative and inconsistent amounts fail closed',()=>{
 for(const change of [q=>q.lines.pop(),q=>q.lines[1]=q.lines[0],q=>q.lines[0].kopecks=1.5,q=>q.lines[1].kopecks=-1,q=>q.totalKopecks++,q=>q.lines[1].basis='']){
  const q=quote();change(q);assert.throws(()=>review(q));
 }
});
test('expired, future-dated and excessively long validity are rejected',()=>{
 for(const change of [q=>q.expiresAt=new Date(now).toISOString(),q=>q.issuedAt=new Date(now+1).toISOString(),q=>q.expiresAt=new Date(now+86400001).toISOString()]){
  const q=quote();change(q);assert.throws(()=>review(q));
 }
});
test('unverified mixed zone or public ingress is rejected in quote request',()=>{
 const q=structuredClone(plan);q.nodes[1].zone='other';assert.throws(()=>quoteRequest(q));
 const v=structuredClone(plan);v.networks[0].publicIngress=true;assert.throws(()=>quoteRequest(v));
});
