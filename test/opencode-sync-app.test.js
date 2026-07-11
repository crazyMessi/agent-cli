import assert from 'node:assert/strict';
import test from 'node:test';

import inquirer from 'inquirer';

import AgentCliApp from '../src/app/AgentCliApp.js';

test('OpenCode model sync confirmation does not display an unvalidated Base URL', async (t) => {
  const originalPrompt = inquirer.prompt;
  const originalLog = console.log;
  const output = [];
  const manager = {
    profilesPath: '/safe/.agent-cli/profiles.json',
    async list() {
      return [{
        name: 'gateway',
        profile: { baseUrl: 'https://user:embedded-secret@gateway.example.test/v1?token=hidden' }
      }];
    },
    async getNativeFiles() {
      return [{ path: '/safe/.config/opencode/opencode.jsonc' }];
    }
  };

  t.after(() => {
    inquirer.prompt = originalPrompt;
    console.log = originalLog;
  });
  inquirer.prompt = async () => ({ approve: false });
  console.log = (...args) => output.push(args.join(' '));

  const app = new AgentCliApp({ manager });
  await app.syncOpenCodeModels('gateway');

  assert.match(output.join('\n'), /gateway/);
  assert.doesNotMatch(output.join('\n'), /embedded-secret|token=hidden/);
});

test('profile listings redact URL credentials and query parameters', async (t) => {
  const originalLog = console.log;
  const output = [];
  const manager = {
    async list() {
      return [{
        name: 'gateway',
        profile: {
          baseUrl: 'https://user:embedded-secret@gateway.example.test/v1?token=hidden',
          apiKey: 'test-key',
          providerId: 'gateway'
        }
      }];
    },
    async getActive() {
      return null;
    }
  };

  t.after(() => {
    console.log = originalLog;
  });
  console.log = (...args) => output.push(args.join(' '));

  const app = new AgentCliApp({ manager });
  await app.showProfiles('opencode');

  assert.match(output.join('\n'), /https:\/\/gateway\.example\.test\/v1/);
  assert.doesNotMatch(output.join('\n'), /embedded-secret|token=hidden/);
});
