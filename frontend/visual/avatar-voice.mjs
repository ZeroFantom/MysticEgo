// Exercise native media events and the React integration without a microphone, account or server.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright';

function silence(seconds) {
  const rate=8000, bytes=seconds*rate*2;
  const wav=Buffer.alloc(44+bytes);
  wav.write('RIFF',0);
  wav.writeUInt32LE(36+bytes,4);
  wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20); // PCM, mono, 16-bit
  wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(rate,24);
  wav.writeUInt32LE(rate*2,28);
  wav.writeUInt16LE(2,32);
  wav.writeUInt16LE(16,34);
  wav.write('data',36);
  wav.writeUInt32LE(bytes,40);
  return {name:'silence.wav',mimeType:'audio/wav',buffer:wav};
}
const timings=mouthCues=>({
  name:'cues.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({mouthCues}))
});
const first={start:0,end:6,value:'B'},second={start:12,end:18,value:'F'};
const recording=timings([first,second]);

const {outputFiles}=await build({
  bundle:true,write:false,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},
  stdin:{loader:'tsx',resolveDir:fileURLToPath(new URL('../',import.meta.url)),contents:`
    import {createRoot} from 'react-dom/client';
    import {RecordingPreview} from './packages/ui/src/avatar/voice/RecordingPreview';
    import {useAvatarVoice} from './packages/ui/src/avatar/voice/useAvatarVoice';
    const root=createRoot(document.getElementById('root'));
    function Preview() {
      const voice=useAvatarVoice();
      return <>
        <RecordingPreview voice={voice} onPlay={()=>document.body.dataset.started='yes'}/>
        <output>{[voice.speaking,voice.viseme,voice.speech].join('/')}</output>
        <button onClick={voice.stop}>Stop</button>
        <button onClick={()=>root.unmount()}>Unmount</button>
      </>;
    }
    root.render(<Preview/>);
  `}
});

const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try {
  const page=await browser.newPage({serviceWorkers:'block'});
  page.setDefaultTimeout(5000);
  const errors=[],requests=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.context().routeWebSocket('**/*',socket=>{requests.push(socket.url());return socket.close()});
  const origin='https://voice.invalid/';
  await page.context().route('**/*',route=>{
    const request=route.request();
    if (request.isNavigationRequest() && request.url()===origin)
      return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});
    requests.push(request.url());
    return route.abort();
  });
  await page.goto(origin);
  await page.evaluate(()=>{
    window.urls={created:[],revoked:[]};
    const create=URL.createObjectURL, revoke=URL.revokeObjectURL;
    URL.createObjectURL=file=>{
      const url=create(file);
      window.urls.created.push(url);
      return url;
    };
    URL.revokeObjectURL=url=>{window.urls.revoked.push(url);revoke(url)};
  });
  await page.addScriptTag({content:outputFiles[0].text});
  const summary=page.locator('summary'), audio=page.locator('audio');
  const cues=page.getByLabel('Rhubarb JSON cues');
  const frame=expected=>page.waitForFunction(value=>document.querySelector('output')?.textContent===value,expected);
  const seek=seconds=>audio.evaluate((player,time)=>{player.currentTime=time},seconds);
  async function play() {
    await page.waitForFunction(()=>document.querySelector('audio')?.readyState>=1);
    await audio.evaluate(player=>player.play());
  }
  const idle='false/aa/0', initial='true/ih/0.28';
  await summary.click();
  await page.getByLabel('Audio recording').setInputFiles(silence(18));
  assert.equal(await audio.count(),0);
  await cues.setInputFiles(recording);
  await frame(idle);
  await play();
  await frame(initial);
  assert.equal(await page.locator('body').getAttribute('data-started'),'yes');
  await seek(13);
  await frame('true/ou/0.48');
  await seek(7);
  await frame('true/aa/0'); // no cue in this interval, recording still playing
  await seek(1);
  await frame(initial);
  await summary.click();
  await frame(idle);
  assert.equal(await audio.evaluate(player=>player.paused),true);
  await summary.click();
  await play();
  await frame(initial);
  await page.getByRole('button',{name:'Stop'}).click();
  await frame(idle);
  assert.equal(await audio.evaluate(player=>player.paused),true);

  // Replacing cues during playback must dispose the active player, even if parsing fails.
  await play();
  await frame(initial);
  await cues.setInputFiles(timings([first,{...second,start:5}]));
  assert.match(await page.getByRole('alert').innerText(),/Rhubarb/);
  await frame(idle);
  assert.equal(await audio.count(),0);
  await page.waitForFunction(()=>window.urls.revoked.length===1);
  await cues.setInputFiles(recording);
  await play();
  await frame(initial);
  assert.equal(await page.getByRole('alert').count(),0);
  await seek(17.8);
  await page.waitForFunction(()=>document.querySelector('audio').ended);
  await frame(idle);
  await play();
  await frame(initial);
  await page.getByRole('button',{name:'Unmount'}).click();
  await page.waitForFunction(()=>window.urls.revoked.length===2);
  const {created,revoked}=await page.evaluate(()=>window.urls);
  assert.equal(new Set(created).size,2);
  assert.deepEqual(revoked,created);
  assert.deepEqual(errors,[]);
  assert.deepEqual(requests,[]);
  console.log('RecordingPreview: playback, seeks, pause, stop, end, replay, invalid cues and blob cleanup passed offline');
} finally {
  await browser.close();
}
