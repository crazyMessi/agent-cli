import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import AgentConfigManager from '../src/core/AgentConfigManager.js';
import ClaudeCodeAdapter from '../src/core/adapters/ClaudeCodeAdapter.js';

test('applying a Claude profile preserves unrelated settings and uses exactly one credential header', async (t) => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), 'agent-cli-claude-'));
  t.after(() => rm(homeDir, { recursive: true, force: true }));

  const claudeDir = path.join(homeDir, '.claude');
  await mkdir(claudeDir, { recursive: true });
  await writeFile(
    path.join(claudeDir, 'settings.json'),
    JSON.stringify({
      permissions: { allow: ['Read'] },
      env: {
        KEEP_ME: 'yes',
        ANTHROPIC_AUTH_TOKEN: 'old-token',
        ANTHROPIC_API_KEY: 'old-key'
      }
    }, null, 2)
  );

  const manager = new AgentConfigManager({ homeDir });
  await manager.upsert('claude', 'gateway', {
    baseUrl: 'https://claude.example.test',
    apiKey: 'new-key',
    authType: 'apiKey',
    model: 'claude-test-model'
  });
  await manager.apply('claude', 'gateway');

  const settings = JSON.parse(await readFile(path.join(claudeDir, 'settings.json'), 'utf8'));
  assert.deepEqual(settings.permissions, { allow: ['Read'] });
  assert.deepEqual(settings.env, {
    KEEP_ME: 'yes',
    ANTHROPIC_BASE_URL: 'https://claude.example.test',
    ANTHROPIC_API_KEY: 'new-key',
    ANTHROPIC_MODEL: 'claude-test-model'
  });
  assert.equal((await manager.getActive('claude')).name, 'gateway');
});

test('a Claude profile without a model leaves an existing model setting untouched', async (t) => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), 'agent-cli-claude-model-'));
  t.after(() => rm(homeDir, { recursive: true, force: true }));

  const claudeDir = path.join(homeDir, '.claude');
  await mkdir(claudeDir, { recursive: true });
  await writeFile(path.join(claudeDir, 'settings.json'), JSON.stringify({
    env: { ANTHROPIC_MODEL: 'existing-model' }
  }));

  const manager = new AgentConfigManager({ homeDir });
  await manager.upsert('claude', 'gateway', {
    baseUrl: 'https://claude.example.test',
    apiKey: 'new-key',
    authType: 'authToken'
  });
  await manager.apply('claude', 'gateway');

  const settings = JSON.parse(await readFile(path.join(claudeDir, 'settings.json'), 'utf8'));
  assert.equal(settings.env.ANTHROPIC_MODEL, 'existing-model');
});

test('a failed profile activation rolls Claude settings back to their original contents', async (t) => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), 'agent-cli-claude-rollback-'));
  t.after(() => rm(homeDir, { recursive: true, force: true }));

  const claudeDir = path.join(homeDir, '.claude');
  await mkdir(claudeDir, { recursive: true });
  const settingsPath = path.join(claudeDir, 'settings.json');
  const originalSettings = '{\n  "env": { "KEEP_ME": "yes" }\n}\n';
  await writeFile(settingsPath, originalSettings);

  const originalDocument = {
    schemaVersion: 1,
    profiles: {
      claude: {
        gateway: {
          baseUrl: 'https://claude.example.test',
          apiKey: 'test-key',
          authType: 'authToken'
        }
      },
      codex: {},
      opencode: {}
    },
    active: { claude: null, codex: null, opencode: null }
  };
  let document = structuredClone(originalDocument);
  const store = {
    get: async (_tool, name) => structuredClone(document.profiles.claude[name] || null),
    getDocument: async () => structuredClone(document),
    upsert: async (_tool, name, profile) => {
      document.profiles.claude[name] = structuredClone(profile);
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
    adapters: { claude: new ClaudeCodeAdapter({ homeDir }) }
  });

  await assert.rejects(manager.apply('claude', 'gateway'), /profile activation failed/);

  assert.equal(await readFile(settingsPath, 'utf8'), originalSettings);
  assert.deepEqual(document, originalDocument);
});
