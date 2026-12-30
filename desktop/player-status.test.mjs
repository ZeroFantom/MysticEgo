import assert from 'node:assert/strict';
import {test} from 'node:test';
import {personalSession, playingOnLinux, watchPlayback} from './player-status.mjs';

test('only the packaged personal desktop may observe a media session',()=>{
  const env={MYSTICEGO_DESKTOP_SCOPE:'audit',MYSTICEGO_PERSONAL_COMPANION:'1',MYSTICEGO_COMPANION_OWNER:'owner'};
  for(const platform of ['linux','win32'])assert.equal(personalSession(platform,env),true);
  for(const patch of [{MYSTICEGO_DESKTOP_SCOPE:'agent'},{MYSTICEGO_PERSONAL_COMPANION:''},
    {MYSTICEGO_DESKTOP_DEV_URL:'http://localhost'},{MYSTICEGO_AVATAR_HANDOFF:'1'},{MYSTICEGO_COMPANION_OWNER:''}])
    assert.equal(personalSession('linux',{...env,...patch}),false);
});
test('MPRIS reads the playback property only and never mistakes a paused player for music',async()=>{
  for(const status of ['Playing','Paused','Stopped']){
    const calls=[];
    const result=await playingOnLinux(undefined,async args=>{
      if(args.at(-1)==='org.freedesktop.DBus.ListNames')return "(['org.other', 'org.mpris.MediaPlayer2.closed', 'org.mpris.MediaPlayer2.app-1'],)";
      assert.equal(args.at(-1),'PlaybackStatus');
      calls.push(args[1]);
      if(args[1].endsWith('closed'))throw Error();
      return "(<'"+status+"'>,)\n";
    });
    assert.equal(result,status==='Playing');
    assert.deepEqual(calls,['org.mpris.MediaPlayer2.closed','org.mpris.MediaPlayer2.app-1']);
  }
});
test('logout or cancellation while a player replies cannot start a dance',async()=>{
  for(const cancelled of [true,false]){
    let valid=true,complete;
    const values=[];
    const stop=watchPlayback({platform:'linux',valid:()=>valid,update:value=>values.push(value),
      linux:()=>new Promise(resolve=>complete=resolve)});
    valid=false;
    if(cancelled)stop();
    complete(true);
    await new Promise(setImmediate);
    assert.deepEqual(values,cancelled?[]:['off']);
    stop();
  }
});
