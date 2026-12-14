// Advisory, literal names only. No file access, scripts, remote feeds, or authority over the station.
const generic=new Set(['setup','update','installer','steam','client','loader','windows','launcher','dota','dota2','game']);
const compact=value=>value.toLowerCase().replace(/[ _-]/g,'');
const games=['cs2','dota2'];
const builtIn={cs2:['neverlose','memesense','nixware','aimware'],dota2:['melonity','umbrellaloader']};
const supported=/\.(?:exe|msi|dll|bat|cmd|ps1|ahk|lua|scr|js|vbs|zip|rar|7z|tar|gz|iso)$/i;

// Revalidate on import. A kit can be edited after it leaves Local.
export function downloadNames(value){
  if(value==null)return null;
  const invalid=()=>Error('Проверьте списки названий для CS2 и Dota 2 в комплекте Local.');
  if(typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!games.includes(key)))throw invalid();
  const result={};
  for(const game of games){
    const names=value[game];
    if(!Array.isArray(names)||names.length>32)throw invalid();
    const seen=new Set(generic);
    result[game]=names.map(name=>{
      if(typeof name!=='string'||name.length>48||!/^[a-zа-яё0-9][a-zа-яё0-9 _-]*[a-zа-яё0-9]$/i.test(name))throw invalid();
      const key=compact(name);
      if(key.length<4||!/[a-zа-яё]/i.test(key)||seen.has(key))throw invalid();
      seen.add(key);
      return name;
    });
  }
  return result;
}

export function reviewNames(names,club){
  const custom=downloadNames(club);
  const lists=games.map(game=>new Set([...builtIn[game],...(custom?.[game]??[]).map(compact)]));
  let checked=0;
  const matches=[];
  for(const filename of names){
    if(typeof filename!=='string'||filename.length>255||/[\\/\p{Cc}\p{Cf}]/u.test(filename)||!supported.test(filename))continue;
    checked++;
    const stem=filename.normalize('NFKC').replace(supported,'').replace(/\s*\(\d{1,4}\)$/,'')
      .replace(/[ ._-]+v?\d+(?:\.\d+){1,3}$/i,'');
    const key=compact(stem);
    const hit=games.filter((game,index)=>lists[index].has(key) ||
      (key.startsWith(game)&&['cheat','aimbot','wallhack','maphack'].includes(key.slice(game.length))));
    if(hit.length)matches.push({filename,games:hit});
  }
  return {checked,skipped:names.length-checked,matches};
}
