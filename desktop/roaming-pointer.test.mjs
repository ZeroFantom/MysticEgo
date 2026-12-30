import test from 'node:test';
import assert from 'node:assert/strict';
import {createRoamingPointer, figureShape} from './roaming-pointer.mjs';

function frame(scale = 1) {
  const width = 20 * scale, height = 20 * scale;
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 4 * scale; y < 16 * scale; y++) {
    for (let x = 4 * scale; x < 16 * scale; x++) {
      if (x >= 8 * scale && x < 12 * scale) continue;
      pixels[4 * (y * width + x) + 3] = x < 8 * scale ? 255 : 128;
    }
  }
  return {getSize:()=>({width,height}), toBitmap:()=>pixels};
}

test('the native shape includes both visible parts and leaves the transparent gap open at different scales', () => {
  for (const scale of [1,1.25,2]) {
    const spans = figureShape(frame(scale),{width:20,height:20});
    assert.equal(spans.length,24);
    assert.deepEqual(spans.filter(r=>r.y===11),[
      {x:4,y:11,width:4,height:1},{x:12,y:11,width:4,height:1}
    ]);
  }
});

function fixture() {
  let image, time=0;
  const shapes=[], ignores=[];
  const bounds={x:80,y:90,width:20,height:20}, cursor={x:0,y:0};
  const window={
    webContents:{capturePage:async()=>image},
    isDestroyed:()=>false,
    setIgnoreMouseEvents:value=>ignores.push(value),
    setShape:rects=>shapes.push(rects),
    getBounds:()=>bounds, getContentBounds:()=>bounds,
    setPosition:(x,y)=>Object.assign(bounds,{x,y})
  };
  const screen={
    getCursorScreenPoint:()=>cursor, getDisplayMatching:()=>({scaleFactor:1}),
    getDisplayNearestPoint:()=>({workArea:{x:-200,y:0,width:400,height:300}})
  };
  const pointer=createRoamingPointer({window,screen,move:window.setPosition,now:()=>time});
  return {bounds,cursor,shapes,ignores,pointer,advance:ms=>{time+=ms;},send:frame=>{ image=frame; return pointer.tick(); }};
}

test('a fast click starts on the body even without prior hover and releases on another monitor', async () => {
  const {pointer,cursor,bounds,send,shapes,ignores}=fixture();
  await send(frame());
  assert.equal(shapes.length,1);
  assert.deepEqual(ignores,[false]);
  assert.equal(pointer.drag(true,.5,.5),false);
  assert.equal(pointer.drag(true,NaN,.5),false);
  Object.assign(cursor,{x:-35,y:50});
  assert.equal(pointer.drag(true,.25,.5),true);
  assert.deepEqual([bounds.x,bounds.y],[-40,40]);
  cursor.x=-55;
  pointer.drag(false);
  cursor.x=-130;
  pointer.tick();
  assert.equal(bounds.x,-60);
  assert.equal(pointer.paused(),false);
  pointer.reset();
  await send(frame());
  assert.deepEqual(shapes.at(-1),[]);
  assert.equal(pointer.drag(true,.25,.5),false);
});

test('aiming briefly pauses patrol over the margin while transparent gaps still pass clicks through', async () => {
  const {pointer,cursor,send,advance}=fixture();
  await send(frame());
  Object.assign(cursor,{x:86,y:99});
  assert.equal(pointer.paused(),true);
  advance(400);
  assert.equal(pointer.paused(),true);
  cursor.x=90;
  assert.equal(pointer.paused(),true);
  assert.equal(pointer.drag(true,.5,.45),false);
  advance(400);
  assert.equal(pointer.paused(),false);
});

test('an unreadable frame passes clicks through and a late capture cannot reshape the restored window', async () => {
  const {pointer,send,shapes,ignores,advance}=fixture();
  await send(frame());
  advance(80);
  await send(undefined);
  assert.deepEqual(ignores,[false,true]);
  advance(80);
  const pending=send(frame());
  pointer.reset();
  await pending;
  assert.deepEqual(shapes.at(-1),[]);
  assert.deepEqual(ignores,[false,true]);
});
