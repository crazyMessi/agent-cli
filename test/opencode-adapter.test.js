import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { parse } from 'jsonc-parser';

import AgentConfigManager from '../src/core/AgentConfigManager.js';

test('applying an OpenCode profile updates JSONC without dropping comments and writes the API key to its auth store', async (t) => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), 'agent-cli-opencode-'));
  t.after(() => rm(homeDir, { recursive: true, force: true }));

  const configDir = path.join(homeDir, '.config', 'opencode');
  await mkdir(configDir, { recursive: true });
  const configPath = path.join(configDir, 'opencode.jsonc');
  await writeFile(configPath, `// Keep this comment\n{\n  "provider": {\n    "legacy": {\n      "name": "Legacy"\n    }\n  },\n  "small_model": "legacy/mini"\n}\n`);

  const manager = new AgentConfigManager({ homeDir });
  await manager.upsert('opencode', 'gateway', {
    baseUrl: 'https://opencode.example.test/v1',
    apiKey: 'new-key',
    providerId: 'team-gateway',
    providerName: 'Team Gateway',
    model: 'gpt-5-codex',
    npm: '@ai-sdk/openai-compatible',
    keyStorage: 'authFile'
  });
  await manager.apply('opencode', 'gateway');

  const source = await readFile(configPath, 'utf8');
  assert.match(source, /Keep this comment/);
  const config = parse(source);
  assert.equal(config.$schema, 'https://opencode.ai/config.json');
  assert.deepEqual(config.provider.legacy, { name: 'Legacy' });
  assert.deepEqual(config.provider['team-gateway'], {
    npm: '@ai-sdk/openai-compatible',
    name: 'Team Gateway',
    options: {
      baseURL: 'https://opencode.example.test/v1'
    },
    models: {
      'gpt-5-codex': { name: 'gpt-5-codex' }
    }
  });
  assert.equal(config.model, 'team-gateway/gpt-5-codex');
  assert.equal(config.small_model, 'legacy/mini');

  const authPath = path.join(homeDir, '.local', 'share', 'opencode', 'auth.json');
  assert.deepEqual(JSON.parse(await readFile(authPath, 'utf8')), {
    'team-gateway': { type: 'api', key: 'new-key' }
  });
});

test('an OpenCode config profile stores its key in provider options without creating an auth store', async (t) => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), 'agent-cli-opencode-config-'));
  t.after(() => rm(homeDir, { recursive: true, force: true }));

  const manager = new AgentConfigManager({ homeDir });
  await manager.upsert('opencode', 'config-gateway', {
    baseUrl: 'https://opencode.example.test/v1',
    apiKey: 'config-key',
    providerId: 'config-gateway',
    providerName: 'Config Gateway',
    model: 'model-a',
    keyStorage: 'config'
  });
  await manager.apply('opencode', 'config-gateway');

  const configPath = path.join(homeDir, '.config', 'opencode', 'opencode.jsonc');
  const config = parse(await readFile(configPath, 'utf8'));
  assert.equal(config.provider['config-gateway'].options.apiKey, 'config-key');
  await assert.rejects(
    readFile(path.join(homeDir, '.local', 'share', 'opencode', 'auth.json'), 'utf8'),
    { code: 'ENOENT' }
  );
});

test('an OpenCode custom provider keeps slash-containing model IDs under its own provider ID', async (t) => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), 'agent-cli-opencode-model-id-'));
  t.after(() => rm(homeDir, { recursive: true, force: true }));

  const manager = new AgentConfigManager({ homeDir });
  await manager.upsert('opencode', 'gateway', {
    baseUrl: 'https://opencode.example.test/v1',
    apiKey: 'config-key',
    providerId: 'team',
    providerName: 'Team',
    model: 'google/gemma-3n-e4b',
    keyStorage: 'config'
  });
  await manager.apply('opencode', 'gateway');

  const configPath = path.join(homeDir, '.config', 'opencode', 'opencode.jsonc');
  const config = parse(await readFile(configPath, 'utf8'));
  assert.equal(config.model, 'team/google/gemma-3n-e4b');
  assert.deepEqual(config.provider.team.models['google/gemma-3n-e4b'], {
    name: 'google/gemma-3n-e4b'
  });
});
