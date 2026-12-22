const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('desk',{updates:Object.freeze({status:()=>ipcRenderer.invoke('desktop-update:status'),action:action=>ipcRenderer.invoke('desktop-update:action',action)}),onSshProgress:callback=>{const listener=(_event,message)=>callback(message);ipcRenderer.on('ssh-progress',listener);return ()=>ipcRenderer.removeListener('ssh-progress',listener);},localCenter:Object.freeze({snapshot:()=>ipcRenderer.invoke('local-center:snapshot'),start:()=>ipcRenderer.invoke('local-center:start'),stop:()=>ipcRenderer.invoke('local-center:stop'),save:settings=>ipcRenderer.invoke('local-center:save',settings),credentials:mode=>ipcRenderer.invoke('local-center:credentials',mode),link:label=>ipcRenderer.invoke('local-center:link',label)}),rpc:(action,args={})=>ipcRenderer.invoke('rpc',action,args),onDeployProgress:callback=>{const listener=(_event,message)=>callback(message);ipcRenderer.on('deploy-progress',listener);return ()=>ipcRenderer.removeListener('deploy-progress',listener);},login:()=>ipcRenderer.invoke('login'),orchestraPanel:()=>ipcRenderer.invoke('orchestraPanel'),accountSecurity:()=>ipcRenderer.invoke('accountSecurity'),identityOperationsAvailable:()=>ipcRenderer.invoke('identityOperationsAvailable'),identityOperations:()=>ipcRenderer.invoke('identityOperations'),cloudConsole:()=>ipcRenderer.invoke('cloudConsole'),portal:()=>ipcRenderer.invoke('portal'),remoteScripts:Object.freeze({choose:()=>ipcRenderer.invoke('remote-script:choose'),run:args=>ipcRenderer.invoke('remote-script:run',args),onProgress:callback=>{const listener=(_event,message)=>callback(message);ipcRenderer.on('remote-script-progress',listener);return ()=>ipcRenderer.removeListener('remote-script-progress',listener);}}),script:()=>ipcRenderer.invoke('script')});
contextBridge.exposeInMainWorld('deskWindow',Object.freeze({
  menu:()=>ipcRenderer.invoke('desk-window:mcp-menu'),
  isMaximized:()=>ipcRenderer.invoke('desk-window:action','state'),
  minimize:()=>ipcRenderer.invoke('desk-window:action','minimize'),
  toggleMaximize:()=>ipcRenderer.invoke('desk-window:action','toggle'),
  close:()=>ipcRenderer.invoke('desk-window:action','close'),
  onChange:callback=>{
    const listener=(_event,maximized)=>callback(maximized);
    ipcRenderer.on('desk-window:changed',listener);
    return ()=>ipcRenderer.removeListener('desk-window:changed',listener);
  }
}));
