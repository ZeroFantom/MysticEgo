'use strict';

// The renderer can operate only its own window. Normal close handlers still
// decide whether a running deployment or script allows the app to quit.
function installWindowControls(win, ipcMain, check) {
  function maximized() {
    return win.isMaximized() || win.isFullScreen();
  }
  ipcMain.handle('desk-window:action', (event, action) => {
    check(event);
    switch (action) {
      case 'state': return maximized();
      case 'minimize': win.minimize(); break;
      case 'toggle':
        if (win.isFullScreen()) win.setFullScreen(false);
        else if (win.isMaximized()) win.unmaximize();
        else win.maximize();
        break;
      case 'close': win.close(); break;
      default: throw Error('Неизвестная команда окна.');
    }
  });
  const changed = () => win.webContents.send('desk-window:changed', maximized());
  for (const event of ['maximize','unmaximize','enter-full-screen','leave-full-screen','restore']) {
    win.on(event, changed);
  }
  win.once('closed', () => ipcMain.removeHandler('desk-window:action'));
}

// Display work areas and BrowserWindow dimensions both use logical pixels.
function windowBounds({width,height}) {
  return {
    width:Math.min(1320,width), height:Math.min(900,height),
    minWidth:Math.min(540,width), minHeight:Math.min(420,height)
  };
}

module.exports={installWindowControls,windowBounds};
