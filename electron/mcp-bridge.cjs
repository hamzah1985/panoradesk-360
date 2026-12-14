const { app, clipboard, ipcMain, safeStorage } = require('electron');
const { randomBytes, randomUUID } = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');

const port = 37631;

async function registerMcp(getWindow, fileHandlers) {
  const file = path.join(app.getPath('userData'), 'mcp-settings.json');
  const pending = new Map();
  let access = { enabled: false, allowEdits: false, revision: 0 };
  let token;
  let server;
  let error = '';
  let changing = false;
  const status = () => ({ ...access, url: server?.url || '', error });

  function isEditor(event) {
    const contents = getWindow()?.webContents;
    return contents && event.sender === contents && event.senderFrame === contents.mainFrame;
  }

  function cancelRequests() {
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(new Error('MCP access changed.'));
    }
    pending.clear();
  }

  function invoke(name, args, grant) {
    const contents = getWindow()?.webContents;
    if (!contents || contents.isDestroyed() || contents.isLoadingMainFrame()) throw new Error('Open PanoraDesk first.');
    if (!access.enabled || grant !== access || changing) throw new Error('MCP access changed. Reconnect.');
    if (pending.size >= 8) throw new Error('Editor is busy. Try again.');
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Editor timed out. Check the tour before retrying.')), 120000);
      pending.set(id, { resolve, reject, timer, contents, name, args, grant });
      contents.send('mcp:command', { id, revision: grant.revision, name, args });
    }).finally(() => {
      clearTimeout(pending.get(id)?.timer);
      pending.delete(id);
    });
  }

  function stop() {
    access = { enabled: false, allowEdits: false, revision: access.revision + 1 };
    cancelRequests();
    server?.close();
    server = null;
  }

  async function configure(enabled, allowEdits, rotate = false) {
    if (changing) throw new Error('MCP settings are busy.');
    changing = true;
    error = '';
    try {
      if (!enabled || rotate) stop();
      if (enabled) {
        if (!token || rotate) token = randomBytes(32).toString('base64url');
        if (!server) {
          const { listen } = require('./mcp-server.cjs');
          server = await listen({ port, token, version: app.getVersion(), getAccess: () => access, invoke });
        }
        cancelRequests();
        access = { enabled: true, allowEdits, revision: access.revision + 1 };
      }
      const secret = token ? safeStorage.encryptString(token).toString('base64') : '';
      const tmp = file + '.' + process.pid + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ enabled, allowEdits: access.allowEdits, secret }), { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch (err) {
      stop();
      error = err.code === 'EADDRINUSE'
        ? 'Port ' + port + ' is in use. Close any other PanoraDesk instance and try again.'
        : 'MCP is off. Unable to start the server or save its settings.';
      console.error('MCP configuration failed:', err.message);
    } finally {
      changing = false;
    }
    return status();
  }

  try {
    if (fs.existsSync(file)) {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (saved.secret) token = safeStorage.decryptString(Buffer.from(saved.secret, 'base64'));
      if (saved.enabled === true && token) await configure(true, saved.allowEdits === true);
    }
  } catch {
    error = 'MCP is off. Enable it to create new connection credentials.';
  }

  ipcMain.handle('mcp:settings', (event, action, options) => {
    if (!isEditor(event)) throw new Error('Only the editor can manage MCP.');
    if (action === 'status') return status();
    if (action === 'configure') return configure(options?.enabled === true, options?.allowEdits === true);
    if (!access.enabled || changing) throw new Error('Enable MCP first.');
    if (action === 'rotate') return configure(true, access.allowEdits, true);
    if (action === 'copy-token') clipboard.writeText(token);
    else if (action === 'copy-config') {
      clipboard.writeText('[mcp_servers.panoradesk]\nurl = "' + server.url +
        '"\nhttp_headers = { Authorization = "Bearer ' + token + '" }\n');
    } else throw new Error('Unknown MCP setting.');
    return status();
  });
  // Only a live, authenticated edit can use a path. The renderer supplies
  // its current project, never a replacement path or a different tool.
  ipcMain.handle('mcp:files', (event, id, project, options) => {
    const request = pending.get(id);
    const check = () => {
      if (!request || pending.get(id) !== request || request.grant !== access || !access.allowEdits
        || changing || request.contents !== getWindow()?.webContents || project?.id !== request.args.projectId) {
        throw new Error('MCP request or project is no longer active.');
      }
    };
    check();
    if (!isEditor(event) || request.used || !Object.hasOwn(fileHandlers, request.name)) {
      throw new Error('Invalid MCP file operation.');
    }
    request.used = true;
    return fileHandlers[request.name]({ event, project, args: request.args, options, check });
  });
  ipcMain.on('mcp:reply', (event, { id, result, error }) => {
    const request = pending.get(id);
    if (!request || !isEditor(event) || event.sender !== request.contents) return;
    if (error) request.reject(new Error(error));
    else request.resolve(result);
  });
  app.once('will-quit', stop);
}

module.exports = { registerMcp };
