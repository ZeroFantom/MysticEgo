import {mkdirSync} from 'node:fs';
import {join} from 'node:path';

// Electron keys its instance lock by userData. Use a stable per-user,
// per-product directory only for that synchronous call, before app.ready.
// Session data, updates and preferences continue to use the chosen profile.
export function claimStation(app,product){
  const profile=app.getPath('userData');
  const lock=join(app.getPath('appData'),'MysticEgo','single-instance',product);
  mkdirSync(lock,{recursive:true,mode:0o700});
  app.setPath('userData',lock);
  try{return app.requestSingleInstanceLock()}
  finally{app.setPath('userData',profile)}
}
