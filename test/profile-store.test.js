import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import ProfileStore from '../src/core/ProfileStore.js';

test('persists a named profile and the active profile in a private agent-cli JSON file', async (t) => {
  const homeDir = await mkdtemp(path.join(os.tmpdir(), 'agent-cli-profile-store-'));
  t.after(() => rm(homeDir, { recursive: true, force: true }));

  const store = new ProfileStore({ homeDir });
  await store.upsert('claude', 'team-gateway', {
    baseUrl: 'https://claude.example.test',
    apiKey: 'secret-token',
    authType: 'authToken'
  });
  await store.activate('claude', 'team-gateway');

  assert.deepEqual(await store.getActive('claude'), {
    name: 'team-gateway',
    profile: {
      baseUrl: 'https://claude.example.test',
      apiKey: 'secret-token',
      authType: 'authToken'
    }
  });

  const configPath = path.join(homeDir, '.agent-cli', 'profiles.json');
  const persisted = JSON.parse(await readFile(configPath, 'utf8'));
  assert.equal(persisted.active.claude, 'team-gateway');
  assert.equal(persisted.profiles.claude['team-gateway'].apiKey, 'secret-token');
  assert.equal((await stat(configPath)).mode & 0o777, 0o600);
});
