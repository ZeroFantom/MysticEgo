import test from 'node:test';
import assert from 'node:assert/strict';
import {companionLoginOrigin, chooseDestination, startRoaming, stepTowards, supportsRoaming} from './desktop-roaming.mjs';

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
  const stop=startRoaming({window:{getBounds:()=>bounds,isDestroyed:()=>false,setPosition:()=>{moved=true;}},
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
