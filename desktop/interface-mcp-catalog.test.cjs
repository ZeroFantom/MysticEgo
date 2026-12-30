const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const Module = require('node:module');

// Expected tools/list contract after local consent, independent of the runtime registry.
// The boolean is the MCP readOnlyHint. Preserve duplicates in the comparison.
const navigation = [['desktop_click', false], ['desktop_inspect', true]];
const updates = [
  ['desktop_update_apply', false],
  ['desktop_update_check', false],
  ['desktop_update_status', true],
];
const hosts = [
  ['LocalDesktop', './interface-mcp.cjs', []],
  ['AgentDesktop', './interface-mcp.cjs', []],
  ['AuditDesktop', './interface-mcp.cjs', []],
  ['CloudDesk', '../tools/MysticEgo.CloudDesk/desktop/interface-mcp.cjs', [['clouddesk_ssh_status', true]]],
];

test('Electron MCP catalogs match the host and available updater', async (t) => {
  const events = new EventEmitter();
  let enable;
  const electron = {
    dialog: {
      showMessageBox: async () => ({ response: 0 }),
      showErrorBox: (_title, message) => events.emit('error', new Error(message)),
    },
    clipboard: { writeText: (text) => events.emit('config', JSON.parse(text)) },
    Menu: {
      buildFromTemplate: (template) => template,
      setApplicationMenu: (menu) => { enable = menu[0].submenu[0].click; },
    },
  };
  const load = Module._load;
  const mock = t.mock.method(Module, '_load', function (id, ...args) {
    return id === 'electron' ? electron : load.call(this, id, ...args);
  });
  let bridges;
  try {
    bridges = hosts.map(([product, path, extra]) => [product, require(path), extra]);
  } finally {
    mock.mock.restore();
  }

  for (const [product, bridge, extra] of bridges) {
    await t.test(product, async () => {
      const win = Object.assign(new EventEmitter(), {
        webContents: new EventEmitter(),
        isDestroyed: () => false,
        isVisible: () => true,
        isMinimized: () => false,
        setAutoHideMenuBar() {},
        setMenuBarVisibility() {},
      });
      let updater;
      const handle = bridge.installInterfaceMcp(win, product, 0, { updates: () => updater });
      try {
        const configReady = once(events, 'config', { signal: AbortSignal.timeout(5000) });
        enable();
        const [config] = await configReady;
        const { url, headers } = config.mcpServers['mysticego-' + product.toLowerCase()];
        async function request(method) {
          const response = await fetch(url, {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: {} }),
            signal: AbortSignal.timeout(5000),
          });
          assert.equal(response.status, 200);
          const message = await response.json();
          assert.equal(message.id, 1);
          assert.equal(message.jsonrpc, '2.0');
          return message.result;
        }

        assert.equal((await request('initialize')).protocolVersion, '2025-03-26');
        for (const available of [false, true]) {
          updater = available ? {} : undefined;
          const { tools } = await request('tools/list');
          const byName = ([a], [b]) => a.localeCompare(b);
          const actual = tools.map(({ name, annotations }) => [name, annotations.readOnlyHint]);
          const expected = [...navigation, ...extra, ...(available ? updates : [])];
          assert.deepEqual(actual.sort(byName), expected.sort(byName),
            `${product}, updater ${available ? 'available' : 'unavailable'}`);
        }
      } finally {
        handle.stop();
      }
    });
  }
});
