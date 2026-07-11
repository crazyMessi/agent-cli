import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import TOML from '@iarna/toml';

import AgentConfigManager from '../src/core/AgentConfigManager.js';

test('applying a Codex auth-file profile preserves unrelated TOML providers and auth fields', async (t) => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), 'agent-cli-codex-'));
  t.after(() => rm(homeDir, { recursive: true, force: true }));

  const codexDir = path.join(homeDir, '.codex');
  await mkdir(codexDir, { recursive: true });
  await writeFile(path.join(codexDir, 'config.toml'), `model = "old-model"\n\n[model_providers.legacy]\nname = "Legacy"\nbase_url = "https://legacy.example.test/v1"\n\n[mcp_servers.docs]\ncommand = "docs-server"\n`);
  await writeFile(path.join(codexDir, 'auth.json'), JSON.stringify({
    tokens: { access_token: 'keep-me' },
    OPENAI_API_KEY: 'old-key'
  }, null, 2));

  const manager = new AgentConfigManager({ homeDir });
  await manager.upsert('codex', 'gateway', {
    baseUrl: 'https://codex.example.test/v1',
    apiKey: 'new-key',
    providerId: 'gateway',
    providerName: 'Team Gateway',
    model: 'gpt-5-codex',
    keyStorage: 'authFile'
  });
  await manager.apply('codex', 'gateway');

  const config = TOML.parse(await readFile(path.join(codexDir, 'config.toml'), 'utf8'));
  assert.equal(config.model, 'gpt-5-codex');
  assert.equal(config.model_provider, 'gateway');
  assert.deepEqual(config.model_providers.legacy, {
    name: 'Legacy',
    base_url: 'https://legacy.example.test/v1'
  });
  assert.deepEqual(config.model_providers.gateway, {
    name: 'Team Gateway',
    base_url: 'https://codex.example.test/v1',
    wire_api: 'responses',
    requires_openai_auth: true
  });
  assert.deepEqual(config.mcp_servers.docs, { command: 'docs-server' });

  const auth = JSON.parse(await readFile(path.join(codexDir, 'auth.json'), 'utf8'));
  assert.deepEqual(auth, {
    tokens: { access_token: 'keep-me' },
    OPENAI_API_KEY: 'new-key'
  });
});

test('a Codex environment profile keeps auth.json untouched and writes requires_openai_auth as false', async (t) => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), 'agent-cli-codex-env-'));
  t.after(() => rm(homeDir, { recursive: true, force: true }));

  const codexDir = path.join(homeDir, '.codex');
  await mkdir(codexDir, { recursive: true });
  await writeFile(path.join(codexDir, 'auth.json'), JSON.stringify({ OPENAI_API_KEY: 'keep-this-key' }));

  const manager = new AgentConfigManager({ homeDir });
  await manager.upsert('codex', 'environment-gateway', {
    baseUrl: 'https://codex.example.test/v1',
    providerId: 'environment-gateway',
    providerName: 'Environment Gateway',
    model: 'gpt-5-codex',
    keyStorage: 'environment',
    envKey: 'TEAM_CODEX_KEY'
  });
  assert.equal((await manager.list('codex'))[0].profile.apiKey, undefined);
  await manager.apply('codex', 'environment-gateway');

  const config = TOML.parse(await readFile(path.join(codexDir, 'config.toml'), 'utf8'));
  assert.equal(config.model_providers['environment-gateway'].env_key, 'TEAM_CODEX_KEY');
  assert.equal(config.model_providers['environment-gateway'].requires_openai_auth, false);
  assert.deepEqual(JSON.parse(await readFile(path.join(codexDir, 'auth.json'), 'utf8')), {
    OPENAI_API_KEY: 'keep-this-key'
  });
});
