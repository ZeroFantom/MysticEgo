import {createRoot} from 'react-dom/client';
import {AvatarStage,type AvatarMood,type AvatarMotion} from '../packages/ui/src/avatar/AvatarStage';
import {createStarterVrm} from '../packages/ui/src/avatar/createStarterVrm';
import {createDanceClock} from '../packages/ui/src/avatar/danceClock';
import './mini.css';

const motions=['idle','wave','nod','sit','walk','dance'] as const satisfies readonly AvatarMotion[];
const moods=['neutral','happy','sad','angry','surprised'] as const satisfies readonly AvatarMood[];
type Pose={
  motion:typeof motions[number]; mood:AvatarMood; phaseSeconds:number;
  play:number; paused:boolean; bpm?:number;
};
declare global { interface Window {miniPose:(value:unknown)=>void} }

function valid(value:unknown):value is Pose {
  if(!value||typeof value!=='object')return false;
  const p=value as Pose;
  return motions.includes(p.motion)&&moods.includes(p.mood)&&typeof p.paused==='boolean'
    &&Number.isSafeInteger(p.play)&&p.play>=0
    &&Number.isFinite(p.phaseSeconds)&&p.phaseSeconds>=0&&p.phaseSeconds<=3600
    &&(p.bpm===undefined||p.bpm===0||(Number.isFinite(p.bpm)&&p.bpm>=50&&p.bpm<=200));
}

const root=createRoot(document.getElementById('mini')!);
let failed=false,revision=0,lastReport=-Infinity;
let source:Promise<string>|undefined;
function fail(){
  if(failed)return;
  failed=true;
  document.title='failed';
  // This can run while React is mounting a WebGL renderer.
  queueMicrotask(()=>root.unmount());
}
window.addEventListener('error',fail);
window.addEventListener('unhandledrejection',fail);
document.addEventListener('webglcontextlost',fail,true);

async function model(){
  if(new URLSearchParams(location.search).get('model')==='local')return '/model.vrm';
  const url=URL.createObjectURL(await createStarterVrm('scout','mini'));
  window.addEventListener('pagehide',()=>URL.revokeObjectURL(url),{once:true});
  return url;
}

async function apply(p:Pose){
  // A second transfer may seek within the same native play ID. Keep the
  // loaded rig but issue a fresh playback revision to AvatarStage.
  const id=++revision;
  const url=await (source??=model());
  if(failed||id!==revision)return;
  // ME1 and Android use wall seconds. AvatarStage uses choreography time,
  // including half time on fast tracks. Ask its manual clock for the ratio.
  const rate=p.motion==='dance'?createDanceClock()(0,1,0,1,{bpm:p.bpm}):1;
  const phase=p.phaseSeconds*rate;
  // The stage caps initialPhase at one hour. All 18 balanced phrases and
  // both mirrored variants repeat after 144s, even near the transfer limit.
  const initial=phase>3600?phase%144:phase;
  function playback(motion:AvatarMotion,seconds:number){
    // AvatarStage calls this **after** renderer.render, never during loading.
    if(failed||id!==revision||motion!==p.motion)return;
    const now=performance.now();
    if(now-lastReport<334)return;
    lastReport=now;
    const wall=p.phaseSeconds+(seconds-initial)/rate;
    document.title='frame:'+p.play+':'+(wall>3600?wall%3600:wall).toFixed(3);
  }
  // With a manual BPM, the shared dance clock follows the tempo instead of
  // the speed slider. Remove the tempo while paused to hold the exact phase.
  const pace=p.paused||!p.bpm?undefined:{bpm:p.bpm};
  const seated=p.motion==='sit';
  const wide=p.motion==='dance'||p.motion==='wave';
  const scout=url!=='/model.vrm';
  const appearance={
    zoom:wide?(scout?1.06:.97):1.16,vertical:seated?(scout?.015:-.09):-.035,yaw:0,light:1,
    speed:p.paused?0:1,idleMotion:'idle' as const,showOnSite:false,animateReplies:false
  };
  root.render(<AvatarStage url={url} mime=".vrm" motion={p.motion} mood={p.mood}
    play={id} initialPhase={initial} appearance={appearance} pace={pace}
    onPlayback={playback} onRigBound={count=>{if(!count)fail()}}/>);
}

window.miniPose=value=>{
  if(failed)return;
  if(!valid(value)){fail();return}
  void apply(value).catch(fail);
};
document.title='ready';
