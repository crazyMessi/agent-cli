import assert from 'node:assert/strict';
import test from 'node:test';

import OpenAICompatibleModelCatalog from '../src/core/OpenAICompatibleModelCatalog.js';

test('discovers all models from an OpenAI-compatible models endpoint', async () => {
  const requests = [];
  const catalog = new OpenAICompatibleModelCatalog({
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return {
        ok: true,
        async json() {
          return {
            object: 'list',
            data: [
              { id: 'gpt-5.4', display_name: 'GPT 5.4' },
              { id: 'claude-sonnet-5', display_name: 'Claude Sonnet 5' }
            ]
          };
        }
      };
    }
  });

  const models = await catalog.discover({
    baseUrl: 'https://gateway.example.test/v1',
    apiKey: 'test-key'
  });

  assert.deepEqual(models, [
    { id: 'gpt-5.4', name: 'GPT 5.4' },
    { id: 'claude-sonnet-5', name: 'Claude Sonnet 5' }
  ]);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://gateway.example.test/v1/models');
  assert.equal(requests[0].options.headers.authorization, 'Bearer test-key');
});

test('rejects unsafe model endpoints before sending an API key', async () => {
  let called = false;
  const catalog = new OpenAICompatibleModelCatalog({
    fetchImpl: async () => {
      called = true;
      throw new Error('should not be called');
    }
  });

  await assert.rejects(
    catalog.discover({ baseUrl: 'file:///tmp/gateway', apiKey: 'test-key' }),
    /只支持 HTTP\(S\)/
  );
  assert.equal(called, false);
});

test('rejects non-local HTTP model endpoints before sending an API key', async () => {
  let called = false;
  const catalog = new OpenAICompatibleModelCatalog({
    fetchImpl: async () => {
      called = true;
      throw new Error('should not be called');
    }
  });

  await assert.rejects(
    catalog.discover({ baseUrl: 'http://gateway.example.test/v1', apiKey: 'test-key' }),
    /HTTPS/
  );
  assert.equal(called, false);
});

test('allows a loopback HTTP endpoint for local OpenAI-compatible servers', async () => {
  const catalog = new OpenAICompatibleModelCatalog({
    fetchImpl: async (url) => {
      assert.equal(url, 'http://127.0.0.1:1234/v1/models');
      return {
        ok: true,
        async json() {
          return { data: [{ id: 'local-model' }] };
        }
      };
    }
  });

  assert.deepEqual(
    await catalog.discover({ baseUrl: 'http://127.0.0.1:1234/v1', apiKey: 'local-key' }),
    [{ id: 'local-model', name: 'local-model' }]
  );
});

test('does not echo a malformed Base URL in its validation error', async () => {
  const catalog = new OpenAICompatibleModelCatalog({ fetchImpl: async () => ({ ok: true }) });

  await assert.rejects(
    catalog.discover({ baseUrl: 'not a URL with embedded-token', apiKey: 'test-key' }),
    (error) => {
      assert.match(error.message, /Base URL 无效/);
      assert.doesNotMatch(error.message, /embedded-token/);
      return true;
    }
  );
});

test('times out an unresponsive model endpoint', async () => {
  const catalog = new OpenAICompatibleModelCatalog({
    timeoutMs: 5,
    fetchImpl: async (_url, options) => {
      assert.ok(options.signal, 'discovery requests must be abortable');
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    }
  });

  await assert.rejects(
    catalog.discover({ baseUrl: 'https://gateway.example.test/v1', apiKey: 'test-key' }),
    /超时/
  );
});

test('rejects a models response with no usable model IDs', async () => {
  const catalog = new OpenAICompatibleModelCatalog({
    fetchImpl: async () => ({
      ok: true,
      async json() {
        return { data: [{ id: '   ' }, {}] };
      }
    })
  });

  await assert.rejects(
    catalog.discover({ baseUrl: 'https://gateway.example.test/v1', apiKey: 'test-key' }),
    /没有可用模型/
  );
});

test('times out while waiting for a delayed models response body', async () => {
  const catalog = new OpenAICompatibleModelCatalog({
    timeoutMs: 5,
    fetchImpl: async () => ({
      ok: true,
      async json() {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return { data: [{ id: 'too-late' }] };
      }
    })
  });

  await assert.rejects(
    catalog.discover({ baseUrl: 'https://gateway.example.test/v1', apiKey: 'test-key' }),
    /超时/
  );
});
