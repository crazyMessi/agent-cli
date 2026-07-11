import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import AgentConfigManager from '../src/core/AgentConfigManager.js';

test('profiles manually edited as JSON are validated before they can be applied', async (t) => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), 'agent-cli-raw-profile-'));
  t.after(() => rm(homeDir, { recursive: true, force: true }));

  const profileDir = path.join(homeDir, '.agent-cli');
  await mkdir(profileDir, { recursive: true });
  await writeFile(path.join(profileDir, 'profiles.json'), JSON.stringify({
    schemaVersion: 1,
    profiles: {
      claude: {
        invalid: { baseUrl: 'not-a-url', apiKey: 'secret' }
      },
      codex: {},
      opencode: {}
    },
    active: { claude: null, codex: null, opencode: null }
  }, null, 2));

  const manager = new AgentConfigManager({ homeDir });
  await assert.rejects(manager.apply('claude', 'invalid'), /Base URL 必须是有效的 URL/);
  assert.equal(await manager.getActive('claude'), null);
});

test('applying a manually edited environment profile removes an unnecessary stored key', async (t) => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), 'agent-cli-raw-environment-'));
  t.after(() => rm(homeDir, { recursive: true, force: true }));

  const profileDir = path.join(homeDir, '.agent-cli');
  await mkdir(profileDir, { recursive: true });
  await writeFile(path.join(profileDir, 'profiles.json'), JSON.stringify({
    schemaVersion: 1,
    profiles: {
      claude: {},
      codex: {
        environment: {
          baseUrl: 'https://codex.example.test/v1',
          apiKey: 'remove-me',
          providerId: 'environment',
          providerName: 'Environment',
          keyStorage: 'environment',
          envKey: 'TEAM_CODEX_KEY'
        }
      },
      opencode: {}
    },
    active: { claude: null, codex: null, opencode: null }
  }, null, 2));

  const manager = new AgentConfigManager({ homeDir });
  await manager.apply('codex', 'environment');

  const document = await manager.getProfilesDocument();
  assert.equal(document.profiles.codex.environment.apiKey, undefined);
  assert.equal(document.active.codex, 'environment');
});
