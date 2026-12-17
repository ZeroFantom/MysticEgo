import {build} from 'esbuild';
import {copyFile, mkdir} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

if(!process.argv[2])throw Error('Usage: node frontend/mini/build.mjs <destdir>');
const source=fileURLToPath(new URL('.',import.meta.url));
const dest=resolve(process.argv[2]);
if(dest===resolve(source))throw Error('Build into a separate directory');
await mkdir(dest,{recursive:true});
await build({
  entryPoints:[join(source,'mini.tsx')],outfile:join(dest,'mini.js'),
  platform:'browser',format:'iife',target:'es2022',jsx:'automatic',
  bundle:true,minify:true,legalComments:'eof',define:{'process.env.NODE_ENV':'"production"'}
});
await copyFile(join(source,'index.html'),join(dest,'index.html'));
