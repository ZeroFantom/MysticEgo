const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('station',Object.fromEntries(
  ['hearing-start','hearing-stop','hearing-segment','personal-diagnostics','snapshot','release-highlights-dismiss','presentation','registration-documents','registration-document-open','club-join','auth','logout','import','start','stop','home','assistant-current','assistant-launch','chat-history','chat-send','chat-clear','cloud-voice','tts-options','tts-enable','tts-disable','tts-speak','tts-frame','avatar-command','audit-stop','team-apply','orchestra','global','account-security','mcp-menu','companion','app','record','finish-record','folder','duplicate-scan','duplicate-cancel']
    .map(name=>[name,(...args)=>ipcRenderer.invoke('station:'+name,...args)])
));


contextBridge.exposeInMainWorld('desktopUpdates',Object.freeze({status:()=>ipcRenderer.invoke('desktop-update:status'),action:action=>ipcRenderer.invoke('desktop-update:action',action)}));

contextBridge.exposeInMainWorld('desktopFrame',Object.freeze({
  command:action=>ipcRenderer.invoke('frame:command',action),
  onState:callback=>{ipcRenderer.on('frame:state',(_event,state)=>callback(state))}
}));

contextBridge.exposeInMainWorld('onHearingEnd',callback=>{
  ipcRenderer.on('station:hearing-ended',()=>callback());
});
