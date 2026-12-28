import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {join} from 'node:path';

if(!process.argv[2])throw Error('Usage: node frontend/mini/test.mjs <destdir>');
const {chromium}=createRequire(new URL('../visual/package.json',import.meta.url))('playwright');
const origin='https://mini.mysticego.invalid';
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const page=await browser.newPage({viewport:{width:155,height:216},isMobile:true,deviceScaleFactor:1});
page.setDefaultTimeout(20000);
const errors=[],unexpected=[];
let local,loads=0;
try{
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    const files={'/mini.css':'text/css','/mini.js':'text/javascript','/index.html':'text/html'};
    if(url.origin===origin&&Object.hasOwn(files,url.pathname)){
      return route.fulfill({path:join(process.argv[2],url.pathname),contentType:files[url.pathname]});
    }
    if(url.href===origin+'/model.vrm'&&local){
      loads++;
      return route.fulfill({body:local,contentType:'model/gltf-binary'});
    }
    unexpected.push(url.href);
    return route.abort();
  });
  await page.addInitScript(()=>{
    // Reuse the generated Scout as a self-contained local fixture.
    const make=URL.createObjectURL;
    URL.createObjectURL=file=>{
      if(file instanceof File&&file.name.endsWith('.vrm'))window.scout=file;
      return make(file);
    };
    window.framesSeen=[];
    new MutationObserver(records=>{
      if(!records.some(record=>record.target.nodeName==='TITLE'))return;
      if(!document.title.startsWith('frame:'))return;
      // Read the same drawing buffer before the compositor clears it.
      const time=performance.now();
      const canvas=document.querySelector('canvas'),out=document.createElement('canvas');
      out.width=canvas.width;out.height=canvas.height;
      const ctx=out.getContext('2d');
      ctx.drawImage(canvas,0,0);
      const data=ctx.getImageData(0,0,out.width,out.height).data;
      let solid=0,clear=0;
      for(let i=3;i<data.length;i+=4){
        if(data[i]===255)solid++;
        if(!data[i])clear++;
      }
      window.framesSeen.push({time,solid,clear,title:document.title});
    }).observe(document,{subtree:true,childList:true});
  });
  async function open(model){
    await page.goto(origin+'/index.html?model='+model);
    await page.waitForFunction(()=>document.title==='ready'&&typeof window.miniPose==='function');
    assert.equal(await page.locator('canvas').count(),0);
  }
  async function pose(play,phaseSeconds,bpm,paused=true,motion='dance'){
    await page.evaluate(p=>window.miniPose(p),{motion,phaseSeconds,play,paused,bpm,mood:'happy'});
    await page.waitForFunction(({play,phaseSeconds,paused})=>{
      const [,id,time]=document.title.split(':');
      return document.title==='failed'||(+id===play&&(paused?+time===phaseSeconds:+time>phaseSeconds));
    },{play,phaseSeconds,paused});
    assert.notEqual(await page.title(),'failed');
  }
  await open('demo');
  async function pausedSilhouette(seconds,bpm){
    await pose(1,seconds,bpm);
    // Allow pose interpolation to complete on slow software WebGL too.
    await page.evaluate(async()=>{
      for(let i=0;i<20;i++)await new Promise(requestAnimationFrame);
    });
    assert.equal(await page.title(),'frame:1:'+seconds.toFixed(3));
    return page.screenshot({omitBackground:true});
  }
  // Both pauses represent choreography time 4 at different tempos. A seek
  // with the same ID must also be able to move to a different step.
  const slow=await pausedSilhouette(4.8,100);
  const fast=await pausedSilhouette(6,160);
  assert.ok(slow.equals(fast),'Tempo conversion changed the paused pose');
  assert.ok(!slow.equals(await pausedSilhouette(3.5,160)),'Same-ID seek did not change the pose');
  await pose(2,3.5,160,false);
  await page.waitForFunction(()=>+document.title.split(':')[2]>3.7);
  const frames=await page.evaluate(()=>window.framesSeen);
  assert.ok(frames.length>=3&&frames[0].solid>500&&frames[0].clear>500,'First frame must contain both model and transparency');
  for(let i=1;i<frames.length;i++)assert.ok(frames[i].time-frames[i-1].time>320,'Too many frame reports');
  local=Buffer.from(await page.evaluate(async()=>Array.from(new Uint8Array(await window.scout.arrayBuffer()))));
  await open('local');
  assert.equal(loads,0);
  await pose(3,3599,140);
  for(const [i,motion] of ['idle','walk','sit','nod','wave'].entries())await pose(4+i,.2,120,true,motion);
  assert.equal(loads,1,'Transfers must reuse the loaded VRM');
  assert.ok(await page.evaluate(()=>window.framesSeen[0].solid>500));

  // Malformed assets referencing a remote binary must fail in isolation.
  local=Buffer.from(JSON.stringify({asset:{version:'2.0'},buffers:[{uri:'https://remote.invalid/data.bin',byteLength:36}],
    bufferViews:[{buffer:0,byteLength:36}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3'}],
    scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0}}]}]}));
  await open('local');
  await page.evaluate(()=>window.miniPose({motion:'idle',mood:'neutral',phaseSeconds:0,paused:false,play:9}));
  await page.waitForFunction(()=>document.title==='failed');
  assert.equal(await page.evaluate(()=>window.framesSeen.length),0);
  assert.deepEqual(unexpected,[]);
  assert.deepEqual(errors,[]);
  console.log('Mini VRM passed: transparent WebGL, seek, pause, clock, local transfer, isolated failure');
}finally{
  await browser.close();
}
