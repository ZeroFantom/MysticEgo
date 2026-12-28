import type {DanceRhythm} from './danceRhythm';

export type DanceStyle='calm'|'balanced'|'lively';
export type DancePace={bpm?:number;style?:DanceStyle;rhythm?:DanceRhythm};

// A visible dance can span several display refreshes per frame. Keep the
// choreography clock independent of the smaller integration step for physics.
export function createVisibleDanceTimer(page:EventTarget & {readonly hidden:boolean}){
 let previous:number|undefined;
 const reset=()=>{previous=undefined};
 // A hidden WebView may not get a single frame before it becomes visible again.
 page.addEventListener('visibilitychange',reset);
 return {
  delta(now:number,playing:boolean,restart:boolean){
   if(!playing||page.hidden){reset();return 0}
   const last=previous;
   previous=now;
   return restart||last===undefined?0:Math.max(0,now-last)/1000;
  },
  dispose(){page.removeEventListener('visibilitychange',reset)}
 };
}

// Local choreography uses 0.5 s per count. Never seek the pose backwards when
// the estimate changes. Correct the phase a little at a time near beat onsets.
export function createDanceClock(){
 let previousHalf:boolean|undefined;
 return function tick(time:number,dt:number,now:number,speed:number,pace?:DancePace){
  const rhythm=pace?.rhythm;
  const manual=pace?.bpm;
  const measured=!!rhythm && rhythm.confidence>=.6 && rhythm.bpm>=50 && rhythm.bpm<=200
    && now>=rhythm.lastBeatMs && now-rhythm.lastBeatMs<2000;
  const bpm=manual&&manual>=50&&manual<=200?manual:measured?rhythm!.bpm:0;
  if(!bpm){
   if(!rhythm)previousHalf=undefined;
   return time+dt*speed;
  }
  // Hysteresis prevents an unstable estimate near 140 BPM from alternating
  // between normal and half time. Manual input is exact.
  const half:boolean=manual||previousHalf===undefined?bpm>140:bpm>(previousHalf?138:142);
  previousHalf=manual?undefined:half;
  const rate=bpm/(half?240:120);
  let step=dt*rate;
  if(!manual&&measured){
   // A fast track has two possible alternating downbeats. Align to the nearer
   // beat instead of changing which leg supports the body on every onset.
   const interval=half?.25:.5;
   const delta=(now-rhythm!.lastBeatMs)*rate/1000-(time+step);
   const error=delta-Math.round(delta/interval)*interval;
   step+=Math.max(-step*.30,Math.min(step*.30,error*dt*4));
  }
  return time+step;
 };
}

// Latch each phrase so a sudden energy change cannot move the planted foot.
export function danceStyle(pace?:DancePace):DanceStyle{
 if(pace?.style)return pace.style;
 const r=pace?.rhythm;
 if(!r||r.confidence<.6||!(r.bpm>=50&&r.bpm<=200))return 'balanced';
 if(r.energy>.7 || (r.bpm>135&&r.energy>.45))return 'lively';
 if(r.energy<.35 || r.bpm<85)return 'calm';
 return 'balanced';
}
