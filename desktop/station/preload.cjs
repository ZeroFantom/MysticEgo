const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('station',Object.fromEntries(
  ['personal-diagnostics','snapshot','release-highlights-dismiss','presentation','registration-documents','registration-document-open','club-join','auth','logout','import','start','stop','panel','home','personal-assistant','audit-stop','team-apply','orchestra','global','portal','account-security','back','companion','app','record','finish-record','folder','duplicate-scan','duplicate-cancel']
    .map(name=>[name,(...args)=>ipcRenderer.invoke('station:'+name,...args)])
));


contextBridge.exposeInMainWorld('desktopUpdates',Object.freeze({status:()=>ipcRenderer.invoke('desktop-update:status'),action:action=>ipcRenderer.invoke('desktop-update:action',action)}));

contextBridge.exposeInMainWorld('desktopFrame',Object.freeze({
  command:action=>ipcRenderer.invoke('frame:command',action),
  onState:callback=>{ipcRenderer.on('frame:state',(_event,state)=>callback(state))}
}));
