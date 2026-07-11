import assert from 'node:assert/strict';
import test from 'node:test';

import inquirer from 'inquirer';

import AgentCliApp from '../src/app/AgentCliApp.js';

function createManager() {
  const upserts = [];
  return {
    upserts,
    async upsert(...args) {
      upserts.push(args);
    }
  };
}

test('Codex interactive profile validators treat non-empty input as valid', async (t) => {
  const originalPrompt = inquirer.prompt;
  const manager = createManager();
  let promptNumber = 0;

  t.after(() => {
    inquirer.prompt = originalPrompt;
  });

  inquirer.prompt = async (questions) => {
    promptNumber += 1;

    if (promptNumber === 1) {
      assert.equal(questions[0].validate('lizd_sub'), true);
      assert.equal(questions[0].validate('   '), '名称不能为空');
      return { name: 'lizd_sub', baseUrl: 'https://api.example.test/v1' };
    }

    if (promptNumber === 2) {
      assert.equal(questions[0].validate('lizd-sub'), true);
      assert.equal(questions[1].validate('Lizd Sub'), true);
      return { providerId: 'lizd-sub', providerName: 'Lizd Sub', model: 'gpt-5' };
    }

    if (promptNumber === 3) return { keyStorage: 'authFile' };

    if (promptNumber === 4) {
      assert.equal(questions[0].validate('test-api-key'), true);
      assert.equal(questions[0].validate('   '), 'API Key / Token 不能为空');
      return { apiKey: 'test-api-key' };
    }

    if (promptNumber === 5) return { applyNow: false };
    assert.fail(`unexpected prompt ${promptNumber}`);
  };

  const app = new AgentCliApp({ manager });
  await app.addProfile('codex');

  assert.deepEqual(manager.upserts, [[
    'codex',
    'lizd_sub',
    {
      baseUrl: 'https://api.example.test/v1',
      providerId: 'lizd-sub',
      providerName: 'Lizd Sub',
      model: 'gpt-5',
      keyStorage: 'authFile',
      apiKey: 'test-api-key'
    }
  ]]);
});

test('Codex environment-variable prompt accepts a non-empty variable name', async (t) => {
  const originalPrompt = inquirer.prompt;
  const manager = createManager();
  let promptNumber = 0;

  t.after(() => {
    inquirer.prompt = originalPrompt;
  });

  inquirer.prompt = async (questions) => {
    promptNumber += 1;

    if (promptNumber === 1) return { name: 'team', baseUrl: 'https://api.example.test/v1' };
    if (promptNumber === 2) return { providerId: 'team', providerName: 'Team', model: '' };
    if (promptNumber === 3) return { keyStorage: 'environment' };
    if (promptNumber === 4) {
      assert.equal(questions[0].validate('TEAM_CODEX_KEY'), true);
      assert.equal(questions[0].validate('   '), '环境变量名不能为空');
      return { envKey: 'TEAM_CODEX_KEY' };
    }
    if (promptNumber === 5) return { applyNow: false };
    assert.fail(`unexpected prompt ${promptNumber}`);
  };

  const app = new AgentCliApp({ manager });
  await app.addProfile('codex');

  assert.equal(manager.upserts.length, 1);
});
