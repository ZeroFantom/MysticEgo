const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('station',Object.fromEntries(
  ['devices-list','devices-install','devices-activate','devices-apply','devices-revoke','audit-environment','hearing-start','hearing-stop','hearing-segment','personal-diagnostics','owner-profile','message-notices','pc-stats','snapshot','release-highlights-dismiss','presentation','registration-documents','registration-document-open','club-join','auth','logout','import','start','stop','home','chat-mode','chat-history','chat-send','chat-clear','cloud-voice','tts-options','tts-enable','tts-disable','tts-speak','audit-stop','team-apply','orchestra','global','account-security','mcp-menu','companion','app','record','finish-record','folder','duplicate-scan','duplicate-cancel','assistant-current','assistant-launch','tts-frame','vrm-setting','avatar-command']
    .map(name=>[name,(...args)=>ipcRenderer.invoke('station:'+name,...args)])
));


if(process.argv.includes('--audit-private-memory')){
  contextBridge.exposeInMainWorld('auditKnowledge',Object.freeze({
    decisions:payload=>ipcRenderer.invoke('station:decisions',payload),
    knowledge:payload=>ipcRenderer.invoke('station:knowledge',payload)
  }));
}

contextBridge.exposeInMainWorld('desktopUpdates',Object.freeze({status:()=>ipcRenderer.invoke('desktop-update:status'),action:action=>ipcRenderer.invoke('desktop-update:action',action)}));

contextBridge.exposeInMainWorld('desktopFrame',Object.freeze({
  command:action=>ipcRenderer.invoke('frame:command',action),
  onState:callback=>{ipcRenderer.on('frame:state',(_event,state)=>callback(state))}
}));

contextBridge.exposeInMainWorld('onHearingEnd',callback=>{
  ipcRenderer.on('station:hearing-ended',()=>callback());
});
