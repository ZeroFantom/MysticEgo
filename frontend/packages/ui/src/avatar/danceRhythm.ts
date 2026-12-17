export type DanceRhythm={bpm:number;confidence:number;energy:number;lastBeatMs:number};
const unit=(value:number)=>Number.isFinite(value)?Math.min(1,Math.max(0,value)):0;
const blend=(from:number,to:number,dt:number,tau:number)=>from+(to-from)*(1-Math.exp(-dt/tau));

// Convert the current FFT bins to two scalar levels. Use physical frequencies
// rather than fixed bin indices so 44.1/48/96 kHz sources behave similarly.
export function danceLevels(db:Float32Array,sampleRate:number){
 const bin=sampleRate/(2*db.length);
 let low=0,all=0;
 for(let i=1;i<db.length&&i*bin<=6000;i++){
  const power=Number.isFinite(db[i])?10**(Math.min(0,db[i])/10):0;
  all+=power;
  if(i*bin<=220)low+=power;
 }
 // Blackman-windowed FFT magnitudes are below time-domain peaks. Map a
 // sustained signal around -14 dBFS RMS to the upper end of dance energy.
 return {accent:unit(Math.sqrt(low)*2+Math.sqrt(all)*.4),level:unit(Math.sqrt(all)*9)};
}

// Only scalar envelopes and a short list of inter-onset intervals survive a frame.
// Avoid inferring a downbeat or a tempo from silence or sustained notes.
export function createDanceRhythm(){
 let lastTime=-Infinity,lastBeat=-Infinity,lastSound=-Infinity;
 let previous=0,baseline=0,energy=0,period=0,confidence=0,pulse=0;
 const gaps:number[]=[];
 function reset(){
  gaps.length=0;
  period=confidence=baseline=previous=pulse=energy=0;
  lastBeat=lastSound=-Infinity;
 }
 function onset(now:number){
  const gap=now-lastBeat;
  if(gap<300)return;
  lastBeat=now;
  pulse=1;
  if(gap>1050){
   if(gap>2100||!period||Math.abs(gap-2*period)>100){
    gaps.length=0;
    period=confidence=0;
   }
   return;
  }
  gaps.push(gap);
  if(gaps.length>6)gaps.shift();
  // A pair of delayed animation frames should not displace a stable tempo.
  // Choose the densest cluster, preferring newer intervals when counts tie.
  let agree:number[]=[];
  for(const candidate of gaps){
   const cluster=gaps.filter(ms=>Math.abs(ms-candidate)<=Math.max(42,candidate*.10));
   if(cluster.length>=agree.length)agree=cluster;
  }
  const target=agree.reduce((sum,n)=>sum+n,0)/agree.length;
  // Dampen frame quantization, but reacquire a genuinely new tempo promptly.
  if(!period||Math.abs(period-target)>period*.10)period=target;
  else period+=(target-period)*.35;
  confidence=unit((agree.length-1)/3)*agree.length/gaps.length;
 }
 return function update(now:number,accent:number,level=accent){
  const elapsed=now-lastTime;
  if(elapsed>1000||elapsed<0)reset();
  lastTime=now;
  const dt=Number.isFinite(elapsed)?Math.max(0,Math.min(elapsed,100)):16;
  const bass=unit(accent),volume=unit(level);
  if(volume>.008)lastSound=now;
  if(now-lastSound>1200)reset();
  else{
   energy=blend(energy,Math.sqrt(volume),dt,volume>energy*energy?85:540);
   pulse=blend(pulse,0,dt,125);
   const rise=bass-previous;
   if(bass>.025&&rise>Math.max(.012,baseline*.18)&&bass>baseline*1.35)onset(now);
   baseline=blend(baseline,bass,dt,230);
   previous=bass;
  }
  const reliability=period?confidence*unit(2.35-(now-lastBeat)/period):0;
  const rhythm:DanceRhythm={bpm:reliability?60000/period:0,confidence:reliability,
   energy:unit(energy),lastBeatMs:Number.isFinite(lastBeat)?lastBeat:0};
  return {beat:unit(pulse*(.35+.65*energy)),rhythm};
 };
}
