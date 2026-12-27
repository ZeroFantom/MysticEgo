import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createMusicBeat} from '../packages/ui/src/avatar/musicBeat.ts';

function stream(...kinds) {
  const tracks=kinds.map(kind=>Object.assign(new EventTarget(),{
    kind,readyState:'live',stops:0,stop(){this.stops++;this.readyState='ended'}
  }));
  return {getTracks:()=>tracks,getAudioTracks:()=>tracks.filter(track=>track.kind==='audio')};
}
function fixture() {
  const log={beats:[],opens:0,closes:0,disconnects:0,frame:null};
  const mediaDevices={};
  const audio=createMusicBeat(value=>log.beats.push(value),{
    navigator:{mediaDevices},
    AudioContext:class {
      constructor(){log.opens++}
      createMediaStreamSource(){return {connect(){},disconnect(){log.disconnects++}}}
      createAnalyser(){
        if(log.failSetup)throw Error('setup');
        return {frequencyBinCount:256,getByteFrequencyData(data){
          if(log.failFrame)throw Error('read');
          data.fill(255);
        }};
      }
      async close(){log.closes++}
    },
    requestAnimationFrame(fn){log.frame=fn;return 0},
    cancelAnimationFrame(id){assert.equal(id,0);log.frame=null}
  });
  return {audio,mediaDevices,log};
}
test('cleanup while the permission prompt is open releases a late stream without analysing it',async()=>{
  const {audio,log,mediaDevices}=fixture();
  const pending=Promise.withResolvers(), mic=stream('audio');
  mediaDevices.getUserMedia=()=>pending.promise;
  const start=audio.start();
  audio.stop();
  const before=log.beats.length;
  pending.resolve(mic);
  await start;
  assert.equal(mic.getTracks()[0].stops,1);
  assert.equal(log.opens,0);
  assert.equal(log.beats.length,before);
});
test('a late mic grant cannot replace a newer shared tab, ending video stops both tracks',async()=>{
  const {audio,log,mediaDevices}=fixture();
  const pending=Promise.withResolvers(), mic=stream('audio'), tab=stream('video','audio');
  mediaDevices.getUserMedia=()=>pending.promise;
  mediaDevices.getDisplayMedia=async options=>{
    assert.deepEqual(options,{audio:true,video:true});
    return tab;
  };
  const old=audio.start();
  await audio.start('shared');
  pending.resolve(mic);
  await old;
  assert.equal(mic.getTracks()[0].stops,1);
  assert.equal(log.opens,1);
  assert.equal(log.beats.at(-1),1);
  const oldFrame=log.frame;
  tab.getTracks()[0].dispatchEvent(new Event('ended'));
  oldFrame();
  audio.stop();
  assert.deepEqual(tab.getTracks().map(t=>t.stops),[1,1]);
  assert.equal(log.frame,null);
  assert.equal(log.beats.at(-1),0);
  assert.equal(log.disconnects,1);
  assert.equal(log.closes,1);
});
test('a video-only share is immediately released',async()=>{
  const {audio,log,mediaDevices}=fixture();
  const tab=stream('video');
  mediaDevices.getDisplayMedia=async()=>tab;
  await assert.rejects(audio.start('shared'),/нет общего звука/);
  assert.equal(tab.getTracks()[0].stops,1);
  assert.equal(log.opens,0);
});
test('setup and sampling errors release the context, stream and animation',async()=>{
  for (const failure of ['setup','first frame','later frame']) {
    const {audio,log,mediaDevices}=fixture();
    const mic=stream('audio');
    mediaDevices.getUserMedia=async()=>mic;
    log.failSetup=failure==='setup';
    log.failFrame=failure==='first frame';
    if (failure==='later frame'){
      await audio.start();
      log.failFrame=true;
      log.frame();
    } else await assert.rejects(audio.start(),/setup|read/);
    assert.equal(mic.getTracks()[0].stops,1);
    assert.equal(log.closes,1);
    assert.equal(log.frame,null);
    assert.equal(log.beats.at(-1),0);
  }
});
test('permission errors surface only for the current request',async()=>{
  const {audio,log,mediaDevices}=fixture();
  const pending=Promise.withResolvers();
  mediaDevices.getUserMedia=()=>pending.promise;
  const old=audio.start();
  mediaDevices.getUserMedia=async()=>{throw Error('denied')};
  await assert.rejects(audio.start(),/denied/);
  pending.reject(Error('stale'));
  await old;
  assert.equal(log.opens,0);
  assert.equal(log.beats.at(-1),0);
});
test('a stream that ended during permission handling never starts an analyser',async()=>{
  const {audio,log,mediaDevices}=fixture();
  const mic=stream('audio');
  mic.getTracks()[0].readyState='ended';
  mediaDevices.getUserMedia=async()=>mic;
  await audio.start();
  assert.equal(log.opens,0);
  assert.equal(mic.getTracks()[0].stops,1);
});
