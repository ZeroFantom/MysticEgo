const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('local',Object.fromEntries(
  ['release-highlights-dismiss','connect','account-security','provision','status','inventory','start','stop','panel'].map(name=>[name,(...args)=>ipcRenderer.invoke('local:'+name,...args)])
));

contextBridge.exposeInMainWorld('desktopUpdates',Object.freeze({status:()=>ipcRenderer.invoke('desktop-update:status'),action:action=>ipcRenderer.invoke('desktop-update:action',action)}));

contextBridge.exposeInMainWorld('desktopFrame',Object.freeze({
  command:action=>ipcRenderer.invoke('frame:command',action),
  onState:callback=>{ipcRenderer.on('frame:state',(_event,state)=>callback(state))}
}));
