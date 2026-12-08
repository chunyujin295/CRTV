'use strict';

const path = require('node:path');
const { app, BrowserWindow, dialog, Menu } = require('electron');

const root = path.resolve(__dirname, '..');
app.setAppUserModelId('io.crtv.workbench');
app.commandLine.appendSwitch('disable-background-networking');

function openWindow() {
  const window = new BrowserWindow({
    title: 'CR-TV · 图片滤镜工作台',
    width: 1320,
    height: 900,
    minWidth: 510,
    minHeight: 480,
    show: false,
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });

  const contents = window.webContents;
  const session = contents.session;
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', event => event.preventDefault());
  session.setPermissionCheckHandler(() => false);
  session.setPermissionRequestHandler((_contents, _permission, reply) => reply(false));
  session.on('will-download', (event, item, source) => {
    const filename = path.basename(item.getFilename());
    const extension = path.extname(filename).toLowerCase();
    const isPng = extension === '.png';
    if (source !== contents || !item.getURL().startsWith('blob:') || (!isPng && extension !== '.jpg')) {
      event.preventDefault();
      return;
    }
    item.setSaveDialogOptions({
      title: '保存 CRT 图片',
      defaultPath: path.join(app.getPath('pictures'), filename),
      filters: isPng ? [{ name: 'PNG 图片', extensions: ['png'] }] : [{ name: 'JPEG 图片', extensions: ['jpg', 'jpeg'] }]
    });
  });

  window.once('ready-to-show', () => window.show());
  window.loadFile(path.join(root, 'index.html')).catch(() => {
    dialog.showErrorBox('CR-TV 启动失败', '无法读取工作台文件。请重新获取应用包后再试。');
    app.exit(1);
  });
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  openWindow();
});

app.on('window-all-closed', () => app.quit());
