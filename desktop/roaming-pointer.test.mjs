import test from 'node:test';
import assert from 'node:assert/strict';
import {createRoamingPointer} from './roaming-pointer.mjs';

function fixture() {
  const bounds = {x:200, y:100, width:180, height:235};
  const cursor = {x:245, y:147};
  const probes = [], ignored = [];
  let time = 1000;
  const pointer = createRoamingPointer({
    window:{
      getContentBounds:()=>bounds, getBounds:()=>bounds, isDestroyed:()=>false,
      setIgnoreMouseEvents:value=>ignored.push(value), setPosition:(x,y)=>Object.assign(bounds,{x,y})
    },
    screen:{getCursorScreenPoint:()=>cursor, getDisplayNearestPoint:()=>({workArea:{x:0,y:0,width:800,height:600}})},
    probe:sample=>probes.push(sample), now:()=>time
  });
  return {pointer,bounds,cursor,probes,ignored,advance:ms=>{time+=ms;}};
}
test('only a confirmed current hit captures a drag, preserving the grab offset', () => {
  const {pointer,bounds,cursor,probes,ignored} = fixture();
  pointer.tick();
  assert.equal(probes.length,1);
  assert.deepEqual([probes[0].u,probes[0].v],[.25,.2]);
  assert.deepEqual(Object.keys(probes[0]).sort(),['id','u','v']);
  assert.equal(pointer.drag(true),false);
  pointer.hit(probes[0].id,true);
  assert.equal(pointer.drag(true),true);
  assert.equal(pointer.paused(),true);
  Object.assign(cursor,{x:345,y:227});
  pointer.tick();
  assert.deepEqual([bounds.x,bounds.y],[300,180]);
  pointer.drag(false);
  Object.assign(cursor,{x:10,y:10});
  pointer.tick();
  assert.deepEqual([bounds.x,bounds.y],[300,180]);
  assert.deepEqual(ignored,[false,true]);
  assert.equal(pointer.paused(),false);
});
test('transparent pixels, expired replies, and hits from a different cursor position pass through', () => {
  const {pointer,cursor,probes,ignored,advance} = fixture();
  pointer.tick();
  pointer.hit(probes.at(-1).id,false);
  assert.equal(pointer.drag(true),false);
  advance(100);
  pointer.tick();
  cursor.x += 30;
  pointer.hit(probes.at(-1).id,true);
  assert.equal(pointer.drag(true),false);
  pointer.tick();
  advance(5001);
  pointer.hit(probes.at(-1).id,true);
  assert.equal(pointer.drag(true),false);
  assert.deepEqual(ignored,[]);
  cursor.x=0;
  pointer.tick();
  const length=probes.length;
  pointer.tick();
  assert.equal(probes.length,length);
});

test('a slow renderer can classify a stationary cursor before patrol moves the model', () => {
  const {pointer,probes,advance} = fixture();
  pointer.tick();
  const id = probes[0].id;
  assert.equal(pointer.paused(),true);
  advance(250);
  pointer.tick();
  assert.equal(probes.length,1);
  pointer.hit(id,false);
  assert.equal(pointer.paused(),false);
  advance(100);
  pointer.tick();
  assert.equal(pointer.paused(),false);
  advance(1700);
  pointer.hit(probes.at(-1).id,true);
  assert.equal(pointer.drag(true),true);
});

test('a quick press preserves the accepted body pixel even when the cursor moves before IPC arrives', () => {
  const {pointer,probes,bounds,cursor} = fixture();
  pointer.tick();
  const id = probes[0].id;
  pointer.hit(id,true);
  cursor.x += 100;
  cursor.y -= 15;
  pointer.tick();
  assert.equal(pointer.drag(true,id+900),false);
  assert.equal(pointer.drag(true,id),true);
  pointer.tick();
  assert.deepEqual([bounds.x,bounds.y],[300,85]);
  pointer.drag(false);
  assert.equal(pointer.drag(true,id),false);
});
