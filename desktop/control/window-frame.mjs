// Device-independent pixels, also used by the local title bar stylesheet.
export const frameHeight = 40;

export function frameOptions(screen, width, height) {
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  return {
    frame:false, autoHideMenuBar:true, resizable:true, maximizable:true, minimizable:true,
    width:Math.min(width, area.width), height:Math.min(height, area.height),
    minWidth:Math.min(380, area.width), minHeight:Math.min(320, area.height)
  };
}

export function installWindowFrame(window, ipcMain, launcher) {
  window.setMenu(null);
  const state = () => ({maximized:window.isMaximized() || window.isFullScreen()});
  function publish() {
    if (!window.isDestroyed() && !window.webContents.isDestroyed())
      window.webContents.send('frame:state',state());
  }
  ipcMain.handle('frame:command',(event,command)=>{
    if (window.isDestroyed() || event.sender !== window.webContents ||
        event.senderFrame !== window.webContents.mainFrame || event.senderFrame?.url !== launcher)
      throw Error('Запрос отклонён.');
    switch (command) {
      case 'state': return state();
      case 'minimize': return window.minimize();
      case 'toggle':
        if (window.isFullScreen()) return window.setFullScreen(false);
        return window.isMaximized() ? window.unmaximize() : window.maximize();
      case 'close': return window.close();
      default: throw Error('Неизвестная команда окна.');
    }
  });
  for (const event of ['maximize','unmaximize','restore','enter-full-screen','leave-full-screen'])
    window.on(event,publish);
  window.once('closed',()=>ipcMain.removeHandler('frame:command'));
}
