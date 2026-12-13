import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright';

const {outputFiles} = await build({
  entryPoints:[fileURLToPath(new URL('./fixtures/avatar-hit-test.tsx',import.meta.url))],
  bundle:true, write:false, format:'esm', jsx:'automatic', define:{'process.env.NODE_ENV':'"production"'},
});
const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  args:['--use-angle=swiftshader', '--enable-unsafe-swiftshader']});
try {
  const page = await browser.newPage();
  page.on('pageerror',err=>console.error(err.message));
  page.on('console',msg=>{if(msg.type()==='error') console.error(msg.text());});
  const origin = 'http://avatar.test';
  await page.route('**/*',route=>{
    const url=route.request().url();
    if(url===origin+'/fixture.js')return route.fulfill({contentType:'text/javascript',body:Buffer.from(outputFiles[0].contents)});
    if(url===origin+'/')return route.fulfill({contentType:'text/html',body:
      '<style>.avatar-canvas-host {width:240px;height:320px} .avatar-canvas-host canvas{width:100%;height:100%}</style><body><script type="module" src="/fixture.js"></script>'});
    return url.startsWith('blob:')||url.startsWith('data:')?route.continue():route.abort();
  });
  await page.goto(origin);
  await page.waitForFunction(()=>document.body.dataset.result);
  assert.equal(await page.locator('body').getAttribute('data-result'),'ok');
  console.log('Passed model surface, material cutout, moved mesh, real starter VRM and local mode teardown');
} finally {await browser.close();}
