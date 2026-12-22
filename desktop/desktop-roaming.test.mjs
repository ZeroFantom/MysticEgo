import test from 'node:test';
import assert from 'node:assert/strict';
import {companionLoginOrigin, chooseDestination, roamingSession, startRoaming, stepTowards, supportsRoaming} from './desktop-roaming.mjs';

const local = {XDG_SESSION_TYPE:'x11', DISPLAY:':1', XDG_CURRENT_DESKTOP:'KDE', MYSTICEGO_PERSONAL_COMPANION:'1', MYSTICEGO_DESKTOP_SCOPE:'audit'};
test('only a manually launched personal Audit on local Plasma X11 can enable the mode', () => {
  assert.ok(supportsRoaming('linux', local));
  for (const delta of [{MYSTICEGO_DESKTOP_SCOPE:'agent'}, {MYSTICEGO_PERSONAL_COMPANION:''},
    {DISPLAY:'other:1'}, {XDG_SESSION_TYPE:'wayland'}, {MYSTICEGO_AVATAR_HANDOFF:'1'}, {MYSTICEGO_DESKTOP_DEV_URL:'http://localhost'}])
    assert.equal(supportsRoaming('linux', {...local, ...delta}), false);
});

const area = {x:-600,y:20,width:600,height:490};
const bounds = {x:-500,y:220,width:160,height:200};
const toDip = ({x,y}) => ({x:x/2,y:y/2});
test('places avatar above accessible target, or below one near the top, on the same scaled display', () => {
  const snapshot = {status:'ok', elements:[
    {role:'button',x:400,y:500,width:100,height:30}, {role:'text',x:-800,y:500,width:60,height:30},
    {role:'button',x:-800,y:500,width:80,height:30}, {role:'tab',x:-1120,y:50,width:80,height:30}]};
  assert.deepEqual(chooseDestination(snapshot,area,bounds,toDip,0),{x:-460,y:50,kind:'element'});
  assert.deepEqual(chooseDestination(snapshot,area,bounds,toDip,1),{x:-600,y:40,kind:'element'});
  assert.deepEqual(chooseDestination(null,area,bounds,toDip,0),{x:-160,y:310,kind:'desktop'});
  assert.deepEqual(stepTowards(bounds,{x:-488,y:229}),{x:-494,y:225});
});

test('stopping while geometry is pending discards the snapshot without moving the window', async () => {
  let release, signal, moved=false;
  const stop=startRoaming({window:{getBounds:()=>bounds,isDestroyed:()=>false},move:()=>{moved=true;},
    screen:{getDisplayMatching:()=>({id:1,workArea:area}),screenToDipPoint:toDip},
    snapshot:s=>{signal=s;return new Promise(resolve=>{release=resolve;});},
    onMotion:()=>assert.fail('late motion'),onStatus:()=>assert.fail('late status')});
  stop(); release({status:'ok',elements:[]});
  await Promise.resolve();
  assert.equal(signal.aborted,true); assert.equal(moved,false);
});

test('follows a current window edge when controls disappear, then patrols after the window disappears', () => {
  const active = {status:'partial', elements:[], windows:[{x:-1060,y:320,width:500,height:200}]};
  const first = chooseDestination(active,area,bounds,toDip,0);
  assert.deepEqual(first,{x:-440,y:260,kind:'window'});
  active.windows[0].x -= 40;
  assert.equal(chooseDestination(active,area,bounds,toDip,0).x,first.x-20);
  active.windows=[];
  assert.equal(chooseDestination(active,area,bounds,toDip,0).kind,'desktop');
});

test('personal Audit signs into its verified station origin while station and handoff stay local', () => {
  const env = {...local, MYSTICEGO_PERSONAL_AUTH:'https://auth.example', MYSTICEGO_DESKTOP_AUTH_URL:'http://127.0.0.1:5350'};
  assert.equal(companionLoginOrigin(env,true),'https://auth.example');
  assert.equal(companionLoginOrigin({...env,MYSTICEGO_AVATAR_HANDOFF:'1'},true),'http://127.0.0.1:5350');
  assert.equal(companionLoginOrigin(env,false),'http://127.0.0.1:5350');
  for (const bad of ['https://user@auth.example','http://auth.example','https://auth.example/other'])
    assert.throws(()=>companionLoginOrigin({...env,MYSTICEGO_PERSONAL_AUTH:bad},true));
});

function patrol({start = -1060, bottom = 40, data, pause = () => false} = {}) {
  const box = {x:start, y:340, width:120, height:180};
  const work = {x:-1100, y:20, width:1000, height:600};
  const display = {id:2, scaleFactor:1.25, workArea:work, bounds:{x:-1100,y:0,width:1000,height:620+bottom}};
  const events = [], positions = [];
  let time = 0;
  let geometry = data ?? {
    status:'ok', windows:[{x:-950,y:280,width:625,height:345}],
    elements:[{x:-850,y:475,width:120,height:40,role:'button'}]
  };
  const session = roamingSession({
    window:{getBounds:()=>({...box}),isDestroyed:()=>false},
    screen:{getDisplayMatching:()=>display,screenToDipPoint:({x,y})=>({x:x/1.25,y:y/1.25})},
    now:()=>time,paused:pause,
    snapshot:()=>geometry,
    move:(x,y)=>{box.x=x;box.y=y;positions.push({x,y});},
    onMotion:motion=>events.push({motion,time,x:box.x,y:box.y}),onStatus:()=>{}
  });
  async function advance(until, limit=400) {
    for(let i=0;i<limit;i++){
      await session.tick(); time+=50;
      if(until())return;
    }
    assert.fail('Unexpected sequence '+JSON.stringify(events));
  }
  return {advance, box, display, events,positions,session, change:next=>{geometry=next}};
}

test('the first side contact recoils once, takes a different path, seats the hips, then visits the panel and controls',async()=>{
  for(const start of [-1060,-226]){
    const {advance,events,box,positions,session}=patrol({start});
    await advance(()=>events.at(-1)?.motion==='bump');
    const impact=events.at(-1);
    await advance(()=>events.at(-1)?.motion==='walk');
    const after=events.at(-1);
    assert.ok(after.time-impact.time>=600);
    assert.ok((after.x-impact.x)*(start===-1060?-1:1)>=24);
    await advance(()=>events.at(-1)?.motion==='perch');
    assert.equal(events.filter(e=>e.motion==='bump').length,1);
    assert.ok(Math.abs((box.y+Math.round(.6*box.height))-224)<=1);
    assert.ok(box.x>=-760&&box.x+box.width<=-260);
    await advance(()=>events.at(-1)?.motion==='taskbar');
    assert.ok(Math.abs(box.y+box.height-620)<=1);
    await advance(()=>events.at(-1)?.motion==='perch');
    assert.ok(Math.abs(box.y+box.height-380)<=1);
    assert.ok(positions.every(({x,y})=>x>=-1100&&x+box.width<=-100&&y>=20&&y+box.height<=620));
    session.stop();
  }
});

test('a side panel, hidden panel or display boundary is not reported as a lower taskbar',async()=>{
  const {advance,display,events,session}=patrol({bottom:0,data:{status:'partial',windows:[]}});
  display.bounds.width+=50;
  await advance(()=>events.filter(e=>e.motion==='perch').length===2);
  assert.ok(!events.some(e=>e.motion==='taskbar'||e.motion==='bump'));
  session.stop();
});

test('a grab interrupts recoil and a covered figure remains stationary until visible',async()=>{
  let paused=false;
  const {advance,events,box,session,positions,change}=patrol({pause:()=>paused});
  await advance(()=>events.at(-1)?.motion==='bump');
  paused=true;
  const count=positions.length;
  box.x=-880; box.y=100;
  for(let i=0;i<16;i++)await session.tick();
  paused=false;
  change({status:'partial',reason:'covered'});
  await advance(()=>events.at(-1)?.motion==='perch');
  assert.equal(positions.length,count);
  change({status:'partial',windows:[]});
  await advance(()=>positions.length>count);
  assert.equal(events.at(-1).motion,'walk');
  assert.ok(box.x>-880&&box.y>100);
  session.stop();
});

test('a panel position is re-evaluated if the display changes while seated',async()=>{
  const {advance,display,events,box,session}=patrol({data:{status:'partial',windows:[]}});
  await advance(()=>events.at(-1)?.motion==='taskbar');
  display.workArea.height+=40;
  await advance(()=>events.at(-1)?.motion==='perch');
  assert.ok(Math.abs(box.y+box.height-660)<=1);
  session.stop();
});

test('a window standing on the panel does not trigger a bump loop, moving it clears the blocked route', async()=>{
  const {advance,events,box,change,session}=patrol({data:{
    status:'partial',windows:[{x:-950,y:25,width:625,height:750}]
  }});
  await advance(()=>events.filter(e=>e.motion==='taskbar').length===3);
  assert.equal(events.filter(e=>e.motion==='bump').length,1);
  assert.ok(box.x+box.width*.7<=-760);
  change({status:'partial',windows:[]});
  await advance(()=>box.x>-740);
  session.stop();
});
