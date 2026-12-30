import {randomUUID} from 'node:crypto';
import {open, unlink} from 'node:fs/promises';
import {extname, isAbsolute} from 'node:path';
import {writeSnapshot} from './obsidian-snapshot.mjs';

const day=86_400_000, limit=200;
const fields={
  list:[], clear:[], save:['sourceId','text','days'], edit:['entryId','sourceId','version','text','days'],
  delete:['entryId','sourceId','version'], export:['entryId','sourceId','version'],
  obsidian:['language','versions']
};
const error=code=>({ok:false,code});
const empty=()=>({ok:true,entries:[]});
const id=value=>typeof value==='string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
const entryId=value=>typeof value==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const version=value=>Number.isSafeInteger(value) && value>=1;
const lifetime=days=>[1,7,30,90].includes(days);
const text=value=>typeof value==='string' && value.length<=2000 && value.isWellFormed() &&
  !!value.trim() && !/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(value);
const timestamp=value=>typeof value==='string' && value.length<=48 && Number.isFinite(Date.parse(value));
const iso=ms=>new Date(ms).toISOString();
function validEntry(entry) {
  return entry && Object.keys(entry).length===8 && entryId(entry.entryId) && id(entry.sourceId) &&
    ['user','assistant'].includes(entry.role) && timestamp(entry.sourceAt) &&
    version(entry.version) && text(entry.text) && timestamp(entry.updatedAt) && timestamp(entry.expiresAt) &&
    lifetime((Date.parse(entry.expiresAt)-Date.parse(entry.updatedAt))/day);
}
function input(payload) {
  const {op,sourceId}=payload;
  if (typeof op!=='string' || !Object.hasOwn(fields,op)) return false;
  const keys=fields[op];
  if (Object.keys(payload).length!==keys.length+2 || !keys.every(key=>Object.hasOwn(payload,key))) return false;
  if (op==='obsidian') {
    const {versions,language}=payload;
    return ['ru','en','zh-CN','ko'].includes(language) && Array.isArray(versions) &&
      versions.length<=limit && Array.from(versions).every(row=>row && entryId(row.entryId) &&
        version(row.version) && Object.keys(row).length===2);
  }
  return (!keys.includes('entryId') || entryId(payload.entryId)) &&
    (!keys.includes('sourceId') || id(sourceId)) &&
    (!keys.includes('version') || version(payload.version)) &&
    (!keys.includes('text') || (text(payload.text) && lifetime(payload.days)));
}

// A save dialog is the only source of a path. Never overwrite an existing
// file, including an independently updated export or a symbolic link.
async function exportJson(path,entry,valid) {
  if (!isAbsolute(path) || extname(path).toLowerCase()!=='.json') throw Error('export');
  const file=await open(path,'wx',0o600);
  try {
    try {
      if (!valid()) throw Error('stale');
      await file.writeFile(JSON.stringify(entry,null,2)+'\n');
      await file.sync();
    } finally { await file.close(); }
    if (!valid()) throw Error('stale');
  } catch (e) {
    await unlink(path).catch(()=>{});
    throw e;
  }
}

/** Personal Audit journal. No chat prompt, vault access, model key or tools. */
export function createDecisions({generation,identity,history,store,chooseExport,chooseParent,openObsidian,now=Date.now}) {
  let epoch=0, pending=Promise.resolve();
  function reset() {
    epoch++;
  }
  function queue(action) {
    const next=pending.then(action);
    pending=next.then(()=>{},()=>{});
    return next;
  }
  function scope(expected) {
    const token=epoch;
    const valid=()=>Number.isSafeInteger(expected) && generation()===expected && token===epoch;
    if (!valid()) return;
    const {id,central}=identity();
    return {account:{id,central},valid};
  }
  async function request(payload) {
    if (!payload || !input(payload)) return error('input');
    const {op,generation:expected,sourceId}=payload;
    const current=scope(expected);
    if (!current) return error('session');
    const {account,valid}=current;
    return queue(async()=>{
      if (!valid()) return error('session');
      let failure='storage';
      try {
        if (op==='clear') {
          await store.clear(account);
          if (!valid()) return error('session');
          return empty();
        }
        const all=await store.read(account);
        if (!valid()) return error('session');
        if (!Array.isArray(all) || all.length>limit || !all.every(validEntry) ||
            new Set(all.map(e=>e.sourceId)).size!==all.length) return error('storage');
        // Never wake the system wallet in the background. The view drops
        // expired entries on a timer and the next access prunes the file.
        const live=entry=>Date.parse(entry.expiresAt)>now();
        let entries=all.filter(live);
        if (entries.length!==all.length) await store.save(account,entries,valid);
        if (!valid()) return error('session');
        if (op==='obsidian') {
          // Consent covers exactly the versions reviewed, never an intervening
          // save or a replacement for the same source. The UI supplies no path.
          const {versions,language}=payload;
          if (versions.length!==entries.length || entries.some((row,i)=>
              row.entryId!==versions[i].entryId || row.version!==versions[i].version)) return error('stale');
          failure='failed';
          const parent=await chooseParent(language,entries.length);
          if (!valid()) return error('session');
          if (!parent) return error('cancelled');
          const active=()=>valid() && entries.every(live);
          if (!active()) return error('stale');
          let output;
          try { output=await writeSnapshot({parent,entries,language,valid:active}); }
          catch { return error(!valid()?'session':active()?'failed':'stale'); }
          if (!valid()) return error('session');
          // The copy is independent once committed. A failed launch is not a
          // failed write and must not silently cause a second export.
          let opened='saved';
          try { opened=await openObsidian({...output,parent,valid,language}); }
          catch { /* The private folder has already been created. */ }
          return valid()?{ok:true,opened,entries:entries.filter(live)}:error('session');
        }
        const previous=entries.find(e=>e.sourceId===sourceId);
        if (op==='save') {
          if (previous) return error('duplicate');
          if (entries.length>=limit) return error('limit');
        } else if (op!=='list' && (previous?.entryId!==payload.entryId || previous.version!==payload.version)) return error('stale');

        if (op==='save' || op==='edit') {
          let origin=previous;
          if (!origin) {
            // The renderer supplies an edited note, never the source role or time.
            // Re-read the selected message without sending the draft to Orchestra.
            failure='failed';
            const matches=(await history(expected)).filter(entry=>entry.id===sourceId);
            if (!valid()) return error('session');
            const [source]=matches;
            if (matches.length!==1 || !['user','assistant'].includes(source.role) ||
                !timestamp(source.at)) return error('stale');
            origin={sourceAt:iso(Date.parse(source.at)),role:source.role};
          }
          const time=now();
          const entry={entryId:previous?.entryId??randomUUID(),sourceId,sourceAt:origin.sourceAt,role:origin.role,text:payload.text.trim(),
            version:(previous?.version??0)+1,updatedAt:iso(time),expiresAt:iso(time+payload.days*day)};
          if (!validEntry(entry)) return error('input');
          entries=[entry,...entries.filter(item=>item!==previous && live(item))];
        } else if (op==='delete') entries=entries.filter(item=>item!==previous);
        else if (op==='export') {
          failure='failed';
          const path=await chooseExport();
          if (!valid()) return error('session');
          if (!path) return error('cancelled');
          if (!live(previous)) return error('stale');
          await exportJson(path,previous,()=>valid() && live(previous));
        }
        if (['save','edit','delete'].includes(op)) {
          failure='storage';
          await store.save(account,entries,valid);
        }
        if (!valid()) return error('session');
        return {ok:true,entries:entries.filter(live)};
      } catch {
        return error(valid()?failure:'session');
      }
    });
  }

  // Invalidate queued writes immediately. A failed remote deletion keeps
  // the journal. Only the account whose history was cleared is affected.
  async function clearHistory(expected,clearRemote) {
    const current=scope(expected);
    if (!current) throw Error('Сессия истекла. Откройте диалог снова.');
    reset();
    return queue(async()=>{
      if (generation()!==expected) throw Error('Учётная запись изменилась.');
      const result=await clearRemote(expected);
      try { await store.clear(current.account); }
      catch { throw Error('История удалена. Очистите локальный журнал решений отдельно.'); }
      return result;
    });
  }
  return {request,reset,clearHistory};
}
