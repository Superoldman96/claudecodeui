import assert from 'node:assert/strict';
import test from 'node:test';

import { createPluginsService } from '../plugins.service.js';

type Dependencies = Parameters<typeof createPluginsService>[0];

function dependencies(overrides: Partial<Dependencies> = {}): Dependencies {
  return {
    scanPlugins: () => [], readConfig: () => ({}), saveConfig: () => undefined,
    getPluginDirectory: () => null,
    resolveAsset: () => null, assetIsFile: () => false, contentType: () => 'text/plain',
    install: async () => ({ name: 'plugin', dirName: 'plugin' }),
    update: async () => ({ name: 'plugin', dirName: 'plugin' }),
    uninstall: async () => undefined, startServer: async () => 4000,
    stopServer: async () => undefined, getServerPort: () => undefined,
    isServerRunning: () => false,
    logError: () => undefined, ...overrides,
  };
}

test('update restarts a running plugin server when the update fails', async () => {
  const operations: string[] = [];
  let running = true;
  const service = createPluginsService(dependencies({
    scanPlugins: () => [{ name: 'demo', dirName: 'demo', server: 'server.js' }],
    getPluginDirectory: () => '/plugins/demo',
    isServerRunning: () => running,
    stopServer: async () => { operations.push('stop'); running = false; },
    update: async () => { operations.push('pull'); throw new Error('git pull failed'); },
    startServer: async () => { operations.push('start'); running = true; return 4000; },
  }));
  await assert.rejects(service.update('demo'), /git pull failed/);
  assert.deepEqual(operations, ['stop', 'pull', 'start']);
});

test('a failed update does not start a plugin server that was not running', async () => {
  const operations: string[] = [];
  const service = createPluginsService(dependencies({
    scanPlugins: () => [{ name: 'demo', dirName: 'demo', server: 'server.js' }],
    getPluginDirectory: () => '/plugins/demo',
    update: async () => { operations.push('pull'); throw new Error('git pull failed'); },
    startServer: async () => { operations.push('start'); return 4000; },
  }));
  await assert.rejects(service.update('demo'), /git pull failed/);
  assert.deepEqual(operations, ['pull']);
});

test('setEnabled persists configuration and starts an enabled plugin server', async () => {
  const operations: string[] = [];
  const service = createPluginsService(dependencies({
    scanPlugins: () => [{ name: 'demo', dirName: 'demo', server: { entry: 'server.js' } }],
    getPluginDirectory: () => '/plugins/demo',
    saveConfig: () => operations.push('save'),
    startServer: async () => { operations.push('start'); return 4000; },
  }));
  await service.setEnabled('demo', true);
  assert.deepEqual(operations, ['save', 'start']);
});

test('a bundled terminal can be toggled but cannot be pulled or uninstalled', async () => {
  const operations: string[] = [];
  const service = createPluginsService(dependencies({
    scanPlugins: () => [{ name: 'web-terminal', bundled: true, enabled: true, server: 'dist/server.js' }],
    isServerRunning: () => true,
    stopServer: async () => { operations.push('stop'); },
    saveConfig: (config) => { operations.push(String(config['web-terminal'].enabled)); },
    update: async () => { operations.push('pull'); },
    uninstall: async () => { operations.push('remove'); },
  }));
  assert.equal(service.list().plugins[0].bundled, true);
  await assert.rejects(service.update('web-terminal'), { code: 'PLUGIN_BUNDLED', statusCode: 409 });
  await assert.rejects(service.uninstall('web-terminal'), { code: 'PLUGIN_BUNDLED', statusCode: 409 });
  assert.deepEqual(operations, []);
  await service.setEnabled('web-terminal', false);
  assert.deepEqual(operations, ['false', 'stop']);
});

test('terminal RPC restarts the server from its registered directory only while enabled', async () => {
  const terminal = { name: 'web-terminal', bundled: true, enabled: true, server: 'dist/server.js' };
  const service = createPluginsService(dependencies({
    scanPlugins: () => [terminal],
    getPluginDirectory: () => '/app/dist-server/plugins/web-terminal',
    startServer: async (name, directory, server) => {
      assert.deepEqual([name, directory, server], [terminal.name, '/app/dist-server/plugins/web-terminal', terminal.server]);
      return 4001;
    },
  }));
  assert.deepEqual(await service.prepareRpc(terminal.name), { port: 4001, secrets: {} });
  terminal.enabled = false;
  await assert.rejects(service.prepareRpc(terminal.name), { code: 'PLUGIN_DISABLED' });
});
