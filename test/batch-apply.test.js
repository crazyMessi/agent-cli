import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import TOML from '@iarna/toml';
import { parse } from 'jsonc-parser';

import AgentConfigManager from '../src/core/AgentConfigManager.js';

function emptyDocument() {
  return {
    schemaVersion: 1,
    profiles: { claude: {}, codex: {}, opencode: {} },
    active: { claude: null, codex: null, opencode: null }
  };
}

test('applying one supplier to Codex and OpenCode saves and activates both profiles together', async () => {
  let document = emptyDocument();
  const applied = [];
  const store = {
    async getDocument() {
      return structuredClone(document);
    },
    async upsert(tool, name, profile) {
      document.profiles[tool][name] = structuredClone(profile);
    },
    async activate(tool, name) {
      document.active[tool] = name;
    },
    async replaceDocument(snapshot) {
      document = structuredClone(snapshot);
    }
  };
  const adapters = {
    codex: {
      async apply(profile) {
        applied.push(['codex', profile]);
        return { files: [], rollback: async () => {} };
      }
    },
    opencode: {
      async apply(profile) {
        applied.push(['opencode', profile]);
        return { files: [], rollback: async () => {} };
      }
    }
  };
  const manager = new AgentConfigManager({ store, adapters });

  const results = await manager.applyMany([
    {
      tool: 'codex',
      name: 'lizd',
      profile: {
        baseUrl: 'https://api.example.test/v1',
        apiKey: 'test-key',
        providerId: 'lizd',
        providerName: 'Lizd',
        keyStorage: 'authFile'
      }
    },
    {
      tool: 'opencode',
      name: 'lizd',
      profile: {
        baseUrl: 'https://api.example.test/v1',
        apiKey: 'test-key',
        providerId: 'lizd',
        providerName: 'Lizd',
        keyStorage: 'authFile',
        models: [{ id: 'gpt-5.4-mini', name: 'GPT-5.4 mini' }]
      }
    }
  ]);

  assert.deepEqual(applied.map(([tool]) => tool), ['codex', 'opencode']);
  assert.deepEqual(results.map(({ tool, name }) => [tool, name]), [
    ['codex', 'lizd'],
    ['opencode', 'lizd']
  ]);
  assert.equal(document.active.codex, 'lizd');
  assert.equal(document.active.opencode, 'lizd');
  assert.equal(document.profiles.opencode.lizd.models[0].id, 'gpt-5.4-mini');
});

test('a failed second target restores the earlier native target and leaves the profile library untouched', async () => {
  const originalDocument = emptyDocument();
  let document = structuredClone(originalDocument);
  let codexRolledBack = false;
  const store = {
    async getDocument() {
      return structuredClone(document);
    },
    async upsert(tool, name, profile) {
      document.profiles[tool][name] = structuredClone(profile);
    },
    async activate(tool, name) {
      document.active[tool] = name;
    },
    async replaceDocument(snapshot) {
      document = structuredClone(snapshot);
    }
  };
  const manager = new AgentConfigManager({
    store,
    adapters: {
      codex: {
        async apply() {
          return {
            files: [],
            rollback: async () => {
              codexRolledBack = true;
            }
          };
        }
      },
      opencode: {
        async apply() {
          throw new Error('OpenCode config is invalid');
        }
      }
    }
  });

  await assert.rejects(
    manager.applyMany([
      {
        tool: 'codex',
        name: 'lizd',
        profile: {
          baseUrl: 'https://api.example.test/v1',
          apiKey: 'test-key',
          providerId: 'lizd',
          providerName: 'Lizd',
          keyStorage: 'authFile'
        }
      },
      {
        tool: 'opencode',
        name: 'lizd',
        profile: {
          baseUrl: 'https://api.example.test/v1',
          apiKey: 'test-key',
          providerId: 'lizd',
          providerName: 'Lizd',
          keyStorage: 'authFile'
        }
      }
    ]),
    /OpenCode config is invalid/
  );

  assert.equal(codexRolledBack, true);
  assert.deepEqual(document, originalDocument);
});

test('a quick multi-tool connection clears stale native default models before activating the new supplier', async (t) => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), 'agent-cli-quick-connect-'));
  t.after(() => rm(homeDir, { recursive: true, force: true }));

  const codexDir = path.join(homeDir, '.codex');
  const opencodeDir = path.join(homeDir, '.config', 'opencode');
  await mkdir(codexDir, { recursive: true });
  await mkdir(opencodeDir, { recursive: true });
  await writeFile(path.join(codexDir, 'config.toml'), 'model = "legacy-model"\nmodel_provider = "legacy"\n');
  await writeFile(path.join(opencodeDir, 'opencode.jsonc'), '{\n  "model": "legacy/legacy-model"\n}\n');

  const manager = new AgentConfigManager({ homeDir });
  await manager.applyMany([
    {
      tool: 'codex',
      name: 'lizd',
      profile: {
        baseUrl: 'https://api.example.test/v1',
        apiKey: 'test-key',
        providerId: 'lizd',
        providerName: 'Lizd',
        keyStorage: 'authFile',
        model: '',
        clearDefaultModel: true
      }
    },
    {
      tool: 'opencode',
      name: 'lizd',
      profile: {
        baseUrl: 'https://api.example.test/v1',
        apiKey: 'test-key',
        providerId: 'lizd',
        providerName: 'Lizd',
        keyStorage: 'authFile',
        model: '',
        clearDefaultModel: true,
        models: [{ id: 'gpt-5.4-mini', name: 'GPT-5.4 mini' }]
      }
    }
  ]);

  const codex = TOML.parse(await readFile(path.join(codexDir, 'config.toml'), 'utf8'));
  const opencode = parse(await readFile(path.join(opencodeDir, 'opencode.jsonc'), 'utf8'));
  assert.equal(codex.model, undefined);
  assert.equal(opencode.model, undefined);
});

test('a failed first-time batch restores the absence of profiles.json', async (t) => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), 'agent-cli-profile-snapshot-'));
  t.after(() => rm(homeDir, { recursive: true, force: true }));
  let nativeRolledBack = false;
  const manager = new AgentConfigManager({
    homeDir,
    adapters: {
      codex: {
        async apply() {
          return {
            files: [],
            rollback: async () => {
              nativeRolledBack = true;
            }
          };
        }
      },
      opencode: {
        async apply() {
          throw new Error('OpenCode write failed');
        }
      }
    }
  });

  await assert.rejects(
    manager.applyMany([
      {
        tool: 'codex',
        name: 'lizd',
        profile: {
          baseUrl: 'https://api.example.test/v1',
          apiKey: 'test-key',
          providerId: 'lizd',
          providerName: 'Lizd',
          keyStorage: 'authFile'
        }
      },
      {
        tool: 'opencode',
        name: 'lizd',
        profile: {
          baseUrl: 'https://api.example.test/v1',
          apiKey: 'test-key',
          providerId: 'lizd',
          providerName: 'Lizd',
          keyStorage: 'authFile'
        }
      }
    ]),
    /OpenCode write failed/
  );

  assert.equal(nativeRolledBack, true);
  await assert.rejects(readFile(path.join(homeDir, '.agent-cli', 'profiles.json'), 'utf8'), { code: 'ENOENT' });
});

test('native provider IDs include unmanaged Codex and OpenCode providers for collision avoidance', async (t) => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), 'agent-cli-native-provider-ids-'));
  t.after(() => rm(homeDir, { recursive: true, force: true }));
  await mkdir(path.join(homeDir, '.codex'), { recursive: true });
  await mkdir(path.join(homeDir, '.config', 'opencode'), { recursive: true });
  await writeFile(path.join(homeDir, '.codex', 'config.toml'), '[model_providers.manual-gateway]\nname = "Manual"\n');
  await writeFile(path.join(homeDir, '.config', 'opencode', 'opencode.jsonc'), '{\n  "provider": { "manual-gateway": { "name": "Manual" } }\n}\n');

  const manager = new AgentConfigManager({ homeDir });

  assert.deepEqual(await manager.getNativeProviderIds('codex'), ['manual-gateway']);
  assert.deepEqual(await manager.getNativeProviderIds('opencode'), ['manual-gateway']);
});

test('a quick profile keeps a model already selected for the same provider and endpoint', async (t) => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), 'agent-cli-same-provider-model-'));
  t.after(() => rm(homeDir, { recursive: true, force: true }));
  await mkdir(path.join(homeDir, '.claude'), { recursive: true });
  await mkdir(path.join(homeDir, '.codex'), { recursive: true });
  await mkdir(path.join(homeDir, '.config', 'opencode'), { recursive: true });
  await writeFile(path.join(homeDir, '.claude', 'settings.json'), JSON.stringify({
    env: {
      ANTHROPIC_BASE_URL: 'https://claude.example.test',
      ANTHROPIC_MODEL: 'claude-sonnet'
    }
  }));
  await writeFile(path.join(homeDir, '.codex', 'config.toml'), [
    'model = "gpt-5.4-mini"',
    'model_provider = "lizd"',
    '',
    '[model_providers.lizd]',
    'base_url = "https://api.example.test/v1"'
  ].join('\n'));
  await writeFile(path.join(homeDir, '.config', 'opencode', 'opencode.jsonc'), JSON.stringify({
    model: 'lizd/gpt-5.4-mini',
    provider: {
      lizd: { options: { baseURL: 'https://api.example.test/v1' } }
    }
  }));

  const manager = new AgentConfigManager({ homeDir });
  await manager.applyMany([
    {
      tool: 'claude',
      name: 'lizd',
      profile: {
        baseUrl: 'https://claude.example.test',
        apiKey: 'test-key',
        authType: 'authToken',
        model: '',
        clearDefaultModel: true
      }
    },
    {
      tool: 'codex',
      name: 'lizd',
      profile: {
        baseUrl: 'https://api.example.test/v1',
        apiKey: 'test-key',
        providerId: 'lizd',
        providerName: 'Lizd',
        keyStorage: 'authFile',
        model: '',
        clearDefaultModel: true
      }
    },
    {
      tool: 'opencode',
      name: 'lizd',
      profile: {
        baseUrl: 'https://api.example.test/v1',
        apiKey: 'test-key',
        providerId: 'lizd',
        providerName: 'Lizd',
        keyStorage: 'authFile',
        model: '',
        clearDefaultModel: true
      }
    }
  ]);

  const claude = JSON.parse(await readFile(path.join(homeDir, '.claude', 'settings.json'), 'utf8'));
  const codex = TOML.parse(await readFile(path.join(homeDir, '.codex', 'config.toml'), 'utf8'));
  const opencode = parse(await readFile(path.join(homeDir, '.config', 'opencode', 'opencode.jsonc'), 'utf8'));
  assert.equal(claude.env.ANTHROPIC_MODEL, 'claude-sonnet');
  assert.equal(codex.model, 'gpt-5.4-mini');
  assert.equal(opencode.model, 'lizd/gpt-5.4-mini');
});
