import {build} from 'vite';
import react from '@vitejs/plugin-react';
import {access, cp, mkdir, readFile, writeFile, rm, mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {roles,publicPages,panelHtml,auditCaddyHtml,writeSocialAssets} from './social.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const temp=await mkdtemp(join(tmpdir(),'mysticego-ui-'));

try{
  const tags=await Promise.all(Object.keys(roles).map(async role=>JSON.parse(await readFile(join(root,'apps',role,'public','release-info.json'),'utf8')).installed));
  const tag=tags[0];
  if(!tag||tags.some(t=>t!==tag))throw Error('Panel release tags must match the shared build');
  const match=/^v\d+\.\d+\.\d+-beta\.(\d+)-r(\d+(?:\.\d+)*)$/.exec(tag);
  if(!match)throw Error('Invalid panel release tag');
  const notes=await readFile(join(root,'..','docs','releases',`beta${match[1]}-r${match[2]}.md`),'utf8');
  const {portraits}=JSON.parse(await readFile(join(root,'packages/ui/src/art/ether/catalog.json'),'utf8'));
  const portraitFiles=new Set(portraits.map(portrait=>portrait.file));
  await build({root,plugins:[react()],publicDir:false,define:{__MYSTIC_BUILD_RELEASE__:JSON.stringify({tag,notes:notes.slice(0,12000)})},
    build:{outDir:temp,emptyOutDir:true,rollupOptions:{output:{
      // Profile records contain the packaged path, so it must survive consecutive builds.
      assetFileNames:asset=>portraitFiles.has(asset.names[0])?'assets/[name][extname]':'assets/[name]-[hash][extname]',
    }}}});
  for(const file of portraitFiles) await access(join(temp,'assets',file));
  await cp(join(root,'faq'),join(temp,'faq'),{recursive:true});
  const template=await readFile(join(temp,'index.html'),'utf8');
  await writeSocialAssets(temp);
  await cp(join(root,'..','LICENSE'),join(temp,'license.txt'));
  for(const role of Object.keys(roles)){
    const app=join(root,'apps',role);
    const dist=join(app,'dist');
    await rm(dist,{recursive:true,force:true});await mkdir(dist,{recursive:true});
    await cp(temp,dist,{recursive:true});await cp(join(app,'public'),dist,{recursive:true});
    await writeFile(join(dist,'index.html'),panelHtml(template,role));
    await mkdir(join(dist,'social'),{recursive:true});
    for(const page of ['share',...(role==='orchestra'?Object.keys(publicPages):[])])
      await writeFile(join(dist,'social',page+'.html'),panelHtml(template,role,page));
    if(role==='orchestra'){
      await build({root:join(root,'telegram-mini'),base:'/telegram-mini/',plugins:[react()],publicDir:false,
        build:{outDir:join(dist,'telegram-mini'),emptyOutDir:true}});
    }
    if(role==='audit')for(const page of ['root','share'])
      await writeFile(join(dist,'social','audit-caddy-'+page+'.html'),auditCaddyHtml(template,page));
  }
}finally{await rm(temp,{recursive:true,force:true})}
