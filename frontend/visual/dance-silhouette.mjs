// Render only the bundled Scout Mini. No screen, audio, user profile or media player.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright';

const width=1035, height=1035;
const interval=67/(389-1); // Approximate cadence from the local observation in #326.
const lag=6, playAt=5.68, duration=51-playAt;
const bandNumbers=[0,1,2,3];
const frontend=fileURLToPath(new URL('../',import.meta.url));
const {outputFiles}=await build({
  absWorkingDir:frontend,
  bundle:true, write:false, platform:'browser', jsx:'automatic',
  stdin:{loader:'tsx', resolveDir:frontend,contents:`
    import {createRoot} from 'react-dom/client';
    import {AvatarStage} from './packages/ui/src/avatar/AvatarStage';
    import {createStarterVrm} from './packages/ui/src/avatar/createStarterVrm';
    (async()=>{
      const file=await createStarterVrm('violet','mini');
      const url=URL.createObjectURL(file);
      const root=createRoot(document.getElementById('host'));
      // AvatarStage caps dt at 50 ms. Advance the motion clock by one exact
      // sample interval per render. No live beat, clip blending or physics.
      root.render(<AvatarStage url={url} mime=".vrm" motion="dance" beat={0} intensity={1}
        appearance={{speed:${interval}/.05}} onPlayback={(_,time)=>{window.poseTime=time}}/>);
    })();
  `},
});
const browser=await chromium.launch({
  executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']
});
// Probe the lowest box-punch poses on both sides, separately from the
// regular grid. Mixing these into the lag calculation would bias it.
const dips=[20.25,20.75,40.25,40.75];
const grid=Array.from({length:Math.floor(duration/interval)},(_,i)=>(i+1)*interval);
const times=[...grid,...dips].sort((a,b)=>a-b);
const rendered=[];
try {
  const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1,reducedMotion:'no-preference'});
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',route=>route.abort());
  await page.setContent('<style>div,canvas,body{height:100%;width:100%;margin:0}</style><div id="host"></div>');
  await page.evaluate(interval=>{
    let clock=0;
    const queue=[];
    window.requestAnimationFrame=fn=>queue.push(fn);
    window.step=time=>{
      clock=50*time/interval;
      for(const cb of queue.splice(0))cb(clock);
    };
    Object.defineProperty(performance,'now',{value:()=>clock});
  },interval);
  await page.addScriptTag({content:outputFiles[0].text});
  await page.waitForFunction(()=>document.querySelector('[data-phase=ready]'),null,{polling:50,timeout:15000});
  for(let n=0;n<times.length;n+=10){
    const rows=await page.evaluate(batch=>{
      const gl=document.querySelector('canvas').getContext('webgl2');
      const w=gl.drawingBufferWidth, h=gl.drawingBufferHeight;
      if(w!==innerWidth||h!==innerHeight)throw Error('Incorrect canvas dimensions');
      const rgba=new Uint8Array(w*h*4);
      const frames=[];
      for(const time of batch){
        window.step(time);
        gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
        const sum=[0,0,0,0],area=[0,0,0,0];
        let bottom=h,top=h,left=w,right=w;
        // Match desktop/roaming-pointer.mjs. Scan only non-transparent
        // pixels of this WebGL surface, counting rows from the top.
        for(let y=0;y<h;y++){
          const band=Math.floor(4*y/h);
          let offset=((h-1-y)*w)*4+3;
          for(let x=0;x<w;x++,offset+=4){
            if(!rgba[offset])continue;
            sum[band]+=x;
            area[band]++;
            bottom=Math.min(bottom,h-1-y);
            top=Math.min(top,y);
            left=Math.min(left,x);
            right=Math.min(right,w-1-x);
          }
        }
        if(area.includes(0))throw Error('Blank silhouette band at '+window.poseTime);
        if(Math.abs(window.poseTime-time)>1e-6||!Number.isFinite(window.poseTime))throw Error('Animation clock diverged');
        frames.push({time,x:sum.map((total,i)=>total/area[i]),
          fraction:area.reduce((a,b)=>a+b)/(w*h),bottom,edge:Math.min(bottom,top,left,right)});
      }
      return frames;
    },times.slice(n,n+10));
    rendered.push(...rows);
    assert.deepEqual(errors,[]);
  }
} finally { await browser.close(); }

const samples=rendered.filter(s=>!dips.includes(s.time));
const lowPoses=rendered.filter(s=>dips.includes(s.time));
assert.equal(samples.length,grid.length);
assert.equal(lowPoses.length,dips.length);
const range=series=>Math.max(...series)-Math.min(...series);
const mean=series=>series.reduce((a,b)=>a+b)/series.length;
function correlation(series){
  const center=values=>{const avg=mean(values);return values.map(value=>value-avg)};
  const a=center(series.slice(0,-lag)), b=center(series.slice(lag));
  const dot=(x,y)=>x.reduce((sum,v,i)=>sum+v*y[i],0);
  return dot(a,b)/Math.sqrt(dot(a,a)*dot(b,b));
}
const windows=[0,15,30].map(start=>samples.filter(s=>s.time>=start&&s.time<start+15));
const steady=samples.filter(s=>s.time+playAt>=13&&s.time+playAt<=51);
const correlations=bandNumbers.map(i=>correlation(steady.map(s=>s.x[i])));
const report={
  width,height,samples:samples.length,lagSeconds:lag*interval,windowCounts:windows.map(w=>w.length),
  rangePixels:windows.map(w=>bandNumbers.map(i=>Math.round(range(w.map(s=>s.x[i]))))),
  correlation:correlations.map(r=>Number(r.toFixed(3))),
  meanCoveragePercent:Number((100*mean(samples.map(s=>s.fraction))).toFixed(2)),
  dipBottomClearance:lowPoses.map(s=>s.bottom),
  bottomClearance:Math.min(...rendered.map(s=>s.bottom)),
  minimumEdgeClearance:Math.min(...rendered.map(s=>s.edge)),
};
console.log(JSON.stringify(report));
assert.ok(report.bottomClearance>=height*.03,'Feet too close to the lower edge');
assert.ok(report.minimumEdgeClearance>0,'Silhouette touches a canvas edge');
assert.ok(correlations.slice(1,3).every(r=>Math.abs(r)<.9),'Middle bands repeat at the tested lag');
