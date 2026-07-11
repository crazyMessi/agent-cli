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

test('quick OpenAI connection derives provider details, discovers models, and applies both tools together', async (t) => {
  const originalPrompt = inquirer.prompt;
  const applied = [];
  let promptNumber = 0;
  const manager = {
    async list() {
      return [];
    },
    async discoverOpenCodeModels(profile) {
      assert.deepEqual(profile, {
        baseUrl: 'https://api.example.test/v1',
        apiKey: 'test-api-key',
        providerId: 'lizd',
        providerName: 'lizd',
        model: '',
        clearDefaultModel: true,
        keyStorage: 'authFile',
        npm: '@ai-sdk/openai-compatible',
        models: []
      });
      return [{ id: 'gpt-5.4-mini', name: 'GPT-5.4 mini' }];
    },
    async getNativeFiles(tool) {
      return [{ path: `/safe/${tool}.json` }];
    },
    async applyMany(entries) {
      applied.push(...entries);
      return entries;
    }
  };

  t.after(() => {
    inquirer.prompt = originalPrompt;
  });
  inquirer.prompt = async (questions) => {
    promptNumber += 1;
    if (promptNumber === 1) {
      assert.equal(questions[0].name, 'baseUrl');
      assert.equal(questions[0].validate('https://api.example.test/v1'), true);
      assert.match(questions[0].validate('ftp://api.example.test/v1'), /HTTP\(S\)/);
      assert.match(questions[0].validate('http://api.example.test/v1'), /HTTPS/);
      assert.match(questions[0].validate('https://user:secret@api.example.test/v1?token=hidden'), /不能包含认证信息/);
      return { baseUrl: 'https://api.example.test/v1' };
    }
    if (promptNumber === 2) {
      assert.equal(questions[0].type, 'password');
      return { apiKey: 'test-api-key' };
    }
    if (promptNumber === 3) {
      assert.equal(questions[0].name, 'approve');
      return { approve: true };
    }
    assert.fail(`unexpected prompt ${promptNumber}`);
  };

  const app = new AgentCliApp({ manager });
  await app.connectProvider('lizd', { for: 'codex,opencode' });

  assert.deepEqual(applied, [
    {
      tool: 'codex',
      name: 'lizd',
      profile: {
        baseUrl: 'https://api.example.test/v1',
        apiKey: 'test-api-key',
        providerId: 'lizd',
        providerName: 'lizd',
        model: '',
        clearDefaultModel: true,
        keyStorage: 'authFile'
      }
    },
    {
      tool: 'opencode',
      name: 'lizd',
      profile: {
        baseUrl: 'https://api.example.test/v1',
        apiKey: 'test-api-key',
        providerId: 'lizd',
        providerName: 'lizd',
        model: '',
        clearDefaultModel: true,
        keyStorage: 'authFile',
        npm: '@ai-sdk/openai-compatible',
        models: [{ id: 'gpt-5.4-mini', name: 'GPT-5.4 mini' }]
      }
    }
  ]);
});

test('switching a supplier applies its selected tool routes in one confirmed batch', async (t) => {
  const originalPrompt = inquirer.prompt;
  const applied = [];
  const profile = {
    baseUrl: 'https://api.example.test/v1',
    apiKey: 'test-api-key',
    providerId: 'lizd',
    providerName: 'Lizd',
    keyStorage: 'authFile',
    model: ''
  };
  const manager = {
    async list(tool) {
      if (tool === 'claude') return [];
      return [{
        name: 'lizd',
        profile: tool === 'opencode'
          ? { ...profile, npm: '@ai-sdk/openai-compatible', models: [] }
          : profile
      }];
    },
    async getNativeFiles(tool) {
      return [{ path: `/safe/${tool}.json` }];
    },
    async applyMany(entries) {
      applied.push(...entries);
    }
  };

  t.after(() => {
    inquirer.prompt = originalPrompt;
  });
  inquirer.prompt = async (questions) => {
    assert.equal(questions[0].name, 'approve');
    return { approve: true };
  };

  const app = new AgentCliApp({ manager });
  await app.useProvider('lizd', { for: 'codex,opencode' });

  assert.deepEqual(applied.map(({ tool, name }) => [tool, name]), [
    ['codex', 'lizd'],
    ['opencode', 'lizd']
  ]);
});

test('quick connection rejects a blank command-line name before asking for credentials', async (t) => {
  const originalPrompt = inquirer.prompt;
  let prompted = false;
  t.after(() => {
    inquirer.prompt = originalPrompt;
  });
  inquirer.prompt = async () => {
    prompted = true;
    return {};
  };

  const app = new AgentCliApp({ manager: {} });
  await assert.rejects(
    app.connectProvider('   ', { for: 'opencode' }),
    /供应商名称不能为空/
  );
  assert.equal(prompted, false);
});

test('quick connection avoids reusing another profile’s derived provider ID', async (t) => {
  const originalPrompt = inquirer.prompt;
  const applied = [];
  let promptNumber = 0;
  const manager = {
    async list(tool) {
      assert.equal(tool, 'codex');
      return [{
        name: 'foo bar',
        profile: { providerId: 'foo-bar' }
      }];
    },
    async getNativeFiles() {
      return [{ path: '/safe/codex.toml' }];
    },
    async applyMany(entries) {
      applied.push(...entries);
    }
  };

  t.after(() => {
    inquirer.prompt = originalPrompt;
  });
  inquirer.prompt = async () => {
    promptNumber += 1;
    if (promptNumber === 1) return { baseUrl: 'https://api.example.test/v1' };
    if (promptNumber === 2) return { apiKey: 'test-api-key' };
    if (promptNumber === 3) return { approve: true };
    assert.fail(`unexpected prompt ${promptNumber}`);
  };

  const app = new AgentCliApp({ manager });
  await app.connectProvider('foo-bar', { for: 'codex' });

  assert.equal(applied[0].profile.providerId, 'foo-bar-2');
});

test('quick connection does not reuse a same-name route ID that another target assigns to a different supplier', async (t) => {
  const originalPrompt = inquirer.prompt;
  const applied = [];
  let promptNumber = 0;
  const manager = {
    async list(tool) {
      if (tool === 'codex') {
        return [{ name: 'lizd', profile: { providerId: 'lizd' } }];
      }
      return [{ name: 'other', profile: { providerId: 'lizd' } }];
    },
    async getNativeProviderIds() {
      return [];
    },
    async discoverOpenCodeModels() {
      return [];
    },
    async getNativeFiles(tool) {
      return [{ path: `/safe/${tool}.json` }];
    },
    async applyMany(entries) {
      applied.push(...entries);
    }
  };

  t.after(() => {
    inquirer.prompt = originalPrompt;
  });
  inquirer.prompt = async () => {
    promptNumber += 1;
    if (promptNumber === 1) return { baseUrl: 'https://api.example.test/v1' };
    if (promptNumber === 2) return { apiKey: 'test-api-key' };
    if (promptNumber === 3) return { approve: true };
    assert.fail(`unexpected prompt ${promptNumber}`);
  };

  const app = new AgentCliApp({ manager });
  await app.connectProvider('lizd', { for: 'codex,opencode' });

  assert.deepEqual(applied.map(({ profile }) => profile.providerId), ['lizd-2', 'lizd-2']);
});

test('quick connection avoids an unmanaged native provider ID', async (t) => {
  const originalPrompt = inquirer.prompt;
  const applied = [];
  let promptNumber = 0;
  const manager = {
    async list() {
      return [];
    },
    async getNativeProviderIds() {
      return ['lizd'];
    },
    async getNativeFiles() {
      return [{ path: '/safe/codex.toml' }];
    },
    async applyMany(entries) {
      applied.push(...entries);
    }
  };

  t.after(() => {
    inquirer.prompt = originalPrompt;
  });
  inquirer.prompt = async () => {
    promptNumber += 1;
    if (promptNumber === 1) return { baseUrl: 'https://api.example.test/v1' };
    if (promptNumber === 2) return { apiKey: 'test-api-key' };
    if (promptNumber === 3) return { approve: true };
    assert.fail(`unexpected prompt ${promptNumber}`);
  };

  const app = new AgentCliApp({ manager });
  await app.connectProvider('lizd', { for: 'codex' });

  assert.equal(applied[0].profile.providerId, 'lizd-2');
});

test('quick-connection preview discloses default-model clearing for a Codex-only route', async (t) => {
  const originalPrompt = inquirer.prompt;
  const originalLog = console.log;
  const output = [];
  let promptNumber = 0;
  const manager = {
    async list() {
      return [];
    },
    async getNativeProviderIds() {
      return [];
    },
    async getNativeFiles() {
      return [{ path: '/safe/codex.toml' }];
    },
    async applyMany() {}
  };

  t.after(() => {
    inquirer.prompt = originalPrompt;
    console.log = originalLog;
  });
  console.log = (...args) => output.push(args.join(' '));
  inquirer.prompt = async () => {
    promptNumber += 1;
    if (promptNumber === 1) return { baseUrl: 'https://api.example.test/v1' };
    if (promptNumber === 2) return { apiKey: 'test-api-key' };
    if (promptNumber === 3) return { approve: false };
    assert.fail(`unexpected prompt ${promptNumber}`);
  };

  const app = new AgentCliApp({ manager });
  await app.connectProvider('lizd', { for: 'codex' });

  assert.match(output.join('\n'), /清除其默认模型：Codex/);
});
