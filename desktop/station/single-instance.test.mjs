import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {claimStation} from './single-instance.mjs';

function environment(t){
  const root=mkdtempSync(join(tmpdir(),'mysticego-session-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const locks=new Set();
  return (profile,account='user')=>{
    const paths={appData:join(root,account),userData:join(root,profile),sessionData:join(root,profile)};
    return {
      getPath:name=>paths[name],
      setPath:(name,value)=>{paths[name]=value},
      requestSingleInstanceLock(){
        if(locks.has(paths.userData))return false;
        locks.add(paths.userData);
        return true;
      }
    };
  };
}

test('one Audit lock across data profiles, separate roles and OS logins',t=>{
  const create=environment(t);
  for(const [role,id,account,expected] of [
    ['AuditDesktop','a','alice',true],['AuditDesktop','b','alice',false],
    ['AgentDesktop','a','alice',true],['AuditDesktop','a','bob',true]
  ]){
    const app=create(id,account);
    const before=app.getPath('userData');
    assert.equal(claimStation(app,role),expected);
    assert.equal(app.getPath('userData'),before);
    assert.equal(app.getPath('sessionData'),before);
  }
});

test('a failed Electron lock cannot redirect profile writes',t=>{
  const app=environment(t)('owner');
  const before=app.getPath('userData');
  app.requestSingleInstanceLock=()=>{throw Error('lock failure')};
  assert.throws(()=>claimStation(app,'AuditDesktop'),/lock failure/);
  assert.equal(app.getPath('userData'),before);
});
