const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('mysticDesktop',Object.freeze({
 monitor:action=>ipcRenderer.invoke('avatar:monitor',action),
 onMonitorMoved:handler=>{
  const listen=()=>handler();
  ipcRenderer.on('avatar:monitor-moved',listen);
  return ()=>ipcRenderer.removeListener('avatar:monitor-moved',listen);
 },
 player:value=>ipcRenderer.invoke('avatar:player',value===true),
 onPlayer:handler=>{
  const listen=(_event,state)=>handler(state);
  ipcRenderer.on('avatar:player-status',listen);
  return ()=>ipcRenderer.removeListener('avatar:player-status',listen);
 },
 roaming:value=>ipcRenderer.invoke('avatar:roaming',value===true),
 roamingDrag:(value,u,v)=>ipcRenderer.invoke('avatar:roaming-drag',value===true,u,v),
 onRoamingMotion:handler=>{
  const listen=(_event,motion)=>handler(motion);
  ipcRenderer.on('avatar:roaming-motion',listen);
  return ()=>ipcRenderer.removeListener('avatar:roaming-motion',listen);
 },
 onEdge:(handler)=>{const fn=()=>handler();ipcRenderer.on('avatar:edge',fn);return()=>ipcRenderer.removeListener('avatar:edge',fn)},
 walk:value=>ipcRenderer.invoke('avatar:walk',value),
 openLink:value=>ipcRenderer.invoke('avatar:approved-link',value),
 context:()=>ipcRenderer.invoke('avatar:context'),
 handoffReady:()=>ipcRenderer.invoke('avatar:handoff-ready'),
 login:(login,password)=>ipcRenderer.invoke('avatar:login',login,password),
 request:(options)=>ipcRenderer.invoke('avatar:request',options),
 taskbar:()=>ipcRenderer.invoke('avatar:dock-taskbar'),
 windows:()=>ipcRenderer.invoke('avatar:windows'),
 anchor:(title)=>ipcRenderer.invoke('avatar:anchor',title),
 clickThrough:(value)=>ipcRenderer.invoke('avatar:click-through',Boolean(value)),
 close:()=>ipcRenderer.invoke('avatar:close')
}));
