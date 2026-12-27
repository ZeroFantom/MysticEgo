import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseMouthCues, poseAt, textPose, SpeechClock} from '../packages/ui/src/avatar/voice/lipSync.ts';
import {followRecording, speakText} from '../packages/ui/src/avatar/voice/playback.ts';

const sample={mouthCues:[{start:0,end:.2,value:'B'},{start:.2,end:.4,value:'F'},{start:.6,end:.7,value:'X'}]};
test('timestamped mouth poses follow the media clock even after backward seek',()=>{
  const cues=parseMouthCues(sample);
  assert.equal(poseAt(cues,.2).viseme,'ou');
  assert.equal(poseAt(cues,.199).viseme,'ih');
  for(const time of [-1,.4,.5,.6,100,NaN])assert.equal(poseAt(cues,time).speech,0);
  assert.equal(poseAt(cues,.37).viseme,'ou');
  assert.equal(poseAt(cues,.01).viseme,'ih');
});
test('reject malformed / oversized timing data, including overlapping frames',()=>{
  const cue=sample.mouthCues[0];
  for(const v of [null,{},[],{mouthCues:[]},{mouthCues:Array(20001).fill(cue)},
    ...[null,{...cue,start:-1},{...cue,end:.0},{...cue,end:Infinity},{...cue,end:3601},
        {...cue,start:'0'},{...cue,value:'constructor'},{...cue,value:['D']}].map(x=>({mouthCues:[x]})),
    {mouthCues:[cue,cue]},{mouthCues:[sample.mouthCues[1],cue]}]){
    assert.throws(()=>parseMouthCues(v));
  }
});
test('a late boundary event cannot rewind to an older word, or skip a pause',()=>{
  const text='Оля, привет!';
  const clock=new SpeechClock(text,1000);
  assert.equal(clock.pose(1000).viseme,'oh');
  clock.boundary(5,1500);
  clock.boundary(0,1510);
  assert.equal(clock.pose(1510).speech,0);
  clock.pause(1520);
  assert.equal(clock.pose(2020).speech,0);
  clock.resume(3020);
  assert.equal(clock.pose(3020).speech,0);
  assert.equal(clock.pose(3230).viseme,'ih');
  assert.equal(clock.pose(9020).speech,0);
  assert.equal(textPose('м').speech,0);
  assert.equal(textPose('У').viseme,'ou');
  assert.equal(textPose('，').speech,0);
});
function mockRuntime(){
  let now=1000,task=null,canceled=0,utterance;
  const states=[];
  const runtime={
    now:()=>now,
    request:cb=>{task=cb;return 7},
    cancel:()=>{task=null},
    speak:(text,handlers)=>{utterance={text,...handlers};return ()=>{canceled++}}
  };
  return {runtime,states,publish:state=>states.push(state),step:ms=>{now+=ms;const run=task;task=null;run?.()},
    get active(){return task!==null},get canceled(){return canceled},get voice(){return utterance}};
}
test('native synthesis follows boundaries, pause/resume, cancel and late callbacks',()=>{
  const t=mockRuntime();
  const dispose=speakText('Оля, привет!',true,t.publish,t.runtime);
  const u=t.voice;
  assert.equal(t.active,false);
  u.start();
  assert.equal(t.states.at(-1).viseme,'oh');
  t.step(480);u.boundary(5);
  assert.equal(t.states.at(-1).speech,0);
  u.pause();t.step(750);
  assert.equal(t.active,false);
  u.resume();t.step(196);
  assert.equal(t.states.at(-1).viseme,'ih');
  dispose();dispose();
  assert.equal(t.canceled,1);
  const count=t.states.length;
  u.start();u.error();u.resume();u.end();t.step(200);
  assert.equal(t.states.length,count);
  assert.equal(t.active,false);
});
test('silent animation finishes, including a one-character clip, without canceling other speech',()=>{
  const t=mockRuntime();
  const dispose=speakText('а',false,t.publish,t.runtime);
  assert.equal(t.voice,undefined);
  assert.ok(t.states.at(-1).speech>0);
  t.step(1000);
  assert.equal(t.states.at(-1).speaking,false);
  assert.equal(t.active,false);
  dispose();assert.equal(t.canceled,0);
});
test('error before speech starts uses a bounded silent fallback, end after replacement is ignored',()=>{
  const t=mockRuntime();
  speakText('О',true,t.publish,t.runtime);
  t.voice.error();t.voice.end();
  assert.ok(t.states.at(-1).speech>0);
  t.step(500);assert.equal(t.states.at(-1).speaking,false);
  assert.equal(t.active,false);
});
test('a failed or ended voice cannot animate forever',()=>{
  for(const key of ['error','end']){
    const t=mockRuntime();
    speakText('а',true,t.publish,t.runtime);
    t.voice.start();t.voice[key]();t.step(150);
    assert.equal(t.active,false);
    assert.equal(t.states.at(-1).speaking,false);
    assert.equal(t.states.at(-1).speech,0);
  }
});
test('recording follows pause, seek and replay without stale frames or handlers',()=>{
  const audio=Object.assign(new EventTarget(),{currentTime:.25,paused:false,pause(){this.paused=true;this.dispatchEvent(new Event('pause'))}});
  const t=mockRuntime();
  const dispose=followRecording(audio,parseMouthCues(sample),t.publish,t.runtime);
  assert.equal(t.states.at(-1).viseme,'ou');
  audio.currentTime=.1;t.step(400);assert.equal(t.states.at(-1).viseme,'ih');
  audio.pause();assert.equal(t.active,false);assert.equal(t.states.at(-1).speech,0);
  audio.currentTime=.26;audio.paused=false;audio.dispatchEvent(new Event('playing'));
  assert.equal(t.states.at(-1).viseme,'ou');
  audio.dispatchEvent(new Event('waiting'));assert.equal(t.active,false);
  audio.dispatchEvent(new Event('playing'));assert.equal(t.active,true);
  dispose();const count=t.states.length;
  audio.dispatchEvent(new Event('playing'));t.step(500);
  assert.equal(t.states.length,count);assert.equal(t.active,false);assert.equal(audio.paused,true);
});
