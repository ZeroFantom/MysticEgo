// One mounted VRM, a new play ID per transfer. No device, microphone or external URLs.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright';

const frontend=fileURLToPath(new URL('../',import.meta.url));
const {outputFiles}=await build({
  absWorkingDir:frontend,bundle:true,write:false,platform:'browser',jsx:'automatic',
  stdin:{loader:'tsx',resolveDir:frontend,contents:`
    import {createRoot} from 'react-dom/client';
    import {flushSync} from 'react-dom';
    import {AvatarStage} from './packages/ui/src/avatar/AvatarStage';
    import {createStarterVrm} from './packages/ui/src/avatar/createStarterVrm';
    (async()=>{
      const root=createRoot(document.querySelector('#host'));
      const url=URL.createObjectURL(await createStarterVrm('violet','mini'));
      window.readyCount=0;
      window.move=(motion,play,initialPhase)=>{
        flushSync(()=>root.render(<AvatarStage url={url} mime=".vrm" motion={motion} play={play}
          initialPhase={initialPhase} onReady={()=>window.readyCount++}
          onPlayback={(name,time)=>{window.frame={name,time}}}/>));
      };
      window.move('wave',1,0);
    })();
  `},
});
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
  const page=await browser.newPage({viewport:{width:360,height:640},reducedMotion:'no-preference'});
  await page.route('**/*',route=>route.abort());
  await page.setContent('<style>div,canvas,body{height:100%;width:100%;margin:0}</style><div id="host"></div>');
  await page.evaluate(()=>{
    let clock=0;
    const queue=[];
    window.requestAnimationFrame=cb=>queue.push(cb);
    Object.defineProperty(performance,'now',{value:()=>clock});
    window.tick=()=>{
      clock+=1000/60;
      for(const cb of queue.splice(0))cb(clock);
      return window.frame;
    };
  });
  await page.addScriptTag({content:outputFiles[0].text});
  await page.waitForFunction(()=>document.querySelector('[data-phase=ready]'),null,{polling:50,timeout:15000});
  const rows=await page.evaluate(()=>{
    const canvas=document.querySelector('canvas');
    const command=(name,id,phase)=>{window.move(name,id,phase);return window.tick()};
    const frames=[window.tick(),command('dance',2,7),window.tick(),command('dance',3,13),
      command('dance',3,3),command('talk',3,0),command('dance',3,0),command('dance',4,0),
      command('sit',5,4.25),command('walk',6,2)];
    return {frames,sameCanvas:canvas===document.querySelector('canvas'),ready:window.readyCount};
  });
  assert.equal(rows.sameCanvas,true);
  assert.equal(rows.ready,1);
  const expected=[['wave',0],['dance',7],['dance',7+1/60],['dance',13],['dance',13+1/60],
    ['talk',0],['dance',13+2/60],['dance',0],['sit',4.25],['walk',2]];
  for(const [i,[name,start]] of expected.entries()){
    const frame=rows.frames[i];
    assert.equal(frame.name,name);
    assert.ok(Math.abs(frame.time-start-1/60)<1e-6,`frame ${i} — ${name} expected ${start}+1/60, got ${frame.time}`);
  }
  console.log('PASS mounted VRM, repeated transfer, resume after speech and explicit restart',rows.frames);
} finally { await browser.close(); }
