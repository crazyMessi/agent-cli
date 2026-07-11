import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import AgentConfigManager from '../src/core/AgentConfigManager.js';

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
