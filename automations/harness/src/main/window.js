'use strict'

const path = require('node:path')
const { BrowserWindow } = require('electron')

function openWindow() {
  const win = new BrowserWindow({
    width: 1470,
    height: 940,
    minWidth: 1080,
    minHeight: 640,
    backgroundColor: '#0b0e14',
    title: 'Marketing OS',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'))
  win.once('ready-to-show', () => win.show())
  win.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'F12' && input.type === 'keyDown') {
      win.webContents.toggleDevTools()
    }
  })
  win.webContents.on('console-message', (details) => {
    if (details.level === 'warning' || details.level === 'error') {
      console.log(`[renderer:${details.level}] ${details.message} (${details.sourceId}:${details.lineNumber})`)
    }
  })
  return win
}

module.exports = { openWindow }
