import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { parse } from 'jsonc-parser';

import AgentConfigManager from '../src/core/AgentConfigManager.js';

test('syncing OpenCode models imports the catalog without selecting a default model', async (t) => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), 'agent-cli-model-sync-'));
  t.after(() => rm(homeDir, { recursive: true, force: true }));

  const calls = [];
  const modelCatalog = {
    async discover(profile) {
      calls.push(profile);
      return [
        { id: 'gpt-5.4', name: 'GPT 5.4' },
        { id: 'claude-sonnet-5', name: 'Claude Sonnet 5' }
      ];
    }
  };
  const manager = new AgentConfigManager({ homeDir, modelCatalog });
  await manager.upsert('opencode', 'gateway', {
    baseUrl: 'https://gateway.example.test/v1',
    apiKey: 'test-key',
    providerId: 'gateway',
    providerName: 'Gateway',
    keyStorage: 'authFile',
    models: [{ id: 'manual-model', name: 'Manual model' }]
  });

  const result = await manager.syncOpenCodeModels('gateway');

  assert.deepEqual(result.models, [
    { id: 'manual-model', name: 'Manual model' },
    { id: 'gpt-5.4', name: 'GPT 5.4' },
    { id: 'claude-sonnet-5', name: 'Claude Sonnet 5' }
  ]);
  assert.deepEqual(calls, [{
    baseUrl: 'https://gateway.example.test/v1',
    apiKey: 'test-key',
    providerId: 'gateway',
    providerName: 'Gateway',
    model: '',
    keyStorage: 'authFile',
    npm: '@ai-sdk/openai-compatible',
    models: [{ id: 'manual-model', name: 'Manual model' }]
  }]);
  assert.deepEqual((await manager.list('opencode'))[0].profile.models, result.models);
  assert.equal((await manager.getActive('opencode')).name, 'gateway');

  const config = parse(await readFile(path.join(homeDir, '.config', 'opencode', 'opencode.jsonc'), 'utf8'));
  assert.deepEqual(config.provider.gateway.models, {
    'manual-model': { name: 'Manual model' },
    'gpt-5.4': { name: 'GPT 5.4' },
    'claude-sonnet-5': { name: 'Claude Sonnet 5' }
  });
  assert.equal(config.model, undefined);
});

test('a failed OpenCode model discovery leaves existing configuration untouched', async (t) => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), 'agent-cli-model-sync-failure-'));
  t.after(() => rm(homeDir, { recursive: true, force: true }));

  const manager = new AgentConfigManager({
    homeDir,
    modelCatalog: {
      async discover() {
        throw new Error('gateway unavailable');
      }
    }
  });
  await manager.upsert('opencode', 'gateway', {
    baseUrl: 'https://gateway.example.test/v1',
    apiKey: 'test-key',
    providerId: 'gateway',
    providerName: 'Gateway',
    keyStorage: 'authFile',
    models: [{ id: 'existing-model', name: 'Existing model' }]
  });

  await assert.rejects(manager.syncOpenCodeModels('gateway'), /gateway unavailable/);

  assert.deepEqual((await manager.list('opencode'))[0].profile.models, [
    { id: 'existing-model', name: 'Existing model' }
  ]);
  assert.equal(await manager.getActive('opencode'), null);
  await assert.rejects(
    readFile(path.join(homeDir, '.config', 'opencode', 'opencode.jsonc'), 'utf8'),
    { code: 'ENOENT' }
  );
});

test('a failed OpenCode auth write rolls back the native config update', async (t) => {
  if (process.platform === 'win32') {
    t.skip('permission-based rollback test is POSIX-specific');
    return;
  }

  const homeDir = await mkdtemp(path.join(os.tmpdir(), 'agent-cli-model-sync-rollback-'));
  const authDir = path.join(homeDir, '.local', 'share', 'opencode');
  t.after(async () => {
    await chmod(authDir, 0o700).catch(() => {});
    await rm(homeDir, { recursive: true, force: true });
  });

  const configDir = path.join(homeDir, '.config', 'opencode');
  await mkdir(configDir, { recursive: true });
  const configPath = path.join(configDir, 'opencode.jsonc');
  const originalConfig = '// preserve this config\n{\n  "provider": { "legacy": { "name": "Legacy" } }\n}\n';
  await writeFile(configPath, originalConfig);

  await mkdir(authDir, { recursive: true });
  const authPath = path.join(authDir, 'auth.json');
  const originalAuth = '{\n  "legacy": { "type": "api", "key": "old-key" }\n}\n';
  await writeFile(authPath, originalAuth);

  const manager = new AgentConfigManager({
    homeDir,
    modelCatalog: {
      async discover() {
        return [{ id: 'gpt-5.4', name: 'GPT 5.4' }];
      }
    }
  });
  await manager.upsert('opencode', 'gateway', {
    baseUrl: 'https://gateway.example.test/v1',
    apiKey: 'test-key',
    providerId: 'gateway',
    providerName: 'Gateway',
    keyStorage: 'authFile'
  });

  await chmod(authDir, 0o500);
  await assert.rejects(manager.syncOpenCodeModels('gateway'), /写入 auth\.json 失败/);
  await chmod(authDir, 0o700);

  assert.equal(await readFile(configPath, 'utf8'), originalConfig);
  assert.equal(await readFile(authPath, 'utf8'), originalAuth);
  assert.equal(await manager.getActive('opencode'), null);
});

test('sync upgrades a generic saved model name with the provider display name', async (t) => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), 'agent-cli-model-sync-display-name-'));
  t.after(() => rm(homeDir, { recursive: true, force: true }));

  const configDir = path.join(homeDir, '.config', 'opencode');
  await mkdir(configDir, { recursive: true });
  await writeFile(path.join(configDir, 'opencode.jsonc'), JSON.stringify({
    provider: {
      gateway: {
        models: {
          'gpt-5.4': { name: 'gpt-5.4' }
        }
      }
    }
  }));

  const manager = new AgentConfigManager({
    homeDir,
    modelCatalog: {
      async discover() {
        return [{ id: 'gpt-5.4', name: 'GPT 5.4' }];
      }
    }
  });
  await manager.upsert('opencode', 'gateway', {
    baseUrl: 'https://gateway.example.test/v1',
    apiKey: 'test-key',
    providerId: 'gateway',
    providerName: 'Gateway',
    keyStorage: 'config',
    models: ['gpt-5.4']
  });

  const result = await manager.syncOpenCodeModels('gateway');

  assert.deepEqual(result.models, [{ id: 'gpt-5.4', name: 'GPT 5.4' }]);
  const config = parse(await readFile(path.join(configDir, 'opencode.jsonc'), 'utf8'));
  assert.equal(config.provider.gateway.models['gpt-5.4'].name, 'GPT 5.4');
});

test('sync reports existing OpenCode model filters that can hide discovered models', async (t) => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), 'agent-cli-model-sync-filters-'));
  t.after(() => rm(homeDir, { recursive: true, force: true }));

  const configDir = path.join(homeDir, '.config', 'opencode');
  await mkdir(configDir, { recursive: true });
  await writeFile(path.join(configDir, 'opencode.jsonc'), JSON.stringify({
    provider: {
      gateway: {
        whitelist: ['allowed-model'],
        blacklist: ['blocked-model']
      }
    }
  }));

  const manager = new AgentConfigManager({
    homeDir,
    modelCatalog: {
      async discover() {
        return [{ id: 'gpt-5.4', name: 'GPT 5.4' }];
      }
    }
  });
  await manager.upsert('opencode', 'gateway', {
    baseUrl: 'https://gateway.example.test/v1',
    apiKey: 'test-key',
    providerId: 'gateway',
    providerName: 'Gateway',
    keyStorage: 'config'
  });

  const result = await manager.syncOpenCodeModels('gateway');

  assert.deepEqual(result.modelFilters, {
    whitelist: ['allowed-model'],
    blacklist: ['blocked-model']
  });
});

test('a profile-store failure rolls back native model changes and profile state', async () => {
  const originalDocument = {
    schemaVersion: 1,
    profiles: {
      claude: {},
      codex: {},
      opencode: {
        gateway: {
          baseUrl: 'https://gateway.example.test/v1',
          apiKey: 'test-key',
          providerId: 'gateway',
          providerName: 'Gateway',
          keyStorage: 'authFile'
        }
      }
    },
    active: { claude: null, codex: null, opencode: null }
  };
  let document = structuredClone(originalDocument);
  let nativeRolledBack = false;
  let profileRolledBack = false;
  const store = {
    get: async (_tool, name) => structuredClone(document.profiles.opencode[name] || null),
    getDocument: async () => structuredClone(document),
    upsert: async (_tool, name, profile) => {
      document.profiles.opencode[name] = structuredClone(profile);
    },
    activate: async () => {
      throw new Error('profile activation failed');
    },
    replaceDocument: async (snapshot) => {
      document = structuredClone(snapshot);
      profileRolledBack = true;
    }
  };
  const adapters = {
    opencode: {
      async apply() {
        return {
          files: [],
          rollback: async () => {
            nativeRolledBack = true;
          }
        };
      }
    }
  };
  const manager = new AgentConfigManager({
    store,
    adapters,
    modelCatalog: {
      async discover() {
        return [{ id: 'gpt-5.4', name: 'GPT 5.4' }];
      }
    }
  });

  await assert.rejects(manager.syncOpenCodeModels('gateway'), /profile activation failed/);

  assert.equal(nativeRolledBack, true);
  assert.equal(profileRolledBack, true);
  assert.deepEqual(document, originalDocument);
});

test('ordinary OpenCode apply rolls back native changes when profile activation fails', async () => {
  const originalDocument = {
    schemaVersion: 1,
    profiles: {
      claude: {},
      codex: {},
      opencode: {
        gateway: {
          baseUrl: 'https://gateway.example.test/v1',
          apiKey: 'test-key',
          providerId: 'gateway',
          providerName: 'Gateway',
          keyStorage: 'authFile'
        }
      }
    },
    active: { claude: null, codex: null, opencode: null }
  };
  let document = structuredClone(originalDocument);
  let nativeRolledBack = false;
  const store = {
    get: async (_tool, name) => structuredClone(document.profiles.opencode[name] || null),
    getDocument: async () => structuredClone(document),
    upsert: async (_tool, name, profile) => {
      document.profiles.opencode[name] = structuredClone(profile);
    },
    activate: async () => {
      throw new Error('profile activation failed');
    },
    replaceDocument: async (snapshot) => {
      document = structuredClone(snapshot);
    }
  };
  const manager = new AgentConfigManager({
    store,
    adapters: {
      opencode: {
        async apply() {
          return {
            files: [],
            rollback: async () => {
              nativeRolledBack = true;
            }
          };
        }
      }
    }
  });

  await assert.rejects(manager.apply('opencode', 'gateway'), /profile activation failed/);

  assert.equal(nativeRolledBack, true);
  assert.deepEqual(document, originalDocument);
});
